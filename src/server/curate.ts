import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import * as S from "@/db/schema";
import type { DiscoveryBrief } from "@/db/schema";
import { normalizeName, normalizeUrl, sourceFromUrl, toIsoDate } from "@/lib/normalize";
import { getAIProvider } from "./ai/providers";
import { emitEvent } from "./core";

/**
 * AI pick for discovery runs: every search result is read by the AI, only real UAE projects survive,
 * projects already in Discover or Projects are skipped, and the best N are kept — short-lead ones first
 * (construction past 50%, or opening within ~3 months of the discovery date).
 */

export const KEEP_SCHEDULED = 5;
export const KEEP_MANUAL = 10;
export const SHORT_LEAD_MAX = 3;
export const SHORT_LEAD_DAYS = 92; // "2–3 months"

/** What each sector calls its buildings, for the near-completion searches. */
const SECTOR_NOUN: Record<string, string> = {
  "hotels-resorts": "hotel", residential: "residential tower", "office-commercial": "office tower", "fnb-retail-leisure": "mall",
  "education-institutional": "school campus", healthcare: "hospital", "government-cultural": "mosque",
};

/** Extra searches that target projects close to completion. */
export function shortLeadQueries(sectorSlug: string | null, location: string | null, today = new Date()) {
  const noun = (sectorSlug && SECTOR_NOUN[sectorSlug === "hotels" ? "hotels-resorts" : sectorSlug]) || "project";
  const loc = location || "UAE";
  const inTwo = new Date(today); inTwo.setUTCMonth(inTwo.getUTCMonth() + 2);
  const month = inTwo.toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  return [`${noun} topped out ${loc}`, `${noun} nearing completion ${loc}`, `${noun} opening ${month} ${loc}`];
}

/** Short lead = construction ≥ 50%, or an opening/handover date within ~3 months (not in the past). */
export function isShortLead(constructionPct: number | null | undefined, openingIso: string | null | undefined, today = new Date()) {
  if (typeof constructionPct === "number" && constructionPct >= 50 && constructionPct < 100) return { yes: true, reason: `Construction about ${Math.round(constructionPct)}% complete` };
  if (openingIso && /^\d{4}-\d{2}(-\d{2})?$/.test(openingIso)) {
    const [y, m, d] = openingIso.split("-").map(Number);
    // a month-only date counts from the end of that month
    const when = d ? Date.UTC(y, m - 1, d) : Date.UTC(y, m, 0);
    const days = (when - today.getTime()) / 864e5;
    if (days >= -15 && days <= SHORT_LEAD_DAYS) return { yes: true, reason: `Opening ${openingIso} — within 3 months` };
  }
  return { yes: false, reason: null };
}

type AiItem = {
  i: number; is_project: boolean; in_uae?: boolean; project_name?: string | null; location?: string | null; summary?: string | null; why?: string | null;
  value?: string | null; stage?: string | null; construction_pct?: number | null; opening?: string | null; opening_iso?: string | null;
  developer?: string | null; main_contractor?: string | null; others?: { name: string; role: string }[]; entry_points?: { venture: string; how: string }[]; score?: number;
};

const STAGES = ["announced", "planning", "approved", "tendering", "under_construction", "fit_out", "completed", "refurbishment", "unknown"];

export function parseItems(text: string): AiItem[] {
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) return [];
  try { const a = JSON.parse(m[0]); return Array.isArray(a) ? a : []; } catch { return []; }
}

const real = (v: unknown): v is string => typeof v === "string" && v.trim().length > 1 && !/^(unknown|n\/a|none|null|not (stated|mentioned|found))$/i.test(v.trim());

/** Pick the best discoveries from the staged results of a run. Returns counts for the run report. */
export async function pickDiscoveries(sessionId: string) {
  const [session] = await db.select().from(S.researchSessions).where(eq(S.researchSessions.id, sessionId));
  if (!session?.candidates) return null;
  const ai = getAIProvider();
  const keep = session.candidates.keep || KEEP_SCHEDULED;
  const today = new Date();

  // De-duplicate staged results and drop URLs we've already seen
  const seen = new Set<string>(); const items: NonNullable<typeof session.candidates>["items"] = [];
  for (const c of session.candidates.items) { const k = normalizeUrl(c.url) ?? c.url; if (!seen.has(k)) { seen.add(k); items.push(c); } }
  const known = items.length ? new Set((await db.execute(sql`select normalized_url from discoveries where normalized_url in (${sql.join([...seen].map((u) => sql`${u}`), sql`, `)})`)).rows.map((r: any) => r.normalized_url)) : new Set();
  const fresh = items.filter((c) => !known.has(normalizeUrl(c.url) ?? c.url)).slice(0, 48);
  const stats = { results: items.length, alreadySeenUrls: items.length - fresh.length, notProjects: 0, outsideUae: 0, alreadyKnown: 0, kept: 0, shortLead: 0, detailed: 0, aiError: null as string | null };
  if (!ai || !fresh.length) return { ...stats, aiError: ai ? null : "AI not connected" };

  const ventures = await db.select().from(S.ventures).where(eq(S.ventures.active, true)).orderBy(S.ventures.sortOrder);
  const sector = session.sectorId ? (await db.select().from(S.sectors).where(eq(S.sectors.id, session.sectorId)))[0] : null;
  const ventureText = ventures.map((v) => `- ${v.name}: ${(v.services ?? v.description ?? "").toString().slice(0, 240)}`).join("\n");

  const all: (AiItem & { src: (typeof fresh)[number] })[] = [];
  // All batches are read in parallel so a run stays well inside the time limit
  const starts = Array.from({ length: Math.ceil(fresh.length / 16) }, (_, k) => k * 16);
  await Promise.all(starts.map(async (start) => {
    const batch = fresh.slice(start, start + 16);
    try {
      const reply = await ai.complete(
        `You are a business-development analyst for UAE interiors/FF&E companies. You read news search results and extract construction/development projects. ` +
        `Use ONLY what each result states — never guess names, values, dates or percentages; use null when not stated. Today is ${today.toISOString().slice(0, 10)}. Reply with a JSON array only.`,
        `Sector being searched: ${sector?.name ?? "any"}.\nOur ventures and what they sell:\n${ventureText}\n\nResults:\n` +
        batch.map((r, k) => `[${start + k}] ${r.title}\nURL: ${r.url}\nDate: ${r.publishedAt ?? "unknown"}\n${(r.snippet ?? "").slice(0, 700)}`).join("\n\n") +
        `\n\nFor EVERY result return one object: {"i": index, "is_project": true only if it is about one specific named building/development project (not a market report, list or company news), ` +
        `"in_uae": boolean, "project_name": short name, "location": emirate/area or null, "summary": 1–2 sentences on what it is, "why": 1–2 sentences on why it's worth pursuing for our ventures, ` +
        `"value": contract/project value as stated or null, "stage": one of ${STAGES.join("|")}, "construction_pct": number if a completion % is stated else null, ` +
        `"opening": opening/handover/completion date as written or null, "opening_iso": that date as YYYY-MM (or YYYY-MM-DD) if it can be read exactly, else null, ` +
        `"developer": string|null, "main_contractor": string|null, "others": [{"name","role"}] (consultant, architect, interior designer, operator, fit-out contractor…), ` +
        `"entry_points": [{"venture": one of our venture names, "how": one short line}] only for ventures that genuinely fit, "score": 0–100 how good a lead this is for us}.`,
        { maxTokens: 6000 });
      for (const it of parseItems(reply)) { const src = fresh[it.i]; if (src && typeof it.i === "number") all.push({ ...it, src }); }
    } catch (e) { stats.aiError = String((e as Error).message).slice(0, 160); }
  }));

  // Filter, merge articles about the same project, and skip projects we already have
  const byName = new Map<string, (typeof all)[number] & { extra: { url: string; title?: string | null }[]; sl: { yes: boolean; reason: string | null } }>();
  for (const it of all) {
    if (!it.is_project || !real(it.project_name)) { stats.notProjects++; continue; }
    if (it.in_uae === false) { stats.outsideUae++; continue; }
    const key = normalizeName(it.project_name);
    const sl = isShortLead(typeof it.construction_pct === "number" ? it.construction_pct : null, it.opening_iso ?? null, today);
    const prev = byName.get(key);
    if (prev) { prev.extra.push({ url: it.src.url, title: it.src.title }); if ((it.score ?? 0) > (prev.score ?? 0)) Object.assign(prev, { ...it, extra: prev.extra, sl: sl.yes ? sl : prev.sl }); else if (sl.yes && !prev.sl.yes) prev.sl = sl; continue; }
    byName.set(key, { ...it, extra: [], sl });
  }
  const { existingProjectFor } = await import("./research");
  const candidates: typeof byName extends Map<string, infer V> ? V[] : never = [];
  for (const it of byName.values()) {
    const name = it.project_name!;
    const inDiscover = (await db.execute(sql`select 1 from discoveries where normalized_title = ${normalizeName(name)} or similarity(normalized_title, ${normalizeName(name)}) >= 0.7 limit 1`)).rows.length;
    if (inDiscover || (await existingProjectFor(name))) { stats.alreadyKnown++; continue; }
    candidates.push(it);
  }

  // Up to 3 short-lead first, then the best of the rest
  const score = (x: { score?: number }) => (typeof x.score === "number" ? x.score : 0);
  const short = candidates.filter((c) => c.sl.yes).sort((a, b) => score(b) - score(a)).slice(0, SHORT_LEAD_MAX);
  const rest = candidates.filter((c) => !short.includes(c)).sort((a, b) => score(b) - score(a)).slice(0, Math.max(0, keep - short.length));
  const chosen = [...short, ...rest].slice(0, keep);

  const ventureByName = new Map(ventures.flatMap((v) => [[normalizeName(v.name), v.id], [normalizeName(v.name.replace(/\s*\(.*\)\s*$/, "")), v.id]] as [string, string][]));
  const saved: { id: string; brief: DiscoveryBrief; location: string | null }[] = [];
  for (const c of chosen) {
    const brief: DiscoveryBrief = {
      projectName: c.project_name!, headline: c.src.title, summary: c.summary ?? null, why: c.why ?? null, value: real(c.value) ? c.value : null,
      stage: c.stage && STAGES.includes(c.stage) ? c.stage : null, constructionPct: typeof c.construction_pct === "number" ? c.construction_pct : null,
      opening: real(c.opening) ? c.opening : null, openingIso: c.opening_iso ?? null, shortLeadReason: c.sl.reason,
      developer: real(c.developer) ? c.developer : null, mainContractor: real(c.main_contractor) ? c.main_contractor : null,
      others: (c.others ?? []).filter((o) => o && real(o.name)).slice(0, 8), entryPoints: (c.entry_points ?? []).filter((e) => e && real(e.venture) && real(e.how)).slice(0, 6),
      sources: c.extra.slice(0, 5),
    };
    const ventureIds = [...new Set((brief.entryPoints ?? []).map((e) => ventureByName.get(normalizeName(e.venture))).filter(Boolean) as string[])];
    const operator = (brief.others ?? []).find((o) => /operator/i.test(o.role))?.name ?? null;
    const [d] = await db.insert(S.discoveries).values({
      researchSessionId: session.id, title: brief.projectName.slice(0, 300), normalizedTitle: normalizeName(brief.projectName), summary: brief.summary ?? c.src.snippet?.slice(0, 4000) ?? null,
      url: c.src.url, normalizedUrl: normalizeUrl(c.src.url), sourceName: c.src.sourceName ?? sourceFromUrl(c.src.url), publishedAt: toIsoDate(c.src.publishedAt),
      sectorId: session.sectorId, location: c.location ?? session.location, developerName: brief.developer, operatorName: operator,
      infoStatus: "reported", aiGenerated: true, shortLead: c.sl.yes, score: Math.max(0, Math.min(100, Math.round(score(c)))), brief,
      suggestedVentureIds: ventureIds.length ? ventureIds : null,
    }).returning();
    await emitEvent("discovery.created", "discovery", d.id, { shortLead: c.sl.yes });
    saved.push({ id: d.id, brief, location: d.location });
    stats.kept++; if (c.sl.yes) stats.shortLead++;
  }
  // Second pass: look each find up by name to fill in developer, contractor and handover date
  const done = await Promise.all(saved.map((x) => fillDiscovery(x).catch(() => 0)));
  stats.detailed = done.filter(Boolean).length;
  return stats;
}

/** Fill the blanks in one discovery's brief from the web. Only empty facts; returns how many were filled. */
export async function fillDiscovery(d: { id: string; brief: DiscoveryBrief; location: string | null }) {
  if (d.brief.developer && d.brief.mainContractor && d.brief.opening) return 0;
  const { findFacts } = await import("./facts");
  const { facts, results } = await findFacts({ name: d.brief.projectName, where: d.location });
  if (!facts) return 0;
  const b: DiscoveryBrief = { ...d.brief }; let n = 0;
  if (!b.developer && facts.developer) { b.developer = facts.developer; n++; }
  if (!b.mainContractor && facts.main_contractor) { b.mainContractor = facts.main_contractor; n++; }
  if (!b.opening && facts.expected_completion) { b.opening = facts.expected_completion; n++; }
  if ((!b.stage || b.stage === "unknown") && facts.development_stage && STAGES.includes(facts.development_stage) && facts.development_stage !== "unknown") { b.stage = facts.development_stage; n++; }
  const known = new Set((b.others ?? []).map((o) => normalizeName(o.name)));
  for (const o of facts.others ?? []) if (!known.has(normalizeName(o.name)) && (b.others ?? []).length < 8) { b.others = [...(b.others ?? []), o]; n++; }
  if (!n) return 0;
  const have = new Set((b.sources ?? []).map((s) => s.url));
  b.sources = [...(b.sources ?? []), ...results.filter((r) => !have.has(r.url)).slice(0, 4).map((r) => ({ url: r.url, title: r.title }))];
  await db.update(S.discoveries).set({ brief: b, developerName: b.developer ?? null, operatorName: sql`coalesce(${S.discoveries.operatorName}, ${(b.others ?? []).find((o) => /operator/i.test(o.role))?.name ?? null})`, updatedAt: new Date() }).where(eq(S.discoveries.id, d.id));
  return n;
}

export function pickReport(st: NonNullable<Awaited<ReturnType<typeof pickDiscoveries>>>, keep: number) {
  const lines = [
    `Kept ${st.kept} of ${st.results} search result(s) — ${st.shortLead} short lead time (target 2–3), best ${keep} per run.`,
    `Skipped: ${st.alreadySeenUrls} already seen, ${st.notProjects} not a specific project, ${st.outsideUae} outside the UAE, ${st.alreadyKnown} already in Discover/Projects.`,
  ];
  if (st.kept) lines.push(`Looked up developer, contractor and handover date by name: details added to ${st.detailed} of ${st.kept}.`);
  if (st.shortLead < 2 && st.kept) lines.push(`Only ${st.shortLead} short-lead project(s) found in this run's results — none were invented to fill the target.`);
  if (st.aiError) lines.push(`AI issue: ${st.aiError}`);
  return lines.join("\n");
}
