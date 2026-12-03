import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

const h = vi.hoisted(() => ({ reply: "" as string | (() => string) }));
vi.mock("@/server/ai/providers", async (orig) => {
  const actual = await orig<typeof import("@/server/ai/providers")>();
  return { ...actual,
    getSearchProvider: () => ({ id: "test", label: "Test", search: async (q: string) => [1, 2].map((n) => ({ title: `${q} result ${n}`, url: `https://news.example.com/${encodeURIComponent(q)}/${n}`, snippet: "snippet", publishedAt: "2026-12-01" })) }),
    getAIProvider: () => ({ id: "t", label: "T", complete: async () => (typeof h.reply === "function" ? h.reply() : h.reply) }) };
});

import { db } from "@/db";
import * as S from "@/db/schema";
import { isShortLead, pickDiscoveries, shortLeadQueries } from "@/server/curate";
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
    const mk = (i: number, extra: object) => ({ i, is_project: true, in_uae: true, project_name: `Pick Project ${i}`, summary: `What ${i}`, why: "Why", stage: "under_construction", score: 50 + i, entry_points: [{ venture: "MOOG", how: "Special finishes for lobby" }], ...extra });
    h.reply = JSON.stringify([
      mk(0, { construction_pct: 70, score: 40 }), mk(1, { opening_iso: "2027-01" }), mk(2, { construction_pct: 55 }), mk(3, { construction_pct: 80 }), // 4 short-lead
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
    h.reply = () => JSON.stringify(Array.from({ length: 20 }, (_, i) => ({ i, is_project: i % 2 === 0, in_uae: true, project_name: `Run Proj ${Date.now()}-${i}`, stage: "planning", score: i })));
    const r = await runDiscovery({ title: "Scheduled test", query: null, sectorId: null, location: "UAE", dateFrom: null, dateTo: null, template: "residential", keep: 5 });
    const [s] = await db.select().from(S.researchSessions).where(eq(S.researchSessions.id, r.session.id));
    expect(s.query!.split("\n").length).toBe(9);
    expect(r.created).toBeLessThanOrEqual(5); expect(r.created).toBeGreaterThan(0);
    expect(s.candidates).toBeNull(); expect(s.report).toMatch(/Kept \d+ of \d+/);
    expect(s.report).toMatch(/short-lead project\(s\) found|short lead time/);
  });

  it("AI failure keeps nothing and says so", async () => {
    h.reply = () => { throw new Error("overloaded"); };
    const [session] = await db.insert(S.researchSessions).values({ kind: "discovery", title: "Fail test", candidates: { keep: 5, items: [{ title: "x", url: `https://fail.example.com/${Date.now()}`, query: "q" }] } }).returning();
    const st = await pickDiscoveries(session.id);
    expect(st!.kept).toBe(0); expect(st!.aiError).toMatch(/overloaded/);
  });
});
