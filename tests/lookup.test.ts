import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

/** A small pretend web and AI for Research by name. */
const w = vi.hoisted(() => ({ web: [] as any[], read: {} as Record<string, any[]>, facts: {} as Record<string, any[]>, judge: {} as Record<string, any>, down: false, searchDown: false, queries: [] as { q: string; o: any }[], roles: [] as string[] }));
vi.mock("@/server/ai/providers", async (orig) => ({
  ...(await orig<typeof import("@/server/ai/providers")>()),
  getSearchProvider: () => ({ id: "t", label: "T", search: async (q: string, o: any = {}) => { w.queries.push({ q, o }); if (w.searchDown) throw new Error("Tavily error 500"); return w.web.filter((x) => !x.only || q.includes(x.only)); } }),
  getAIProvider: () => ({ id: "a", label: "A", complete: async (s: string, p: string) => {
    if (w.down) throw new Error("Anthropic error 529");
    if (/one company or place/.test(s)) { w.roles.push("read"); return JSON.stringify([...p.matchAll(/^\[(\d+)\] (.*)\nURL: (.*)/gm)].map((m) => ({ i: +m[1], projects: w.read[m[3]] ?? [] }))); }
    const name = p.match(/^Project(?: to test)?: (.*?) \(/)?.[1] ?? "";
    if (/extract construction-project facts/.test(s)) { w.roles.push("facts " + name); const pages = [...p.matchAll(/^\[(\d+)\] (?=.*\nhttp)/gm)].map((m, k, a) => ({ i: +m[1], text: p.slice(m.index!, a[k + 1]?.index) }));
      return JSON.stringify((w.facts[name] ?? []).map((c) => ({ ...c, p: pages.find((x) => x.text.includes(c.q))?.i ?? 0 }))); }
    if (/sceptical/.test(s)) return JSON.stringify({ real: true, in_uae: true, about: [...p.matchAll(/^\[P(\d+)\]/gm)].map((m) => +m[1]), claims: [...p.matchAll(/^\[(\d+)\] \w+ =/gm)].map((m) => ({ i: +m[1], ok: true })) });
    return JSON.stringify([...p.matchAll(/^\[(\d+)\] (.*)$/gm)].map((m) => ({ i: +m[1], summary: "S.", interior_scope: true, why: "Rooms to furnish", entry_points: [{ venture: "Calibro", how: "FF&E" }], score: 75, ...w.judge[m[2]] })));
  } }),
}));

import { db } from "@/db";
import * as S from "@/db/schema";
import { openSessions, advanceSession } from "@/server/curate";
import { advanceLookup, CHECK_AT_ONCE, checkForNew, checkMore, deleteLookup, linkFor, loadLookup, lookupQueries, outsideEmirate, outsideHandover, projectKey, recentLookups, retryLookup, saveLookupResult, startLookup, usual, type LookupAsk } from "@/server/lookup";
import { saveDiscoveryAsProject } from "@/server/research";
import { sameNumbers } from "@/lib/normalize";

const now = new Date("2026-12-28T10:00:00Z"), far = () => Date.now() + 60_000;
const dev = (x: Partial<LookupAsk> = {}): LookupAsk => ({ name: "Zenda Properties", who: "developer", emirate: null, sector: null, handover: null, ...x });
const page = (slug: string, text: string, x: object = {}) => ({ title: slug, url: `https://news.example.com/${slug}`, snippet: "", text, publishedAt: "2026-11-01", ...x });
/** A project with an article that names it, its developer, stage and date. */
function project(name: string, x: { by?: string; opening?: string; stage?: string; place?: string } = {}) {
  const by = x.by ?? "Zenda Properties", open = x.opening ?? "Q3 2028", place = x.place ?? "Dubai", slug = name.toLowerCase().replace(/ /g, "-");
  const a = page(slug, `${name} is a new hotel in ${place} developed by ${by}. ${name} is under construction and will open in ${open}.`); w.web.push(a);
  w.facts[name] = [{ f: "type", v: "hotel", q: `${name} is a new hotel in ${place}` }, { f: "location", v: place, q: `${name} is a new hotel in ${place}` }, { f: "developer", v: by, q: `developed by ${by}` }, { f: "stage", v: "under_construction", q: `${name} is under construction` }, { f: "opening", v: open, q: `will open in ${open}` }];
  return a.url;
}
const p = (name: string, x: object = {}) => ({ name, theirs: true, in_uae: true, ...x });
const run = async (a = dev()) => { const id = (await startLookup(a))!; for (let k = 0; k < 6; k++) if ((await advanceLookup(id, far(), now)).done) break; return id; };
const row = (v: any, name: string) => v.rows.find((r: any) => r.name === name);

beforeEach(async () => { Object.assign(w, { web: [], read: {}, facts: {}, judge: {}, down: false, searchDown: false, queries: [], roles: [] }); await db.delete(S.discoveries); await db.delete(S.opportunities); await db.delete(S.projects); await db.delete(S.researchSessions); });

describe("the searches", () => {
  it("every search names the company, and none is limited to the last 30 days", () => {
    for (const who of ["developer", "contractor", "designer", "operator", "project", "area"] as const) for (const { q, opts } of lookupQueries(dev({ who }), now)) { expect(q).toContain('"Zenda Properties"'); expect(opts.topic === "general" || opts.days === 365).toBe(true); }
    expect(lookupQueries(dev({ emirate: "Sharjah", sector: "healthcare" }), now)[0].q).toMatch(/hospital.*Sharjah/);
  });
});

describe("rules", () => {
  it("spelling variants are one project, phases are not", () => {
    expect(projectKey("Skyrise by Binghatti", "Binghatti")).toBe(projectKey("Binghatti Skyrise Dubai", "Binghatti")); expect(projectKey("Gardens Phase 1", "X")).not.toBe(projectKey("Gardens Phase 2", "X")); expect(projectKey("Zenda 1", "Zenda")).not.toBe(projectKey("Zenda 2", "Zenda"));
    expect(sameNumbers("Creek Tower Phase 1", "Creek Tower Phase 2")).toBe(false); expect(sameNumbers("The Creek Tower", "Creek Tower")).toBe(true);
  });
  it("filters keep what is not known", () => {
    expect(outsideEmirate("Palm Jumeirah", "Dubai")).toBe(false); expect(outsideEmirate("Ras Al Khaimah", "Dubai")).toBe(true); expect(outsideEmirate("Al Ain", "Abu Dhabi")).toBe(false);
    expect(outsideHandover(null, "2028")).toBe(false); expect(outsideHandover("Q3 2028", "2028")).toBe(false); expect(outsideHandover("2027", "2028")).toBe(true); expect(outsideHandover("2032", "2030")).toBe(false); expect(outsideHandover("2029", "2030")).toBe(true);
  });
  it("the usual contractor needs at least two projects", () => {
    const r = (contractor: string | null) => ({ contractor, designer: null, developer: "D" });
    expect(usual("developer", [r("ALEC"), r("ALEC Engineering & Contracting LLC"), r("Other"), r(null)])).toEqual([{ label: "Usual main contractor", name: "ALEC", n: 2, of: 4 }]); expect(usual("developer", [r("A1 Build"), r("B2 Build")])).toEqual([]);
  });
  it("a project by someone else is not called theirs", () => {
    const f = (v: string, text: string) => ({ name: "Tower", where: null, items: [], hint: 0, pages: [{ url: "https://a.com", title: "Tower", date: null, text }], claims: [{ f: "developer" as const, v, p: 0, q: v }], about: [0], inUae: true, checked: true });
    expect(linkFor(dev(), f("Zenda", "Tower by Zenda"), now)).toBe("confirmed"); expect(linkFor(dev(), f("Rival Homes", "Tower by Rival Homes, next to a Zenda site"), now)).toBe("mentioned"); expect(linkFor(dev(), f("Rival Homes", "Tower by Rival Homes"), now)).toBeNull();
  });
});

describe("a whole search", () => {
  it("lists every project, says why some do not fit, and leaves Discover alone", async () => {
    const list = page("zenda-portfolio", "Zenda Properties portfolio"), a = project("Aqua Hotel"), b = project("Bay Resort", { opening: "Q1 2028", place: "Ras Al Khaimah" }); project("Rival Hotel", { by: "Rival Homes" }); w.web.unshift(list);
    w.web.push(page("unrelated", "A page about something else entirely"));
    w.read[list.url] = [p("Aqua Hotel"), p("Bay Resort"), p("Old Hotel", { finished: true }), p("Zenda Plots", { interiors: false }), p("Zenda Properties"), p("Rival Hotel"), p("Other", { theirs: false }), p("London Hotel", { in_uae: false })]; w.read[a] = [p("Aqua Hotel by Zenda")]; w.read[b] = [p("Bay Resort")];
    w.judge["Bay Resort"] = { interior_scope: false };
    const v = (await loadLookup(await run()))!;
    expect(v.status).toBe("completed"); expect(v.rows.map((r) => r.name).sort()).toEqual(["Aqua Hotel", "Bay Resort", "Old Hotel", "Rival Hotel", "Zenda Plots"]);
    expect(row(v, "Aqua Hotel")).toMatchObject({ state: "new", link: "confirmed", stage: "under_construction", opening: "Q3 2028", end: "2028-09-30", developer: "Zenda Properties" }); expect(row(v, "Aqua Hotel").brief.facts.developer[0].quote).toContain("developed by Zenda");
    expect(row(v, "Old Hotel").out).toBe("Already open or handed over"); expect(row(v, "Zenda Plots").out).toBe("Nothing to furnish or finish"); expect(row(v, "Bay Resort").out).toBe("Nothing left to furnish or finish"); expect(row(v, "Rival Hotel")).toMatchObject({ link: "mentioned", developer: "Rival Homes" }); // shown with a warning
    expect(await db.select().from(S.discoveries)).toHaveLength(0); expect(w.roles.filter((r) => r.startsWith("facts")).length).toBe(3);
  });
  it("missing facts are shown, not used to turn a project down", async () => {
    const a = page("zen", "Zen Tower is a planned tower by Zenda Properties."); w.web.push(a); w.read[a.url] = [p("Zen Tower")]; w.facts["Zen Tower"] = [{ f: "developer", v: "Zenda Properties", q: "tower by Zenda Properties" }];
    expect(row(await loadLookup(await run()), "Zen Tower")).toMatchObject({ state: "new", opening: null, contractor: null, end: null });
  });
  it("Stock saves one project once; a project already in PIP is recognised without checking it again", async () => {
    const a = project("Aqua Hotel"); w.read[a] = [p("Aqua Hotel", { sector: "hotels-resorts" })]; const id = await run(), key = row(await loadLookup(id), "Aqua Hotel").key;
    const s1 = (await saveLookupResult(id, key))!, s2 = (await saveLookupResult(id, key))!; expect(s2.projectId).toBe(s1.projectId); const all = await db.select().from(S.projects); expect(all).toHaveLength(1); expect(all[0]).toMatchObject({ developmentStage: "under_construction", expectedCompletion: "Q3 2028", isLive: false }); expect(all[0].sectorId).toBeTruthy();
    expect(row(await loadLookup(id), "Aqua Hotel")).toMatchObject({ state: "known", projectId: s1.projectId }); w.roles = [];
    const again = await loadLookup(await run()); expect(row(again, "Aqua Hotel")).toMatchObject({ state: "known", projectId: s1.projectId, opening: "Q3 2028" }); expect(w.roles.some((r) => r.startsWith("facts"))).toBe(false);
    await deleteLookup(id); expect(await db.select().from(S.projects)).toHaveLength(1); expect(await saveLookupResult(id, key)).toBeNull();
  });
  it("Phase 2 is never merged into Phase 1", async () => {
    const [d1] = await db.insert(S.discoveries).values({ title: "Zenda Gardens Phase 1", normalizedTitle: "zenda gardens phase 1" }).returning(), [d2] = await db.insert(S.discoveries).values({ title: "Zenda Gardens Phase 2", normalizedTitle: "zenda gardens phase 2" }).returning();
    const a = await saveDiscoveryAsProject(d1.id, { name: d1.title, ventureIds: [] }), b = await saveDiscoveryAsProject(d2.id, { name: d2.title, ventureIds: [] }); expect(b.id).not.toBe(a.id); expect(b.mergedInto).toBeUndefined();
  });
  it("Check for new adds only new projects", async () => {
    const a = project("Aqua Hotel"); w.read[a] = [p("Aqua Hotel")]; const id = await run(); const b = project("Coral Hotel"); w.read[b] = [p("Coral Hotel")]; w.roles = [];
    expect(await checkForNew(id)).toBe(true); await advanceLookup(id, far(), now); const v = (await loadLookup(id))!; expect(v.rows.map((r) => [r.name, r.round])).toEqual([["Aqua Hotel", 1], ["Coral Hotel", 2]]); expect(w.roles.filter((r) => r.startsWith("facts"))).toEqual(["facts Coral Hotel"]);
    expect(await recentLookups()).toMatchObject([{ name: "Zenda Properties", who: "Developer", n: 2 }]);
  });
  it("a long list is checked in parts, and the rest waits by name", async () => {
    const list = page("zenda-all", "Zenda Properties all projects"); w.web.push(list); const names = Array.from({ length: CHECK_AT_ONCE + 3 }, (_, i) => `Hotel ${String.fromCharCode(65 + i)}x`); w.read[list.url] = names.map((n) => p(n)); names.forEach((n) => project(n));
    const id = await run(); let v = (await loadLookup(id))!; expect(v.rows).toHaveLength(CHECK_AT_ONCE); expect(v.waiting).toHaveLength(3); expect(await checkMore(id)).toBe(true); expect(await checkMore(id)).toBe(false); await advanceLookup(id, far(), now); v = (await loadLookup(id))!; expect(v.rows.filter((r) => r.state === "new")).toHaveLength(CHECK_AT_ONCE + 3); expect(v.waiting).toHaveLength(0);
  });
  it("the AI being down keeps the work; a failed search says so and can be tried again", async () => {
    const a = project("Aqua Hotel"); w.read[a] = [p("Aqua Hotel")]; w.down = true; const id = (await startLookup(dev()))!; const r = await advanceLookup(id, far(), now); expect(r).toMatchObject({ done: false, paused: "Anthropic error 529" }); expect((await loadLookup(id))!.paused).toBeTruthy(); expect(await openSessions()).not.toContain(id);
    w.down = false; expect(await retryLookup(id)).toBe(true); expect((await advanceLookup(id, far(), now)).done).toBe(true); expect((await loadLookup(id))!.rows).toHaveLength(1);
    w.searchDown = true; const id2 = await run(); expect((await loadLookup(id2))!).toMatchObject({ status: "failed", error: "Tavily error 500" }); w.searchDown = false; expect(await retryLookup(id2)).toBe(true); await advanceLookup(id2, far(), now); expect((await loadLookup(id2))!.rows).toHaveLength(1);
  });
  it("a search whose page was closed is finished in the background; two callers never overlap", async () => {
    const a = project("Aqua Hotel"); w.read[a] = [p("Aqua Hotel")]; const id = (await startLookup(dev()))!; expect(await openSessions()).toContain(id); await Promise.all([advanceSession(id, far(), now), advanceSession(id, far(), now)]);
    expect((await db.select().from(S.researchSessions).where(eq(S.researchSessions.id, id)))[0].status).toBe("completed"); expect((await loadLookup(id))!.rows).toHaveLength(1); expect(w.roles.filter((r) => r === "read")).toHaveLength(1);
  });
});
