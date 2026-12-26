import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import * as S from "@/db/schema";
import type { DiscoveryBrief } from "@/db/schema";
import { normalizeName, normalizeUrl, sourceFromUrl, toIsoDate } from "@/lib/normalize";
import { getAIProvider } from "./ai/providers";
import { emitEvent } from "./core";

/**
 * AI pick for discovery runs: every search result is read by the AI, only real UAE projects survive,
 * projects already in Discover or Projects are skipped, and the most promising are then looked up by name and judged
 * on their own pages. Only finds that pass every check in `rejectReason` are kept: up to N, short-lead ones first,
 * and none at all when nothing is good enough.
 */

/** A find must score at least this (0–100) after it has been looked up. */
export const MIN_SCORE = 60;
/** How many extra candidates are looked up beyond the number we keep. */
const SPARE = 3;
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
  project_type?: string | null; interior_scope?: boolean;
};

const STAGES = ["announced", "planning", "approved", "tendering", "under_construction", "fit_out", "completed", "refurbishment", "unknown"];

export function parseItems(text: string): AiItem[] {
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) return [];
  try { const a = JSON.parse(m[0]); return Array.isArray(a) ? a : []; } catch { return []; }
}

const real = (v: unknown): v is string => typeof v === "string" && v.trim().length > 1 && !/^(unknown|n\/a|none|null|not (stated|mentioned|found))$/i.test(v.trim());

const GAPS = /\b(no|not|without|lacks?|missing|unclear|unknown|unspecified|limited)\b[^.]{0,60}\b(information|details?|mention(ed)?|available|specified|stated|disclosed|provided|scope|handover|project type|interiors?|furniture)\b/i;
/** Why a find is not worth showing, or null when it passes. */
export function rejectReason(c: Pick<AiItem, "project_type" | "interior_scope" | "stage" | "opening" | "why" | "entry_points" | "score">): string | null {
  if (!real(c.project_type)) return "type of project unknown";
  if (c.interior_scope !== true) return "nothing to furnish or finish";
  if (c.stage === "completed") return "already completed";
  if (!real(c.opening) && (!c.stage || c.stage === "unknown")) return "no stage or handover date found";
  if (!(c.entry_points ?? []).some((e) => e && real(e.venture) && real(e.how))) return "no venture has something to sell";
  if (!real(c.why) || GAPS.test(c.why)) return "no real reason to pursue";
  if ((typeof c.score === "number" ? c.score : 0) < MIN_SCORE) return "weak lead";
  return null;
}

const FIT_RULES = `"project_type": what is being built (e.g. "5-star hotel", "office tower", "restaurant") or null, ` +
  `"interior_scope": true only if it has indoor spaces people will use that still need furniture, FF&E, interior design, branding or special finishes (false for roads, bridges, utilities, parking, land sales, masterplans without a named building, industrial works, and buildings already finished or furnished), ` +
  `"why": 1–2 sentences giving the concrete reason this is a lead for us now (building type, size, stage, timing, who to approach); null if there is no concrete reason — never write about information that is missing, ` +
  `"entry_points": [{"venture": one of our venture names, "how": what exactly it could supply here, one short line}] only for ventures that genuinely fit, else [], ` +
  `"score": 0–100 (80+ = right building, right timing, known companies; 60–79 = clearly needs our services and timing is known; below 60 = vague, too early, too late or little for us to sell)`;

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
  const stats = { results: items.length, alreadySeenUrls: items.length - fresh.length, notProjects: 0, outsideUae: 0, alreadyKnown: 0, kept: 0, shortLead: 0, lookedUp: 0, detailed: 0, rejected: {} as Record<string, number>, aiError: null as string | null };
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
        `"in_uae": boolean, "project_name": short name, "location": emirate/area or null, "summary": 1–2 sentences on what it is, ` +
        `"value": contract/project value as stated or null, "stage": one of ${STAGES.join("|")}, "construction_pct": number if a completion % is stated else null, ` +
        `"opening": opening/handover/completion date as written or null, "opening_iso": that date as YYYY-MM (or YYYY-MM-DD) if it can be read exactly, else null, ` +
        `"developer": string|null, "main_contractor": string|null, "others": [{"name","role"}] (consultant, architect, interior designer, operator, fit-out contractor…), ` +
        `${FIT_RULES}}.`,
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

  const score = (x: { score?: number }) => (typeof x.score === "number" ? x.score : 0);
  const reject = (why: string) => { stats.rejected[why] = (stats.rejected[why] ?? 0) + 1; };
  // First cut on the article alone: drop what clearly has nothing for us, then look up the most promising by name
  const hopeful = candidates.filter((c) => { const no = c.interior_scope === false ? "nothing to furnish or finish" : c.stage === "completed" ? "already completed" : null; if (no) reject(no); return !no; })
    .sort((a, b) => Number(b.sl.yes) - Number(a.sl.yes) || score(b) - score(a));
  const firstShort = hopeful.filter((c) => c.sl.yes).slice(0, SHORT_LEAD_MAX + 1);
  const shortlist = [...firstShort, ...hopeful.filter((c) => !firstShort.includes(c)).sort((a, b) => score(b) - score(a))].slice(0, keep + SPARE);
  const { findFacts } = await import("./facts");
  await Promise.all(shortlist.map(async (c) => {
    const r = await findFacts({ name: c.project_name!, where: c.location ?? session.location, context: `${c.src.title}\n${(c.src.snippet ?? "").slice(0, 1500)}`,
      judge: `"opening_iso": the handover/opening date as YYYY-MM if exact else null, "construction_pct": number if stated else null, ${FIT_RULES}`,
      about: `You also judge whether this is a real lead for our ventures. Be strict: most projects are not.\nToday is ${today.toISOString().slice(0, 10)}.\nOur ventures and what they sell:\n${ventureText}` }).catch(() => null);
    if (!r?.facts || !r.verdict) return; // could not be looked up: judged on its article alone, by the same checks
    stats.lookedUp++;
    const f = r.facts, v = r.verdict as AiItem; let n = 0;
    if (!real(c.developer) && f.developer) { c.developer = f.developer; n++; }
    if (!real(c.main_contractor) && f.main_contractor) { c.main_contractor = f.main_contractor; n++; }
    if (!real(c.opening) && f.expected_completion) { c.opening = f.expected_completion; if (typeof v.opening_iso === "string") c.opening_iso = v.opening_iso; n++; }
    if (f.development_stage && STAGES.includes(f.development_stage) && f.development_stage !== "unknown") c.stage = f.development_stage;
    if (typeof c.construction_pct !== "number" && typeof v.construction_pct === "number") c.construction_pct = v.construction_pct;
    const have = new Set((c.others ?? []).map((o) => normalizeName(o?.name ?? "")));
    c.others = [...(c.others ?? []), ...(f.others ?? []).filter((o) => !have.has(normalizeName(o.name)))];
    c.project_type = v.project_type ?? c.project_type; c.interior_scope = v.interior_scope; c.why = v.why; c.entry_points = Array.isArray(v.entry_points) ? v.entry_points : []; c.score = v.score;
    c.sl = isShortLead(c.construction_pct ?? null, c.opening_iso ?? null, today);
    const urls = new Set([c.src.url, ...c.extra.map((x) => x.url)]);
    c.extra.push(...r.results.filter((x) => !urls.has(x.url)).slice(0, 4).map((x) => ({ url: x.url, title: x.title })));
    if (n) stats.detailed++;
  }));

  // Only what passes every check: up to 3 short-lead first, then the best of the rest. Never padded to reach the number.
  const good = shortlist.filter((c) => { const no = rejectReason(c); if (no) reject(no); return !no; }).sort((a, b) => score(b) - score(a));
  const short = good.filter((c) => c.sl.yes).slice(0, SHORT_LEAD_MAX);
  const chosen = [...short, ...good.filter((c) => !short.includes(c))].slice(0, keep);

  const ventureByName = new Map(ventures.flatMap((v) => [[normalizeName(v.name), v.id], [normalizeName(v.name.replace(/\s*\(.*\)\s*$/, "")), v.id]] as [string, string][]));
  for (const c of chosen) {
    const brief: DiscoveryBrief = {
      projectName: c.project_name!, projectType: real(c.project_type) ? c.project_type : null, headline: c.src.title, summary: c.summary ?? null, why: c.why ?? null, value: real(c.value) ? c.value : null,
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
    stats.kept++; if (c.sl.yes) stats.shortLead++;
  }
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
    `Kept ${st.kept} of ${st.results} search result(s) — ${st.shortLead} short lead time (target 2–3), at most ${keep} per run.`,
    `Skipped: ${st.alreadySeenUrls} already seen, ${st.notProjects} not a specific project, ${st.outsideUae} outside the UAE, ${st.alreadyKnown} already in Discover/Projects.`,
  ];
  if (st.lookedUp) lines.push(`Looked up ${st.lookedUp} promising project(s) by name; details added to ${st.detailed}.`);
  const no = Object.entries(st.rejected);
  if (no.length) lines.push(`Turned down: ${no.map(([k, n]) => `${n} ${k}`).join(", ")}.`);
  if (!st.kept && !st.aiError) lines.push("Nothing in this run was good enough to show you.");
  if (st.shortLead < 2 && st.kept) lines.push(`Only ${st.shortLead} short-lead project(s) found in this run's results — none were invented to fill the target.`);
  if (st.aiError) lines.push(`AI issue: ${st.aiError}`);
  return lines.join("\n");
}
