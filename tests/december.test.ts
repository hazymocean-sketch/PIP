import { describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";

const h = vi.hoisted(() => ({ ai: null as null | ((p: string) => string), page: "", opts: [] as any[] }));
vi.mock("@/server/ai/providers", async (orig) => ({
  ...(await orig<typeof import("@/server/ai/providers")>()),
  getSearchProvider: () => ({ id: "t", label: "T", search: async (q: string, o: any) => { h.opts.push(o); return [{ title: "Page", url: `https://x.example.com/${encodeURIComponent(q)}`, snippet: "", text: h.page }]; } }),
  getAIProvider: () => (h.ai ? { id: "a", label: "A", complete: async (_s: string, p: string) => h.ai!(p) } : null),
}));
import { db } from "@/db";
import * as S from "@/db/schema";
import { createRecord, updateRecord, parseFields } from "@/server/entities";
import { goLive, mergeProjectDeals, rehomeDeals, closeDeal, stopLive, upgradeDeals } from "@/server/live";
import { fillDiscovery } from "@/server/curate";
import { groundFacts } from "@/server/facts";
import { stateSql, taskDaySql } from "@/server/project-state";
import { nextScheduledRun, tick, workDue } from "@/server/workflows/engine";
import { seedBase } from "@/server/seed";
import { layoutDay } from "@/lib/day-layout";
import { handoverYear, inPeriod, profileFor } from "@/lib/project-type";
import { atDubai, addDays, timeOf, todayDubai } from "@/lib/dubai";
import { PROJECT_FIELDS, MEETING_FIELDS } from "@/lib/fields";

const vs = () => db.select().from(S.ventures).orderBy(S.ventures.sortOrder);
const link = (projectId: string, ventureId: string) => db.insert(S.projectVentures).values({ projectId, ventureId });
const deals = (id: string) => db.select().from(S.opportunities).where(eq(S.opportunities.projectId, id));
const stateOf = async (id: string) => ((await db.execute(sql`select ${stateSql} as s from projects p where p.id = ${id}`)).rows[0] as any).s;
const stage = async (v: string, name: string) => (await db.select().from(S.pipelineStages).where(and(eq(S.pipelineStages.ventureId, v), eq(S.pipelineStages.name, name))))[0];

describe("one project, one stage", () => {
  it("stock → pursue → live, with one deal for two ventures", async () => {
    const p = await createRecord("projects", { name: "State Tower", estimatedValue: "1000000.00" }); const v = await vs();
    await link(p.id, v[0].id); await link(p.id, v[3].id);
    expect(await stateOf(p.id)).toBe("stock");
    await goLive(p.id); await goLive(p.id);
    const [d, ...more] = await deals(p.id);
    expect(more.length).toBe(0); expect(Number(d.estimatedValue)).toBe(1000000); expect(await stateOf(p.id)).toBe("pursue");
    await stopLive(p.id); expect(await stateOf(p.id)).toBe("stock");
    await goLive(p.id); await closeDeal(d.id, "won"); expect(await stateOf(p.id)).toBe("live");
    expect((await goLive(p.id)).created).toBe(0); expect(await stateOf(p.id)).toBe("live");
  });
  it("dropping the first venture keeps the deal at the same stage", async () => {
    const p = await createRecord("projects", { name: "Drop Venture Mall" }); const v = await vs();
    await link(p.id, v[0].id); await link(p.id, v[3].id); await goLive(p.id);
    const [d] = await deals(p.id); await db.update(S.opportunities).set({ stageId: (await stage(v[0].id, "Negotiation")).id }).where(eq(S.opportunities.id, d.id));
    await db.delete(S.projectVentures).where(and(eq(S.projectVentures.projectId, p.id), eq(S.projectVentures.ventureId, v[0].id)));
    await rehomeDeals(p.id);
    const [n] = await deals(p.id); expect(n.ventureId).toBe(v[3].id); expect(n.stageId).toBe((await stage(v[3].id, "Negotiation")).id);
  });
  it("joins existing per-venture deals without losing tasks, meetings, notes or the furthest stage", async () => {
    const p = await createRecord("projects", { name: "Holm Twin" }); const v = await vs();
    const mk = async (i: number, st: string, x: object) => (await db.insert(S.opportunities).values({ title: `Holm Twin — ${v[i].name}`, projectId: p.id, ventureId: v[i].id, stageId: (await stage(v[i].id, st)).id, ...x }).returning())[0];
    const a = await mk(0, "Identified", { estimatedValue: "500000", nextAction: "Call" }), b = await mk(3, "Negotiation", { notes: "mine" });
    await db.insert(S.tasks).values({ title: "keep me", opportunityId: a.id }); await db.insert(S.meetings).values({ title: "keep me too", opportunityId: a.id, startsAt: new Date() });
    expect(await mergeProjectDeals(p.id)).toBe(1);
    const all = await deals(p.id); expect(all.map((x) => x.id)).toEqual([b.id]);
    expect(Number(all[0].estimatedValue)).toBe(500000); expect(all[0].notes).toMatch(/mine/); expect(all[0].notes).toMatch(/Calibro deal.*Identified.*Call/s); expect(all[0].title).toBe("Holm Twin");
    expect((await db.select().from(S.tasks).where(eq(S.tasks.opportunityId, b.id))).length).toBe(1);
    expect((await db.select().from(S.meetings).where(eq(S.meetings.opportunityId, b.id))).length).toBe(1);
    expect((await db.select().from(S.projectVentures).where(eq(S.projectVentures.projectId, p.id))).length).toBe(2);
    expect((await db.select().from(S.auditLog).where(eq(S.auditLog.entityId, a.id)))[0].snapshot).toBeTruthy();
    expect(await upgradeDeals()).toBe(0);
  });
  it("never deletes a deal that has its own Live project page", async () => {
    const p = await createRecord("projects", { name: "Two Wins" }); const v = await vs();
    for (const i of [0, 3]) { const [o] = await db.insert(S.opportunities).values({ title: `W${i}`, projectId: p.id, ventureId: v[i].id }).returning(); await closeDeal(o.id, "won"); }
    expect(await mergeProjectDeals(p.id)).toBe(0); expect((await deals(p.id)).length).toBe(2);
  });
  it("expected value: saving either side updates both", async () => {
    const p = await createRecord("projects", { name: "Deja Vu test", estimatedValue: "1000000.00" }); await goLive(p.id); const [d] = await deals(p.id);
    await db.update(S.opportunities).set({ estimatedValue: "900000" }).where(eq(S.opportunities.id, d.id)); // the old mismatch
    await updateRecord("projects", p.id, { name: "Deja Vu test", estimatedValue: "1000000.00" });
    expect(Number((await deals(p.id))[0].estimatedValue)).toBe(1000000);
    await updateRecord("opportunities", d.id, { title: "x", estimatedValue: "1200000.00" });
    expect(Number((await db.select().from(S.projects).where(eq(S.projects.id, p.id)))[0].estimatedValue)).toBe(1200000);
  });
});

describe("finding facts", () => {
  const brief = { projectName: "Palm Test Hotel", stage: null } as S.DiscoveryBrief;
  const disc = async () => (await db.insert(S.discoveries).values({ title: "Palm Test Hotel", normalizedTitle: "palm test hotel", brief }).returning())[0];
  it("fills blanks from pages, searching the whole web rather than recent news", async () => {
    h.page = "Palm Test Hotel is developed by Emaar Properties. Main contractor: Khansaheb. Handover is planned for Q3 2028."; h.opts = [];
    h.ai = () => JSON.stringify({ developer: "Emaar Properties PJSC", main_contractor: "Khansaheb", expected_completion: "Q3 2028", others: [{ name: "Invented Architects", role: "architect" }] });
    const d = await disc(); expect(await fillDiscovery({ id: d.id, brief, location: "Dubai" })).toBe(3);
    const [n] = await db.select().from(S.discoveries).where(eq(S.discoveries.id, d.id));
    expect(n.brief).toMatchObject({ developer: "Emaar Properties PJSC", mainContractor: "Khansaheb", opening: "Q3 2028" }); expect(n.brief!.others ?? []).toEqual([]);
    expect(n.developerName).toBe("Emaar Properties PJSC"); expect(h.opts.every((o) => o.topic === "general" && o.full)).toBe(true);
  });
  it("drops anything not written in the pages", () => {
    expect(groundFacts({ developer: "Nakheel", main_contractor: "ALEC", expected_completion: "2031" }, "Built by ALEC, opening 2028")).toMatchObject({ developer: null, main_contractor: "ALEC", expected_completion: null });
    expect(groundFacts({ developer: "Ale" }, "Built by ALEC").developer).toBeNull();
  });
});

describe("scheduler", () => {
  it("sectors are due Friday 08:00 Dubai; news is off; a redeploy does not move them", async () => {
    await seedBase();
    const w = await db.select().from(S.workflows); const weekly = w.filter((x) => x.name.startsWith("Weekly discovery —"));
    expect(weekly.length).toBe(7); expect(weekly.every((x) => x.enabled && x.schedule?.at === "08:00" && x.schedule.weekday === 5)).toBe(true);
    expect(w.some((x) => /morning news/i.test(x.name) && x.enabled)).toBe(false);
    expect(nextScheduledRun(weekly[0].schedule, new Date("2026-12-24T00:00:00Z"))!.toISOString()).toBe("2026-12-25T04:00:00.000Z");
    const past = new Date(Date.now() - 60_000); await db.update(S.workflows).set({ nextRunAt: past }).where(eq(S.workflows.id, weekly[0].id));
    await seedBase(); expect((await db.select().from(S.workflows).where(eq(S.workflows.id, weekly[0].id)))[0].nextRunAt!.getTime()).toBe(past.getTime());
  });
  it("two checks at once run each job once, two sectors per check", async () => {
    h.ai = () => "[]"; h.page = "nothing";
    await db.update(S.workflows).set({ enabled: false }); const weekly = (await db.select().from(S.workflows)).filter((x) => x.name.startsWith("Weekly discovery —")).slice(0, 3);
    for (const x of weekly) await db.update(S.workflows).set({ enabled: true, nextRunAt: new Date(Date.now() - 1000), steps: [x.steps[0]] }).where(eq(S.workflows.id, x.id));
    expect(await workDue()).toBe(true);
    await Promise.all([tick(new Date(), "timer"), tick(new Date(), "app")]);
    while (await workDue()) await tick(new Date(), "app");
    for (const x of weekly) expect((await db.select().from(S.workflowRuns).where(eq(S.workflowRuns.workflowId, x.id))).length).toBe(1);
  });
});

describe("agenda and forms", () => {
  it("open past-due tasks count as today; done ones do not move", async () => {
    const t = await createRecord("tasks", { title: "late", dueDate: addDays(todayDubai(), -3) });
    const day = ((await db.execute(sql`select ${taskDaySql()}::text as d from tasks t where t.id = ${t.id}`)).rows[0] as any).d; expect(day).toBe(todayDubai());
  });
  it("tasks and meetings link to the project's one deal", async () => {
    const p = await createRecord("projects", { name: "Link Tower" }); await goLive(p.id); const [d] = await deals(p.id);
    expect((await createRecord("meetings", { title: "m", projectId: p.id, startsAt: new Date() })).opportunityId).toBe(d.id);
    const t = await createRecord("tasks", { title: "t", projectId: p.id }); expect(t.opportunityId).toBe(d.id);
    expect((await updateRecord("tasks", t.id, { title: "t", projectId: null })).opportunityId).toBeNull();
  });
  it("draws to scale: overlaps side by side, same-slot tasks together", () => {
    const i = (id: string, kind: "task" | "meeting", from: number, to: number) => ({ id, kind, title: id, href: "#", from, to });
    const b = layoutDay([i("m", "meeting", 780, 870), i("a", "task", 840, 900), i("b", "task", 840, 900), i("z", "meeting", 960, 1020)]);
    expect(b.length).toBe(3); expect(b[0]).toMatchObject({ from: 780, to: 870, col: 0, cols: 2 }); expect(b[1].items.length).toBe(2); expect(b[1].col).toBe(1); expect(b[2].cols).toBe(1);
  });
  it("dates: Dubai time, midnight end, four-digit years", () => {
    expect(atDubai("2026-12-24", "13:00").toISOString()).toBe("2026-12-24T09:00:00.000Z"); expect(timeOf(atDubai("2026-12-24", "24:00"))).toBe("00:00");
    const fd = new FormData(); fd.set("title", "x"); fd.set("startsAt_d", "20260-01-01"); fd.set("startsAt_t", "10:00"); expect(() => parseFields(fd, MEETING_FIELDS)).toThrow(/four digits/);
  });
  it("stock periods and per-type fields", () => {
    expect(handoverYear("Q4 2027 or Q1 2028")).toBe(2028); expect(inPeriod("2028", "2027-2028") && inPeriod("2028", "2028-2029")).toBe(true); expect(inPeriod("2033", "2030")).toBe(true); expect(inPeriod(null, "unknown")).toBe(true); expect(inPeriod("2027", "2030")).toBe(false);
    expect(profileFor("office-commercial").operator).toBe(false); expect(profileFor("hotels-resorts", "resort").operator).toBe(true); expect(profileFor("hotels-resorts", "branded-residences").operator).toBe(true); expect(profileFor("residential", "villas").operator).toBe(false);
    expect(PROJECT_FIELDS.some((f) => f.name === "estimatedValue")).toBe(true);
  });
});
