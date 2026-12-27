"use server";
/** One-time move of the old LOCKIN.MODE app into PIP. Only reads the old app; safe to run again (nothing is added twice). */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import * as S from "@/db/schema";
import { addDays, atDubai, todayDubai, weekStart } from "@/lib/dubai";
import { collect, matchProject, type OldEntry, type OldWeek } from "@/lib/lockin-move";
import { isUuid } from "@/lib/normalize";
import { requireAdmin } from "./auth";
import { createRecord, refOptions } from "./entities";

const OLD = "https://lockin-mode-mk.netlify.app";
const FIRST = "2026-10-26";

async function readOld(): Promise<OldWeek[]> {
  const get = async (path: string) => { const r = await fetch(OLD + path, { cache: "no-store", signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(`The old app answered ${r.status}`); return r.json(); };
  const mons: string[] = [];
  for (let m = FIRST; m <= addDays(weekStart(todayDubai()), 7); m = addDays(m, 7)) mons.push(m);
  return Promise.all(mons.map(async (mon) => { const [plan, ticks] = await Promise.all([get(`/api/week?mon=${mon}`), get(`/api/ticks?week=wk-${mon}`)]); return { mon, plan, ticks }; }));
}

export async function previewMove() {
  await requireAdmin();
  const { weeks, open, done } = collect(await readOld());
  const projects = await refOptions("projects");
  const all = [...open, ...done].map((e) => e.key);
  const moved = new Set(all.length ? (await db.select({ k: S.tasks.externalId }).from(S.tasks).where(inArray(S.tasks.externalId, all))).map((r) => r.k) : []);
  return { weeks, projects, open: open.map((e) => ({ ...e, moved: moved.has(e.key), match: matchProject(e.proj, projects) })), done: done.filter((e) => e.biz !== "vanta").length, doneVanta: done.filter((e) => e.biz === "vanta").length, movedCount: moved.size };
}

export async function runMove(fd: FormData) {
  await requireAdmin();
  let out = "";
  try {
    const raw = await readOld(), { weeks, open, done } = collect(raw), projects = await refOptions("projects");
    // 1. Full copy first, before anything is added
    const key = `lockin_backup_${new Date().toISOString().replace(/[:.]/g, "-")}`;
    await db.insert(S.appSettings).values({ key, value: { from: OLD, at: new Date().toISOString(), weeks: raw } });
    // 2. Open tasks, as marked on the page; 3. finished ones as history (Vanta stays in the copy only)
    const want: { e: OldEntry; projectId: string | null; done: boolean }[] = [];
    let dropped = 0;
    for (const e of open) {
      const act = fd.get(`act:${e.key}`), p = String(fd.get(`proj:${e.key}`) ?? "");
      if (act !== "keep" && act !== "done") { dropped++; continue; }
      want.push({ e, projectId: isUuid(p) ? p : null, done: act === "done" });
    }
    for (const e of done) if (e.biz !== "vanta") want.push({ e, projectId: matchProject(e.proj, projects), done: true });
    let added = 0;
    for (const { e, projectId, done: isDone } of want) {
      const [have] = await db.select({ id: S.tasks.id }).from(S.tasks).where(sql`${S.tasks.externalId} = ${e.key}`);
      if (have) continue;
      const finished = !isDone ? null : e.done ? atDubai(e.day, "18:00") : new Date();
      await createRecord("tasks", { title: (projectId || !e.proj ? e.text : `${e.proj}: ${e.text}`).slice(0, 300), dueDate: e.day, projectId, biz: e.biz === "vanta" ? "all" : e.biz, priority: e.top ? "high" : "medium",
        isMeeting: e.meet, meetingStatus: e.step || null, status: isDone ? "done" : "open" }, { externalId: e.key, completedAt: finished });
      added++;
    }
    // 4. Count what is really in PIP now
    const keys = want.map((w) => w.e.key);
    const inPip = keys.length ? (await db.select({ id: S.tasks.id }).from(S.tasks).where(inArray(S.tasks.externalId, keys))).length : 0;
    out = `${inPip === want.length ? "ok" : "error"}=${encodeURIComponent(`${inPip} of ${want.length} chosen tasks are in PIP (${added} added now, ${dropped} left out). ${weeks} weeks backed up.`)}`;
  } catch (e) {
    console.error(e);
    out = `error=${encodeURIComponent("The move stopped. Nothing is lost: the old app is unchanged, and you can press the button again.")}`;
  }
  for (const x of ["/", "/agenda", "/tasks"]) revalidatePath(x);
  revalidatePath("/lockin", "layout");
  redirect(`/lockin/move?${out}`);
}
