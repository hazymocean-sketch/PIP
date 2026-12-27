import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";

/** A small pretend web and a pretend AI that answers each role from it. */
type W = { pages: Record<string, { url: string; title: string; text: string; date?: string | null }[]>; first: any[]; read: (p: string) => any[] | string; facts: Record<string, any[]>; check: (p: string) => any; judge: (n: string) => any; prompts: { role: string; p: string }[]; down: string | null; searchFail: RegExp | null; opts: any[]; queries: string[] };
const w = vi.hoisted(() => ({}) as any) as W;
const role = (s: string) => (/list the specific/.test(s) ? "reader" : /extract construction-project facts/.test(s) ? "facts" : /sceptical/.test(s) ? "checker" : /judge/.test(s) ? "judge" : "?");
vi.mock("@/server/ai/providers", async (orig) => ({
  ...(await orig<typeof import("@/server/ai/providers")>()),
  getSearchProvider: () => ({ id: "t", label: "T", search: async (q: string, o: any = {}) => {
    w.queries.push(q); w.opts.push(o); if (w.searchFail?.test(q)) throw new Error("Tavily error 500");
    if (o.topic === "general") { const n = Object.keys(w.pages).find((k) => q.startsWith(`"${k}"`)); return (n ? w.pages[n] : []).map((x) => ({ title: x.title, url: x.url, snippet: "", text: x.text, publishedAt: x.date ?? null })); }
    return w.first.map((r) => ({ ...r })); } }),
  getAIProvider: () => ({ id: "a", label: "A", complete: async (s: string, p: string) => {
    const r = role(s); w.prompts.push({ role: r, p }); if (w.down && (w.down === "all" || w.down === r)) throw new Error("Anthropic error 401: invalid x-api-key");
    if (r === "reader") { const x = w.read(p); return typeof x === "string" ? x : JSON.stringify(x); }
    const name = p.match(/^Project(?: to test)?: (.*?) \(/)?.[1] ?? "";
    if (r === "facts") { // name the page that carries the quote, as the real Reader does
      const pages = [...p.matchAll(/^\[(\d+)\] (?=.*\nhttp)/gm)].map((m, k, a) => ({ i: +m[1], text: p.slice(m.index!, a[k + 1]?.index) }));
      return JSON.stringify((w.facts[name] ?? []).map((c) => ({ ...c, p: pages.find((x) => x.text.includes(c.q))?.i ?? 0 }))); }
    if (r === "checker") return JSON.stringify(w.check(p));
    return JSON.stringify([...p.matchAll(/^\[(\d+)\] (.*)$/gm)].map((m) => ({ i: +m[1], ...w.judge(m[2]) }))); } }),
}));

import { db } from "@/db";
import * as S from "@/db/schema";
import { advanceSession, askAll, fridaySummary, isShortLead, openSessions, parseItems, recheckDiscovery, rejectReason, retrySession, shortLeadQueries, type RunState } from "@/server/curate";
import { buildQueries, MAX_QUERIES, queueForChecking, runDiscovery } from "@/server/research";

const now = new Date("2026-12-27T10:00:00Z");
const idx = (p: string) => [...p.matchAll(/^\[(\d+)\] (.*)\nURL/gm)].map((m) => ({ i: +m[1], t: m[2] }));
const okAll = (p: string) => ({ real: true, in_uae: true, about: [...p.matchAll(/^\[P(\d+)\]/gm)].map((m) => +m[1]), claims: [...p.matchAll(/^\[(\d+)\] \w+ =/gm)].map((m) => ({ i: +m[1], ok: true })) });
const good = { summary: "A hotel.", interior_scope: true, why: "250 rooms in fit-out, FF&E still to be bought from the developer", entry_points: [{ venture: "Calibro", how: "Room FF&E" }], score: 82 };
/** A normal project with two independent articles and quotes that hold. */
function world(name: string, x: { opening?: string; stage?: string; text?: string; urls?: [string, string] } = {}) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), text = x.text ?? `${name} is a 5-star hotel in Dubai developed by Emaar Properties. Work at ${name} is ${x.stage ?? "under construction"} and ${name} will open in ${x.opening ?? "Q3 2028"}.`;
  w.pages[name] = [{ url: x.urls?.[0] ?? `https://www.zawya.com/2026/12/01/${slug}`, title: name, text, date: "2026-12-01" }, { url: x.urls?.[1] ?? `https://www.meed.com/${slug}`, title: `${name} news`, text: `According to people close to the scheme, ${name} in Dubai, a 5-star hotel, is moving ahead with Emaar Properties as client.`, date: "2026-11-20" }];
  w.facts[name] = [{ f: "type", v: "5-star hotel", p: 0, q: `${name} is a 5-star hotel in Dubai` }, { f: "location", v: "Dubai", p: 0, q: `${name} is a 5-star hotel in Dubai` }, { f: "developer", v: "Emaar Properties", p: 0, q: "developed by Emaar Properties" },
    { f: "stage", v: (x.stage ?? "under construction").replace(" ", "_"), p: 0, q: `Work at ${name} is ${x.stage ?? "under construction"}` }, { f: "opening", v: x.opening ?? "Q3 2028", p: 0, q: `${name} will open in ${x.opening ?? "Q3 2028"}` }];
}
const item = (t: string, i = 0) => ({ title: t, url: `https://news.example.com/${encodeURIComponent(t)}-${i}`, snippet: `${t} in Dubai`, publishedAt: "2026-12-10", query: "q" });
const run = async (items: any[], st: Partial<RunState> = {}, x: object = {}) => (await db.insert(S.researchSessions).values({ kind: "discovery", title: "Run", provider: "t", status: "running", candidates: { keep: 5, items, stage: "read", template: "custom", ...st }, ...x }).returning())[0].id;
const sess = async (id: string) => (await db.select().from(S.researchSessions).where(eq(S.researchSessions.id, id)))[0];
const saved = (id: string) => db.select().from(S.discoveries).where(eq(S.discoveries.researchSessionId, id));
const far = () => Date.now() + 60_000;

beforeEach(() => { Object.assign(w, { pages: {}, facts: {}, first: [], prompts: [], down: null, searchFail: null, opts: [], queries: [], check: okAll, judge: () => good,
  read: (p: string) => idx(p).map(({ i, t }) => ({ i, projects: [{ name: t, location: "Dubai", in_uae: true, interiors: true }] })) }); });

describe("rules", () => {
  it("short lead: 50%+ built or an exact date in the next 3 months; a date that has passed never counts", () => {
    expect(isShortLead(60, null, now).yes).toBe(true); expect(isShortLead(45, null, now).yes).toBe(false);
    expect(isShortLead(null, "2027-02", now).yes).toBe(true); expect(isShortLead(null, "2026-12-27", now).yes).toBe(true);
    for (const past of ["2026-12-26", "2026-12-15", "2026-11"]) expect(isShortLead(null, past, now).yes).toBe(false);
    expect(isShortLead(null, "2027-06", now).yes).toBe(false); expect(isShortLead(null, "Q1 2027", now).yes).toBe(false);
  });
  it("all 8 hotel searches run, also with typed words", () => {
    expect(buildQueries(null, "UAE", "hotels-resorts").slice(0, MAX_QUERIES)).toHaveLength(8);
    expect(buildQueries("beach hotel", "UAE", "hotels-resorts").slice(0, MAX_QUERIES)).toContain("hotel main contractor awarded UAE");
    expect(shortLeadQueries("healthcare", "UAE", now)[2]).toMatch(/February 2027/);
  });
  it("the Judge's verdict must be a real reason to pursue", () => {
    expect(rejectReason(good)).toBeNull();
    for (const bad of [{ interior_scope: false }, { interior_scope: undefined }, { entry_points: [] }, { score: 59 }, { why: null }, { why: "There is no information available for handover or project type" }]) expect(rejectReason({ ...good, ...bad })).toBeTruthy();
  });
});

describe("AI replies that are cut off", () => {
  const full = JSON.stringify([{ i: 0, a: "x ] }" }, { i: 1, a: [1] }, { i: 2 }]);
  it("keeps the complete part", () => { expect(parseItems(full)).toHaveLength(3); expect(parseItems(full.slice(0, -4)).map((x) => x.i)).toEqual([0, 1]); expect(parseItems("sorry")).toEqual([]); });
  it("asks again for what is missing, in smaller batches, and reports what never came", async () => {
    const sizes: number[] = [], got: number[] = [];
    const missed = await askAll<{ i: number }>([0, 1, 2, 3, 4, 5], async (ids) => { sizes.push(ids.length); const r = JSON.stringify(ids.filter((i) => i !== 5).map((i) => ({ i }))); return ids.length > 2 ? r.slice(0, r.length / 2) : r; }, (x) => got.push(x.i));
    expect(got.sort()).toEqual([0, 1, 2, 3, 4]); expect(missed).toEqual([5]); expect(sizes[0]).toBe(6); expect(Math.max(...sizes.slice(1))).toBeLessThan(6);
  });
});

describe("a run, step by step", () => {
  it("saves a checked project with a source and quote for every fact, and never shows the Checker a score", async () => {
    world("Harbour Test Hotel"); const id = await run([item("Harbour Test Hotel")]);
    expect(await advanceSession(id, far(), now)).toMatchObject({ done: true, saved: 1, status: "completed" });
    const [d] = await saved(id);
    expect(d).toMatchObject({ status: "new", developerName: "Emaar Properties", location: "Dubai", sourceName: "zawya.com", publishedAt: "2026-12-01", score: 82 });
    expect(d.brief).toMatchObject({ label: "verified", stage: "under_construction", stageAsOf: "2026-12-01", stale: false, opening: "Q3 2028" });
    for (const k of ["type", "location", "developer", "stage", "opening"]) { const e = d.brief!.facts![k][0]; expect(e.url).toMatch(/^https/); expect(w.pages["Harbour Test Hotel"][0].text).toContain(e.quote); }
    expect(w.prompts.map((x) => x.role)).toEqual(["reader", "facts", "checker", "judge"]);
    expect(w.prompts.find((x) => x.role === "checker")!.p).not.toMatch(/score/i);
    expect((await sess(id)).candidates).toMatchObject({ stage: "done", items: [], saved: 1 });
  });

  it("drops a neighbour's fact: the 132 rooms of Janu are not Wynn's, and an invented quote never passes", async () => {
    world("Wynn Test Island"); const p = w.pages["Wynn Test Island"][0]; p.text += " Next door, Janu will add a 132-key hotel built by Beta Contracting. Gamma Interiors is nearby.";
    w.facts["Wynn Test Island"].push({ f: "main_contractor", v: "Beta Contracting", p: 0, q: "a 132-key hotel built by Beta Contracting" }, { f: "fitout_contractor", v: "Delta Fitout", p: 0, q: "Delta Fitout won the fit-out" }, { f: "architect", v: "Gamma Interiors", p: 0, q: "Wynn was designed by Gamma Interiors" });
    w.check = (x) => ({ ...okAll(x), claims: okAll(x).claims.map((c) => ({ ...c, ok: !new RegExp(`^\\[${c.i}\\] main_contractor`, "m").test(x) })) });
    const id = await run([item("Wynn Test Island")]); await advanceSession(id, far(), now);
    const [d] = await saved(id); expect(d.brief!.mainContractor).toBeNull(); expect(d.brief!.others).toEqual([]);
    expect(w.prompts.find((x) => x.role === "checker")!.p).not.toMatch(/Delta Fitout|architect =/); // failed in code, before the Checker
  });

  it("turns down what should never be saved, and lists it with the reason", async () => {
    const names = ["Opened Test Resort", "Nowhere Test Tower", "Abroad Test Hotel", "Concept Test Centre", "Crude Test Pipeline", "Weak Test Hotel", "Finished Test Mall"]; names.forEach((n) => world(n));
    world("Opened Test Resort", { opening: "15 December 2026", stage: "refurbishment" });
    w.facts["Nowhere Test Tower"] = w.facts["Nowhere Test Tower"].filter((c) => c.f !== "location");
    w.check = (p) => /Concept/.test(p) ? { real: false, in_uae: null, about: [], claims: [] } : /Abroad/.test(p) ? { ...okAll(p), in_uae: false } : okAll(p);
    w.judge = (n) => (/Weak/.test(n) ? { ...good, score: 40 } : good);
    w.read = (p) => idx(p).map(({ i, t }) => ({ i, projects: [{ name: t, in_uae: null, interiors: !/Pipeline/.test(t), finished: /Finished/.test(t) }] }));
    const id = await run(names.map((n, i) => item(n, i))); const r = await advanceSession(id, far(), now); const s = await sess(id);
    expect(r).toMatchObject({ saved: 0, status: "completed" }); expect(s.report).toMatch(/^Completed, nothing good enough/);
    const why = Object.fromEntries(s.candidates!.near!.map((n) => [n.name, n.reason]));
    expect(why).toMatchObject({ "Opened Test Resort": "Opening date has already passed", "Nowhere Test Tower": "UAE location not confirmed", "Abroad Test Hotel": "Outside the UAE", "Concept Test Centre": "Could not be proved to be a real, specific project", "Crude Test Pipeline": "Nothing to furnish or finish", "Weak Test Hotel": "Weak lead (scored 40)", "Finished Test Mall": "Already open or handed over" });
  });

  it("keeps at most 5, up to 3 short lead first, and never pads", async () => {
    const names = Array.from({ length: 8 }, (_, i) => `Many Test Hotel ${"ABCDEFGH"[i].repeat(6)}`);
    names.forEach((n, i) => world(n, i < 4 ? { opening: "February 2027" } : {})); w.judge = (n) => ({ ...good, score: 60 + names.indexOf(n) });
    const id = await run(names.map((n, i) => item(n, i))); await advanceSession(id, far(), now); const d = await saved(id);
    expect(d).toHaveLength(5); expect(d.filter((x) => x.shortLead)).toHaveLength(3); expect(d.map((x) => x.title)).not.toContain(names[0]);
    expect((await sess(id)).candidates!.near!.filter((n) => /already had its best 5/.test(n.reason))).toHaveLength(3);
  });

  it("social posts only → unverified lead in Needs verification; the client's own account counts as official", async () => {
    world("Social Test Hotel", { urls: ["https://www.instagram.com/p/abc", "https://www.facebook.com/somebroker/posts/1"] }); world("Official Test Hotel", { urls: ["https://www.instagram.com/emaarproperties/p/xyz", "https://www.facebook.com/groups/1/posts/2"] });
    const noLink = [item("Social Test Hotel"), item("Official Test Hotel", 1)].map((x) => ({ ...x, url: x.url.replace("news.example.com", "facebook.com/broker") }));
    const id = await run(noLink); await advanceSession(id, far(), now); const d = Object.fromEntries((await saved(id)).map((x) => [x.title, x]));
    expect(d["Social Test Hotel"]).toMatchObject({ status: "needs_verification" }); expect(d["Social Test Hotel"].brief!.label).toBe("unverified");
    expect(d["Official Test Hotel"]).toMatchObject({ status: "new", sourceName: "instagram.com" }); expect(d["Official Test Hotel"].brief!.label).toBe("verified");
    const { filterWhere } = await import("@/server/discovery-list");
    const rev = (await db.execute(sql`select d.title from discoveries d where ${filterWhere({ status: "review", run: id })}`)).rows.map((r: any) => r.title); expect(rev).toEqual(["Official Test Hotel"]);
  });

  it("“Also reported by” lists only pages about the project", async () => {
    world("Pages Test Hotel"); w.pages["Pages Test Hotel"].push({ url: "https://www.other.com/x", title: "Dubai property prices", text: "Prices rose again across Dubai this month, brokers said.", date: "2026-12-05" });
    w.check = (p) => ({ ...okAll(p), about: [0, 1, 2, 3] });
    const id = await run([item("Pages Test Hotel")]); await advanceSession(id, far(), now); const [d] = await saved(id);
    expect([d.url, ...d.brief!.sources!.map((s) => s.url)].join()).not.toContain("other.com"); expect(d.brief!.sources!.every((s) => "date" in s)).toBe(true);
  });
});

describe("failures", () => {
  it("AI down: results are kept, only the AI step is repeated, and it is never called Completed", async () => {
    w.first = [item("Outage Test Hotel")]; world("Outage Test Hotel"); w.down = "all";
    const r = await runDiscovery({ title: "Out", query: "x", sectorId: null, location: "UAE", dateFrom: null, dateTo: null, template: "custom", keep: 5 }, { until: far() });
    expect(r).toMatchObject({ done: false, created: 0 }); expect(r.paused).toMatch(/401/); let s = await sess(r.session.id);
    expect(s.status).toBe("running"); expect(s.candidates!.items).toHaveLength(1); expect(s.report).toMatch(/results are kept/);
    expect(await openSessions()).not.toContain(s.id); expect(await openSessions(new Date(Date.now() + 11 * 60_000))).toContain(s.id);
    const n = w.queries.length; for (let i = 0; i < 4; i++) await advanceSession(s.id, far());
    s = await sess(s.id); expect(s.status).toBe("failed"); expect(s.report).toMatch(/^Failed\./); expect(s.candidates!.items).toHaveLength(1); expect(w.queries.length).toBe(n);
    w.down = null; expect(await retrySession(s.id)).toBe(true); expect(await advanceSession(s.id, far())).toMatchObject({ done: true, saved: 1, status: "completed" });
    expect(w.queries.slice(n).every((q) => q.startsWith('"Outage'))).toBe(true); // no first search repeated
  });
  it("AI down half-way: finished steps are not repeated", async () => {
    world("Half Test Hotel"); w.down = "checker"; const id = await run([item("Half Test Hotel")]);
    expect(await advanceSession(id, far(), now)).toMatchObject({ done: false, stage: "check" }); w.down = null; w.prompts = [];
    expect(await advanceSession(id, far(), now)).toMatchObject({ done: true, saved: 1 }); expect(w.prompts.map((x) => x.role)).toEqual(["checker", "judge"]);
  });
  it("a look-up that fails twice holds the project for the next run; the run is Partly failed", async () => {
    world("Held Test Hotel"); w.searchFail = /^"Held/; const id = await run([item("Held Test Hotel")]);
    expect(await advanceSession(id, far(), now)).toMatchObject({ done: true, saved: 0, status: "partial" }); expect(w.queries.filter((q) => q.startsWith('"Held'))).toHaveLength(4);
    expect((await sess(id)).candidates!.near![0].reason).toMatch(/held for the next run/);
    w.searchFail = null; const next = await run([]); expect(await advanceSession(next, far(), now)).toMatchObject({ saved: 1 });
  });
  it("a weekly run that stops half-way carries on in the same run, without searching again", async () => {
    const { tick } = await import("@/server/workflows/engine"); await db.update(S.workflows).set({ enabled: false });
    world("Weekly Test Hospital"); w.first = [item("Weekly Test Hospital")]; w.down = "all";
    const [wf] = await db.insert(S.workflows).values({ name: `Weekly ${Date.now()}`, triggerType: "schedule", schedule: { every: "week", weekday: 5, at: "08:00" }, mode: "automate", enabled: true, nextRunAt: new Date(Date.now() - 1000), steps: [{ type: "run_discovery", config: { location: "UAE", template: "healthcare", keep: 5 } }] }).returning();
    await tick(); const runs = () => db.select().from(S.workflowRuns).where(eq(S.workflowRuns.workflowId, wf.id));
    expect((await runs())[0]).toMatchObject({ status: "retrying", attempt: 1 }); const n = w.queries.length; expect(n).toBe(9);
    w.down = null; const later = new Date(Date.now() + 15 * 60_000); await db.execute(sql`update research_sessions set candidates = candidates - 'next' where status = 'running'`);
    await tick(later); expect((await runs()).map((r) => r.status)).toEqual(["completed"]); expect(w.queries.slice(n).every((q) => q.startsWith('"Weekly'))).toBe(true);
    const note = (await db.select().from(S.notifications)).filter((x) => /Weekly discovery: 1 kept/.test(x.title)); expect(note).toHaveLength(1);
  });
  it("some searches failing is Partly failed; all of them is Failed", async () => {
    world("Part Test Hotel"); w.first = [item("Part Test Hotel")]; w.searchFail = /villa/;
    const p = { title: "P", query: null, sectorId: null, location: "UAE", dateFrom: null, dateTo: null, template: "residential", keep: 5 };
    expect((await runDiscovery(p, { until: far() })).status).toBe("partial"); w.searchFail = /./; expect((await runDiscovery(p, { until: far() })).status).toBe("failed");
  });
  it("out of time: progress is saved and the next check finishes it; two checks never share a run", async () => {
    world("Slow Test Hotel"); w.first = [item("Slow Test Hotel")];
    const r = await runDiscovery({ title: "Slow", query: "slow", sectorId: null, location: "UAE", dateFrom: null, dateTo: null, template: "custom", keep: 5 }, { until: Date.now() - 1 });
    expect(r.done).toBe(false); expect(await openSessions()).toContain(r.session.id);
    const both = await Promise.all([advanceSession(r.session.id, far()), advanceSession(r.session.id, far())]); expect(both.filter((x) => x.done)).toHaveLength(1); expect(await saved(r.session.id)).toHaveLength(1);
  });
});

describe("wider pass, dates, updates, agents, summary", () => {
  it("nothing found → one wider pass of 90 days, then stop", async () => {
    w.first = [item("Zero Test")]; w.read = (p) => idx(p).map(({ i }) => ({ i, projects: [] }));
    const r = await runDiscovery({ title: "W", query: null, sectorId: null, location: "UAE", dateFrom: null, dateTo: null, template: "healthcare", keep: 5 }, { until: far() });
    expect(r).toMatchObject({ created: 0, done: true, status: "completed" }); expect(w.opts.filter((o) => o.days === 90)).toHaveLength(6); expect(w.queries).toHaveLength(9 + 6); expect((await sess(r.session.id)).report).toMatch(/last 90 days once/);
  });
  it("“Published from” leaves out older and undated results", async () => {
    w.first = [item("Old"), item("New"), item("Undated")].map((x, i) => ({ ...x, publishedAt: ["2026-11-02", new Date().toISOString().slice(0, 10), null][i] })); w.read = (p) => idx(p).map(({ i }) => ({ i, projects: [] }));
    const from = new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10); await runDiscovery({ title: "F", query: "f", sectorId: null, location: "UAE", dateFrom: from, dateTo: null, template: "custom" }, { until: far() });
    expect(w.opts[0].days).toBeGreaterThanOrEqual(5); expect(w.opts[0].days).toBeLessThan(8); expect(idx(w.prompts[0].p).map((x) => x.t)).toEqual(["New"]);
  });
  it("a known project with a newer stage or date becomes an update, not a new discovery", async () => {
    const [d] = await db.insert(S.discoveries).values({ title: "Known Test Hotel", normalizedTitle: "known test hotel", status: "saved", publishedAt: "2026-06-01", brief: { projectName: "Known Test Hotel", stage: "planning", opening: "2027" } }).returning();
    world("Known Test Hotel"); const id = await run([item("Known Test Hotel")]); await advanceSession(id, far(), now); expect(await saved(id)).toHaveLength(0);
    const [n] = await db.select().from(S.discoveries).where(eq(S.discoveries.id, d.id)); expect(n.brief!.updates!.map((u) => [u.field, u.from, u.to])).toEqual([["stage", "planning", "under_construction"], ["opening", "2027", "Q3 2028"]]); expect(n.brief!.stage).toBe("planning");
    expect((await sess(id)).report).toMatch(/Updates to projects you already have: Known Test Hotel/);
    const again = await run([item("Known Test Hotel", 2)]); await advanceSession(again, far(), now); expect((await db.select().from(S.discoveries).where(eq(S.discoveries.id, d.id)))[0].brief!.updates).toHaveLength(2);
  });
  it("agent results go through the same checks; a search-engine page is never a source", async () => {
    world("Agent Test Mall"); const q = await queueForChecking([item("Agent Test Mall"), { title: "AHS", url: "https://tavily.com/knowledge/company/x" }], { title: "Agent" });
    expect(q!.count).toBe(1); expect(await saved(q!.id)).toHaveLength(0); await advanceSession(q!.id, far(), now); expect(await saved(q!.id)).toHaveLength(1);
  });
  it("one summary when every sector of the week is done", async () => {
    const mk = (status: string, c: object) => db.insert(S.researchSessions).values({ kind: "discovery", title: "s", status, candidates: { keep: 5, items: [], stage: "done", batch: "2027-01-01", ...c } as RunState });
    await mk("completed", { saved: 2, results: 40, near: [{ name: "a", url: null, reason: "Already completed" }] }); expect(await fridaySummary("2027-01-01", 2)).toBe(false);
    await mk("failed", { saved: 0, results: 44, aiError: "401" }); expect(await Promise.all([fridaySummary("2027-01-01", 2), fridaySummary("2027-01-01", 2)])).toContain(true);
    const n = (await db.select().from(S.notifications)).filter((x) => x.title.includes("from 84 results")); expect(n).toHaveLength(1); expect(n[0].title).toBe("Weekly discovery: 2 kept from 84 results · 1 sector with problems"); expect(n[0].body).toMatch(/1 × already completed/); expect(n[0].body).toMatch(/Failed \(AI did not answer\)/);
  });
  it("“Find missing details” corrects a wrong fact, not only blanks", async () => {
    world("Fix Test Hotel"); const [d] = await db.insert(S.discoveries).values({ title: "Fix Test Hotel", normalizedTitle: "fix test hotel", url: "https://old.example.com/a", brief: { projectName: "Fix Test Hotel", developer: "Nakheel", stage: "announced" } }).returning();
    expect((await recheckDiscovery(d, now)).changed).toBeGreaterThan(2); const [n] = await db.select().from(S.discoveries).where(eq(S.discoveries.id, d.id)); expect(n.brief).toMatchObject({ developer: "Emaar Properties", stage: "under_construction", label: "verified" });
  });
  it("older weak finds are still spotted; saved ones are left alone", async () => {
    const { weakSql } = await import("@/server/weak");
    const mk = async (title: string, brief: object, x: object = {}) => (await db.insert(S.discoveries).values({ title, normalizedTitle: title.toLowerCase(), aiGenerated: true, score: 80, brief: { projectName: title, stage: "planning", why: "Rooms to furnish", entryPoints: [{ venture: "MOOG", how: "f" }], ...brief }, ...x }).returning())[0].id;
    const ok = await mk("Weak A", {}), bad = await mk("Weak B", { why: "There's no information available for handover" }), kept = await mk("Weak D", { entryPoints: [] }, { status: "saved" });
    const ids = (await db.execute(sql`select d.id from discoveries d where ${weakSql}`)).rows.map((r: any) => r.id); expect(ids).toContain(bad); expect(ids).not.toContain(ok); expect(ids).not.toContain(kept);
  });
});
