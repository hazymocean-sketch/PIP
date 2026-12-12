import { NextResponse, after, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/db";

export const maxDuration = 300;

/** Automation status (and on-demand run of one weekly sector discovery: ?run=<sector-slug>) for troubleshooting. Protected by DIAG_TOKEN (server env only). */
export async function GET(req: NextRequest) {
  const secret = process.env.DIAG_TOKEN ?? "";
  const got = req.headers.get("x-diag-token") ?? req.nextUrl?.searchParams.get("t") ?? "";
  if (secret.length < 24 || got.length !== secret.length || !timingSafeEqual(Buffer.from(got), Buffer.from(secret))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (req.nextUrl?.searchParams.get("tick") === "1") {
    const { tick } = await import("@/server/workflows/engine");
    const t0 = Date.now();
    try { const r = await tick(); return NextResponse.json({ tick: "ok", ms: Date.now() - t0, ...r }); }
    catch (e) { return NextResponse.json({ tick: "failed", ms: Date.now() - t0, error: String((e as Error)?.stack ?? e).slice(0, 1500) }, { status: 500 }); }
  }
  const run = req.nextUrl?.searchParams.get("run");
  if (run) {
    const { workflows: wfT } = await import("@/db/schema");
    const { like } = await import("drizzle-orm");
    const { startWorkflowRun } = await import("@/server/workflows/engine");
    const all = await db.select().from(wfT).where(like(wfT.name, "Weekly discovery — %"));
    const wf = all.find((w) => (w.steps ?? []).some((s: any) => s.type === "run_discovery" && s.config?.template === run));
    if (!wf) return NextResponse.json({ error: `No weekly discovery for ${run}` }, { status: 404 });
    after(async () => { try { await startWorkflowRun(wf.id, { source: "manual" }); } catch (e) { console.error("diag run failed", e); } });
    return NextResponse.json({ started: wf.name });
  }
  const q = async (s: ReturnType<typeof sql>) => (await db.execute(s)).rows;
  const workflows = await q(sql`select name, enabled, schedule, next_run_at, updated_at from workflows where trigger_type = 'schedule' order by name`);
  const runs = await q(sql`select w.name, r.status, r.current_step, r.attempt, left(r.error, 300) as error, r.started_at, r.finished_at, r.next_attempt_at,
      (select string_agg(l.level || ': ' || left(l.message, 240), ' | ' order by l.created_at) from workflow_run_logs l where l.run_id = r.id) as logs
    from workflow_runs r join workflows w on w.id = r.workflow_id where r.created_at > now() - interval '7 days' order by r.created_at desc limit 40`);
  const discoveries = await q(sql`select date_trunc('day', created_at at time zone 'Asia/Dubai') as day, status, count(*)::int as n from discoveries
    where created_at > now() - interval '10 days' group by 1, 2 order by 1 desc`);
  const sessions = await q(sql`select title, status, created_at, jsonb_array_length(coalesce(candidates->'items', '[]'::jsonb)) as staged from research_sessions
    where created_at > now() - interval '7 days' order by created_at desc limit 20`).catch((e) => [{ error: String(e?.message ?? e) }]);
  const news = await q(sql`select pick_date, count(*)::int as n from news_items where pick_date is not null group by 1 order by 1 desc limit 7`).catch((e) => [{ error: String(e?.message ?? e) }]);
  return NextResponse.json({ now: new Date().toISOString(), workflows, runs, discoveries, sessions, news });
}
