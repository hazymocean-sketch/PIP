import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

const h = vi.hoisted(() => ({ reply: "" as string | (() => string), judge: null as null | ((p: string) => string) }));
vi.mock("@/server/ai/providers", async (orig) => {
  const actual = await orig<typeof import("@/server/ai/providers")>();
  return { ...actual,
    getSearchProvider: () => ({ id: "test", label: "Test", search: async (q: string) => [1, 2].map((n) => ({ title: `${q} result ${n}`, url: `https://news.example.com/${encodeURIComponent(q)}/${n}`, snippet: "snippet", publishedAt: "2026-12-01" })) }),
    getAIProvider: () => ({ id: "t", label: "T", complete: async (_s: string, p: string) => p.startsWith("Project:") && h.judge ? h.judge(p) : (typeof h.reply === "function" ? h.reply() : h.reply) }) };
});

import { db } from "@/db";
import * as S from "@/db/schema";
import { isShortLead, pickDiscoveries, rejectReason, shortLeadQueries } from "@/server/curate";
import { runDiscovery } from "@/server/research";
import { createRecord } from "@/server/entities";

const today = new Date("2026-12-03T10:00:00Z");

describe("Short lead time rule", () => {
  it("construction ≥ 50% or opening within ~3 months", () => {
    expect(isShortLead(60, null, today).yes).toBe(true);
    expect(isShortLead(45, null, today).yes).toBe(false);
    expect(isShortLead(null, "2027-02", today).yes).toBe(true);   // ~3 months out
    expect(isShortLead(null, "2027-01-15", today).yes).toBe(true);
    expect(isShortLead(null, "2027-06", today).yes).toBe(false);  // too far
    expect(isShortLead(null, "2025-01", today).yes).toBe(false);  // long past
    expect(isShortLead(null, "Q1 2027", today).yes).toBe(false);  // not exact → not claimed
  });
  it("near-completion searches use the sector's building type and a date two months out", () => {
    const q = shortLeadQueries("healthcare", "UAE", today);
    expect(q[0]).toMatch(/hospital topped out UAE/); expect(q[2]).toMatch(/February 2027/);
  });
});

describe("AI pick", () => {
  it("keeps the best 5 with up to 3 short-lead first, skips non-projects, non-UAE and known projects", async () => {
    const { seedBase } = await import("@/server/seed"); await seedBase();
    await createRecord("projects", { name: "Known Tower Pick" });
    const items = Array.from({ length: 10 }, (_, i) => ({ title: `Article ${i}`, url: `https://pick.example.com/a${i}-${Date.now()}`, snippet: "s", publishedAt: "2026-12-01", query: "q" }));
    const [session] = await db.insert(S.researchSessions).values({ kind: "discovery", title: "Pick test", candidates: { keep: 5, items } }).returning();
    const mk = (i: number, extra: object) => ({ i, is_project: true, in_uae: true, project_name: `Pick Project ${i}`, summary: `What ${i}`, project_type: "hotel", interior_scope: true, why: "Lobby and 200 rooms to furnish next year", stage: "under_construction", score: 70 + i, entry_points: [{ venture: "MOOG", how: "Special finishes for lobby" }], ...extra });
    h.reply = JSON.stringify([
      mk(0, { construction_pct: 70, score: 61 }), mk(1, { opening_iso: "2027-01" }), mk(2, { construction_pct: 55 }), mk(3, { construction_pct: 80 }), // 4 short-lead
      mk(4, {}), mk(5, { score: 99 }), mk(6, {}),
      { i: 7, is_project: false }, mk(8, { in_uae: false }), mk(9, { project_name: "Known Tower Pick" }),
    ]);
    const st = await pickDiscoveries(session.id);
    expect(st!.kept).toBe(5); expect(st!.shortLead).toBe(3);
    expect(st!.notProjects).toBe(1); expect(st!.outsideUae).toBe(1); expect(st!.alreadyKnown).toBe(1);
    const saved = await db.select().from(S.discoveries).where(eq(S.discoveries.researchSessionId, session.id));
    expect(saved.length).toBe(5);
    expect(saved.filter((d) => d.shortLead).length).toBe(3);
    expect(saved.map((d) => d.title)).toContain("Pick Project 5"); // highest-scoring non-short-lead is kept
    expect(saved.map((d) => d.title)).not.toContain("Pick Project 0"); // lowest-scoring short-lead dropped (max 3)
    const one = saved.find((d) => d.title === "Pick Project 2")!;
    expect(one.brief?.entryPoints?.[0].venture).toBe("MOOG"); expect(one.suggestedVentureIds?.length).toBe(1); expect(one.aiGenerated).toBe(true);
  });

  it("a full scheduled run: stages 9 searches, AI picks, report says what happened", async () => {
    h.reply = () => JSON.stringify(Array.from({ length: 20 }, (_, i) => ({ i, is_project: i % 2 === 0, in_uae: true, project_name: `Run Proj ${Date.now()}-${i}`, stage: "planning", project_type: "villas", interior_scope: true, why: "Villas to furnish", entry_points: [{ venture: "Calibro", how: "Furniture" }], score: 60 + i })));
    const r = await runDiscovery({ title: "Scheduled test", query: null, sectorId: null, location: "UAE", dateFrom: null, dateTo: null, template: "residential", keep: 5 });
    const [s] = await db.select().from(S.researchSessions).where(eq(S.researchSessions.id, r.session.id));
    expect(s.query!.split("\n").length).toBe(9);
    expect(r.created).toBeLessThanOrEqual(5); expect(r.created).toBeGreaterThan(0);
    expect(s.candidates).toBeNull(); expect(s.report).toMatch(/Kept \d+ of \d+/);
    expect(s.report).toMatch(/short-lead project\(s\) found|short lead time/);
  });

  it("looks finds up, judges them on their own pages, and keeps none rather than weak ones", async () => {
    const items = [0, 1, 2, 3].map((i) => ({ title: `T${i}`, url: `https://gate.example.com/${i}-${Date.now()}`, snippet: "s", query: "q" }));
    const names = ["Gate Road Upgrade", "Gate Vague Building", "Gate Good Hotel", "Gate Mystery Plot"];
    h.reply = JSON.stringify(names.map((n, i) => ({ i, is_project: true, in_uae: true, project_name: n, project_type: "x building", interior_scope: i !== 0, stage: "announced", why: "ok", entry_points: [], score: 95 })));
    h.judge = (p) => JSON.stringify(p.includes("Gate Good Hotel") ? { development_stage: "under_construction", project_type: "5-star hotel", interior_scope: true, why: "250 rooms under construction, furniture still to be bought", entry_points: [{ venture: "Calibro", how: "Room FF&E" }], score: 85 }
      : p.includes("Vague") ? { project_type: "building", interior_scope: true, why: "There is no information available for handover or project type", entry_points: [{ venture: "MOOG", how: "Finishes" }], score: 90 } : { project_type: null, interior_scope: false, why: null, entry_points: [], score: 20 });
    const [session] = await db.insert(S.researchSessions).values({ kind: "discovery", title: "Gate test", candidates: { keep: 5, items } }).returning();
    const st = await pickDiscoveries(session.id); h.judge = null;
    const saved = await db.select().from(S.discoveries).where(eq(S.discoveries.researchSessionId, session.id));
    expect(saved.map((d) => d.title)).toEqual(["Gate Good Hotel"]); expect(saved[0].brief).toMatchObject({ projectType: "5-star hotel", stage: "under_construction" }); expect(saved[0].score).toBe(85);
    expect(Object.values(st!.rejected).reduce((a, b) => a + b, 0)).toBe(3);
  });

  it("each check turns a weak find down; a good one passes", () => {
    const ok = { project_type: "hotel", interior_scope: true, stage: "fit_out", opening: null, why: "Rooms to furnish in Q2, developer known", entry_points: [{ venture: "Calibro", how: "FF&E" }], score: 70 };
    expect(rejectReason(ok)).toBeNull();
    for (const bad of [{ project_type: null }, { interior_scope: false }, { interior_scope: undefined }, { stage: "completed" }, { stage: "unknown" }, { entry_points: [] }, { score: 59 }, { why: null }, { why: "It has no interior or furniture scope" }]) expect(rejectReason({ ...ok, ...bad })).toBeTruthy();
  });

  it("older weak finds are spotted, good and saved ones are left alone", async () => {
    const { weakSql } = await import("@/server/weak"); const { sql } = await import("drizzle-orm");
    const mk = async (title: string, brief: object, x: object = {}) => (await db.insert(S.discoveries).values({ title, normalizedTitle: title.toLowerCase(), aiGenerated: true, score: 80, brief: { projectName: title, stage: "planning", why: "Rooms to furnish", entryPoints: [{ venture: "MOOG", how: "f" }], ...brief }, ...x }).returning())[0].id;
    const good = await mk("Weak A", {}), bad = await mk("Weak B", { why: "There's no information available for handover" }), none = await mk("Weak C", { entryPoints: [] }), kept = await mk("Weak D", { entryPoints: [] }, { status: "saved" });
    const ids = (await db.execute(sql`select d.id from discoveries d where ${weakSql}`)).rows.map((r: any) => r.id);
    expect(ids).toContain(bad); expect(ids).toContain(none); expect(ids).not.toContain(good); expect(ids).not.toContain(kept);
  });

  it("AI failure keeps nothing and says so", async () => {
    h.reply = () => { throw new Error("overloaded"); };
    const [session] = await db.insert(S.researchSessions).values({ kind: "discovery", title: "Fail test", candidates: { keep: 5, items: [{ title: "x", url: `https://fail.example.com/${Date.now()}`, query: "q" }] } }).returning();
    const st = await pickDiscoveries(session.id);
    expect(st!.kept).toBe(0); expect(st!.aiError).toMatch(/overloaded/);
  });
});
