import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
const h = vi.hoisted(() => ({ reply: "" }));
vi.mock("@/server/ai/providers", async (orig) => {
  const actual = await orig<typeof import("@/server/ai/providers")>();
  return { ...actual,
    getSearchProvider: () => ({ id: "t", label: "T", search: async (q: string) => [1, 2].map((n) => ({ title: `${q} ${n}`, url: `https://news.example.com/${encodeURIComponent(q)}/${n}/${Date.now()}`, snippet: "s", publishedAt: "2026-12-03" })) }),
    getAIProvider: () => ({ id: "a", label: "A", complete: async () => h.reply }) };
});
import { db } from "@/db";
import * as S from "@/db/schema";
import { runMorningNews, newsQueries } from "@/server/news-brief";
import { todayDubai } from "@/lib/dubai";

describe("Morning news", () => {
  it("covers projects, exhibitions and sales launches", () => {
    const q = newsQueries().join(" | ");
    expect(q).toMatch(/exhibition/); expect(q).toMatch(/sales launch/); expect(q).toMatch(/contract awarded/);
  });
  it("keeps at most 3, stores why/ventures/event date, and doesn't pick twice a day", async () => {
    await db.delete(S.newsItems).where(eq(S.newsItems.pickDate, todayDubai()));
    h.reply = JSON.stringify([0, 1, 2, 3, 4].map((i) => ({ i, category: i === 1 ? "exhibition" : i === 2 ? "sales_launch" : "project", headline: `Read ${i}`, summary: "Two sentences.", why: "Meet the fit-out contractor.", ventures: ["MOOG"], event_date: i === 1 ? "9–11 Dec 2026" : null, urgency: 5 })));
    const r = await runMorningNews();
    expect(r.picked).toBe(3);
    const rows = await db.select().from(S.newsItems).where(eq(S.newsItems.pickDate, todayDubai()));
    expect(rows.length).toBe(3);
    expect(rows.find((x) => x.category === "exhibition")?.eventDate).toBe("9–11 Dec 2026");
    expect(rows[0].ventureNames).toEqual(["MOOG"]); expect(rows[0].why).toMatch(/fit-out/);
    const again = await runMorningNews();
    expect(again.picked).toBe(0); expect(again.skipped).toMatch(/already/);
  });
  it("picks nothing rather than weak items when the AI returns none", async () => {
    await db.delete(S.newsItems).where(eq(S.newsItems.pickDate, todayDubai()));
    h.reply = "[]";
    expect((await runMorningNews()).picked).toBe(0);
  });
});
