import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import * as S from "@/db/schema";
import { DEFAULT_TERMS, termAmount, upcomingItems, type Milestone, type TaskLite, type UpcomingItem } from "@/lib/won";

/**
 * Create the won project for a deal (idempotent). Starts the timeline from the default payment terms;
 * percentages and dates are edited by hand. Called when a deal is marked won.
 */
export async function ensureWonProject(opportunityId: string): Promise<string | null> {
  const [existing] = await db.select({ id: S.wonProjects.id }).from(S.wonProjects).where(eq(S.wonProjects.opportunityId, opportunityId));
  if (existing) return existing.id;
  const [o] = await db.select().from(S.opportunities).where(eq(S.opportunities.id, opportunityId));
  if (!o) return null;
  const [p] = o.projectId ? await db.select().from(S.projects).where(eq(S.projects.id, o.projectId)) : [];
  const contract = o.estimatedValue != null ? Number(o.estimatedValue) : null;
  const [w] = await db.insert(S.wonProjects).values({
    opportunityId, projectId: o.projectId, name: p?.name ?? o.title, contractValue: o.estimatedValue ?? null, isDemo: o.isDemo,
  }).onConflictDoNothing({ target: S.wonProjects.opportunityId }).returning({ id: S.wonProjects.id });
  if (!w) { // another request created it first
    const [again] = await db.select({ id: S.wonProjects.id }).from(S.wonProjects).where(eq(S.wonProjects.opportunityId, opportunityId));
    return again?.id ?? null;
  }
  await db.insert(S.wonMilestones).values(DEFAULT_TERMS.map((t, i) => ({
    wonProjectId: w.id, kind: t.kind, title: t.title, amount: termAmount(contract, t.pct), notes: null, sortOrder: i,
  } as typeof S.wonMilestones.$inferInsert)));
  return w.id;
}

/** Won projects for a set of deals, with each deal's next few open dates (milestones and tasks). */
export async function wonForDeals(opportunityIds: string[], today: string) {
  const out = new Map<string, { id: string; name: string; upcoming: UpcomingItem[] }>();
  if (!opportunityIds.length) return out;
  const wonDeals = await db.select({ id: S.opportunities.id }).from(S.opportunities)
    .where(and(inArray(S.opportunities.id, opportunityIds), eq(S.opportunities.commercialStatus, "won")));
  for (const d of wonDeals) await ensureWonProject(d.id);
  const rows = await db.select({ id: S.wonProjects.id, oppId: S.wonProjects.opportunityId, name: S.wonProjects.name })
    .from(S.wonProjects).where(inArray(S.wonProjects.opportunityId, opportunityIds));
  if (!rows.length) return out;
  const wonIds = rows.map((r) => r.id);
  const ms = await db.select().from(S.wonMilestones).where(inArray(S.wonMilestones.wonProjectId, wonIds));
  const tasks = await db.execute(sql`select id, title, due_date::text as due_date, status, opportunity_id from tasks
    where opportunity_id in (${sql.join(rows.map((r) => sql`${r.oppId}`), sql`, `)}) and status not in ('done','cancelled')`);
  for (const r of rows) {
    const m: Milestone[] = ms.filter((x) => x.wonProjectId === r.id).map((x) => ({
      id: x.id, kind: x.kind, title: x.title, due_date: x.dueDate, amount: x.amount, done: x.done,
    }));
    const t = (tasks.rows as (TaskLite & { opportunity_id: string })[]).filter((x) => x.opportunity_id === r.oppId);
    out.set(r.oppId, { id: r.id, name: r.name, upcoming: upcomingItems(m, t, today, 3) });
  }
  return out;
}

export async function getWonProject(id: string) {
  const [w] = await db.select().from(S.wonProjects).where(eq(S.wonProjects.id, id));
  if (!w) return null;
  const [items, milestones, log, deal] = await Promise.all([
    db.select().from(S.wonItems).where(eq(S.wonItems.wonProjectId, id)).orderBy(asc(S.wonItems.sortOrder), asc(S.wonItems.createdAt)),
    db.select().from(S.wonMilestones).where(eq(S.wonMilestones.wonProjectId, id)).orderBy(asc(S.wonMilestones.sortOrder), asc(S.wonMilestones.dueDate)),
    db.select().from(S.wonLog).where(eq(S.wonLog.wonProjectId, id)).orderBy(sql`occurred_on desc nulls last, created_at desc`),
    db.select({ id: S.opportunities.id, title: S.opportunities.title }).from(S.opportunities).where(eq(S.opportunities.id, w.opportunityId)),
  ]);
  return { ...w, items, milestones, log, deal: deal[0] ?? null };
}
