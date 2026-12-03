import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import * as S from "@/db/schema";
import { normalizeName, normalizeUrl, sourceFromUrl, toIsoDate } from "@/lib/normalize";
import { todayDubai } from "@/lib/dubai";
import { getAIProvider, getSearchProvider, type SearchResult } from "./ai/providers";
import { notify } from "./core";

/**
 * Morning news: every day the AI reads fresh UAE news and keeps only the 3 items worth reading —
 * urgent project/development news, an exhibition worth attending in the coming week, or a sales launch of a new development.
 */
export const MORNING_READS = 3;

export function newsQueries(today = new Date()) {
  const month = today.toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "Asia/Dubai" });
  return [
    "UAE construction contract awarded",
    "UAE new hotel project announced",
    "UAE fit-out interior contract awarded",
    `Dubai interiors design exhibition ${month}`,
    "Dubai new development sales launch event",
    "Abu Dhabi new project launch",
  ];
}

type Pick = { i: number; category?: string; headline?: string; summary?: string; why?: string; ventures?: string[]; event_date?: string | null; urgency?: number };

const CAT: Record<string, string> = { project: "development", award: "award", tender: "tender", exhibition: "exhibition", sales_launch: "sales_launch", event: "exhibition", launch: "sales_launch" };

export function parsePicks(text: string): Pick[] {
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) return [];
  try { const a = JSON.parse(m[0]); return Array.isArray(a) ? a : []; } catch { return []; }
}

/** Run once per day (safe to call again: it won't pick twice for the same date unless forced). */
export async function runMorningNews(opts: { force?: boolean } = {}) {
  const day = todayDubai();
  const already = await db.select({ id: S.newsItems.id }).from(S.newsItems).where(eq(S.newsItems.pickDate, day));
  if (already.length && !opts.force) return { picked: 0, skipped: "already picked today", day };
  const search = getSearchProvider(); const ai = getAIProvider();
  if (!search) return { picked: 0, skipped: "no search provider", day };
  if (!ai) return { picked: 0, skipped: "AI not connected", day };

  const seen = new Set<string>(); const results: (SearchResult & { q: string })[] = [];
  await Promise.all(newsQueries().map(async (q) => {
    try {
      const days = /exhibition|launch/i.test(q) ? 10 : 3; // events can be announced a little earlier
      for (const r of await search.search(q, { maxResults: 6, days })) {
        const k = normalizeUrl(r.url) ?? r.url;
        if (r.url && !seen.has(k)) { seen.add(k); results.push({ ...r, q }); }
      }
    } catch { /* one failed search shouldn't stop the others */ }
  }));
  const known = results.length ? new Set((await db.execute(sql`select normalized_url from news_items where normalized_url in (${sql.join([...seen].map((u) => sql`${u}`), sql`, `)})`)).rows.map((r: any) => r.normalized_url)) : new Set();
  const fresh = results.filter((r) => !known.has(normalizeUrl(r.url) ?? r.url)).slice(0, 36);
  if (!fresh.length) return { picked: 0, skipped: "nothing new", day, results: results.length };

  const ventures = await db.select().from(S.ventures).where(eq(S.ventures.active, true)).orderBy(S.ventures.sortOrder);
  let picks: Pick[] = [];
  try {
    const reply = await ai.complete(
      `You are the morning news editor for a UAE interiors / FF&E / special-finishes business. Today is ${day} (Dubai). ` +
      `From the results, choose at most ${MORNING_READS} items that are genuinely worth reading this morning. Be very strict: fewer is better than weak. Use only what each result states. Reply with a JSON array only.`,
      `Our ventures:\n${ventures.map((v) => `- ${v.name}: ${(v.services ?? v.description ?? "").toString().slice(0, 200)}`).join("\n")}\n\n` +
      `Good picks: (1) urgent, specific project or development news in the UAE that one of our ventures could act on now — contract awards, fit-out/FF&E stages, openings, new hotels/towers; ` +
      `(2) an exhibition or trade event in the UAE in the next 7–10 days worth attending; (3) a sales launch / launch event of a new development (a chance to meet the developer and its consultants). ` +
      `Skip: market reports, price indices, opinion pieces, anything outside the UAE, anything vague.\n\nResults:\n` +
      fresh.map((r, i) => `[${i}] ${r.title}\nURL: ${r.url}\nDate: ${r.publishedAt ?? "unknown"}\n${(r.snippet ?? "").slice(0, 600)}`).join("\n\n") +
      `\n\nReturn [{"i": index, "category": "project"|"exhibition"|"sales_launch", "headline": short clear headline, "summary": 2 sentences, ` +
      `"why": 1 sentence — why it matters to us / what to do, "ventures": [our venture names it helps], "event_date": date as written if it's an event or launch else null, "urgency": 1–5}] — best first.`,
      { maxTokens: 2000 });
    picks = parsePicks(reply).filter((p) => typeof p.i === "number" && fresh[p.i]).slice(0, MORNING_READS);
  } catch (e) {
    return { picked: 0, skipped: `AI error: ${String((e as Error).message).slice(0, 120)}`, day };
  }

  let picked = 0;
  for (const p of picks) {
    const r = fresh[p.i];
    const title = (p.headline || r.title).slice(0, 300);
    const [row] = await db.insert(S.newsItems).values({
      title, normalizedTitle: normalizeName(title), url: r.url, normalizedUrl: normalizeUrl(r.url) ?? r.url, sourceName: r.sourceName ?? sourceFromUrl(r.url),
      publishedAt: toIsoDate(r.publishedAt), summary: p.summary ?? r.snippet?.slice(0, 1000) ?? null, category: CAT[p.category ?? ""] ?? "development",
      relevance: Math.max(3, Math.min(5, Math.round(p.urgency ?? 4))), pickDate: day, why: p.why ?? null,
      ventureNames: (p.ventures ?? []).filter((v) => typeof v === "string").slice(0, 6), eventDate: p.event_date ?? null, location: "UAE",
    }).onConflictDoNothing().returning();
    if (row) picked++;
  }
  if (picked) await notify(`${picked} morning read${picked === 1 ? "" : "s"} ready`, picks.map((p) => `• ${p.headline ?? ""}`).join("\n").slice(0, 500), "info", "/news");
  return { picked, day, results: results.length, fresh: fresh.length };
}
