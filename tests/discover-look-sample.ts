// Made-up rows for discover-look-e2e.mjs. Local test database only.
import { db, pool } from "../src/db"; import * as S from "../src/db/schema";
if (!/localhost.*pip_local/.test(process.env.DATABASE_URL ?? "")) throw new Error("Local test database only");
(async () => {
  await db.delete(S.discoveries); await db.delete(S.researchSessions);
  const near = [{ name: "Opened Resort", url: "https://a.example.com", reason: "Opening date has already passed" }, { name: "Test Rail", url: null, reason: "Nothing to furnish or finish" }];
  const [r] = await db.insert(S.researchSessions).values({ kind: "discovery", title: "Test run", status: "partial", report: "Partly failed.", candidates: { keep: 5, items: [], stage: "done", near } }).returning();
  await db.insert(S.researchSessions).values({ kind: "discovery", title: "Failed run", status: "failed", createdAt: new Date(Date.now() - 864e5), candidates: { keep: 5, stage: "done", items: [{ title: "x", url: "https://b.example.com/x", query: "q" }] } });
  const e = (value: string, quote: string, x: object = {}) => [{ value, quote, url: "https://news.example.com/a", source: "news.example.com", date: "2026-03-01", ...x }];
  const mk = (title: string, label: S.SourceLabel, status: string, x: object = {}) => db.insert(S.discoveries).values({ researchSessionId: r.id, title, normalizedTitle: title.toLowerCase(), aiGenerated: true, status, score: 74, url: `https://news.example.com/${encodeURIComponent(title)}`, sourceName: "news.example.com", publishedAt: "2026-03-01", location: "Al Marjan Island",
    brief: { projectName: title, projectType: "Hotel", label, stage: "under_construction", stageAsOf: "2026-03-01", stale: true, opening: "2027", developer: "Test Developer", checkedAt: "2026-12-27", summary: "A test hotel.", why: "Rooms to furnish.", entryPoints: [{ venture: "Calibro", how: "Rooms" }], sources: [{ url: "https://c.example.com", title: "Second article", date: null }],
      facts: { developer: e("Test Developer", "Test Developer has broken ground", { official: true }), stage: e("under_construction", "has broken ground"), opening: e("2027", "completion in 2027", { conflicts: [{ value: "early 2028", quote: "opens early 2028", url: "https://d.example.com", source: "d.example.com", date: "2026-01-01" }] }) }, ...x } });
  await mk("Look Test Partly", "partly_verified", "new"); await mk("Look Test Social", "unverified", "needs_verification");
  await mk("Look Test Hotel", "verified", "new", { updates: [{ field: "opening", from: "2026", to: "2027", url: "u", source: "d.example.com", date: "2026-03-01", quote: "q", at: "x" }] });
  await pool.end();
})();
