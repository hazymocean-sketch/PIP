/**
 * Fact checking for Discover — the parts done by code, not by AI. Pure functions, unit tested.
 * A fact counts only when its quote is really on the page; the Checker (AI) then says whether it is about this project.
 */
import { normalizeUrl, sourceFromUrl, toIsoDate } from "@/lib/normalize";
import type { FactEvidence, SourceLabel } from "@/db/schema";

export const FACT_FIELDS = ["type", "location", "developer", "main_contractor", "fitout_contractor", "operator", "architect", "interior_designer", "consultant", "value", "stage", "construction_pct", "opening"] as const;
export type FactField = (typeof FACT_FIELDS)[number];
/** Fields where two different names can both be right (two architects, two operators). */
const MULTI = new Set<FactField>(["operator", "architect", "interior_designer", "consultant", "fitout_contractor"]);
const COMPANY = new Set<FactField>(["developer", "main_contractor", "fitout_contractor", "operator", "architect", "interior_designer", "consultant"]);

export type Page = { url: string; title: string; date: string | null; text: string };
export type Claim = { f: FactField; v: string; p: number; q: string };

export const flat = (s: string) => ` ${s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, " and ").replace(/[^\p{L}\p{N}%.]+/gu, " ").replace(/\.(?!\d)/g, " ").replace(/\s+/g, " ").trim()} `;
const LEGAL = /\b(l\.?l\.?c|p\.?j\.?s\.?c|ltd|limited|inc|co|company|fz ?e|fz ?co|fz-?llc|dmcc|group|holding|holdings|properties|developments?|developers?|real estate|contracting|construction)\b\.?/gi;
/** The part of a company name that identifies it: "ALEC Engineering & Contracting LLC" → "alec engineering and". */
export const core = (n: string) => {
  const c = flat(n.replace(/\(.*?\)/g, " ").replace(LEGAL, " ")).trim();
  return c.length < 3 || /^(the |al |dubai|abu dhabi|sharjah|ajman|ras al khaimah|fujairah|uae|emirates|international|gulf|national|middle east)?$/.test(c) ? flat(n.replace(/\(.*?\)/g, " ")).trim() || flat(n).trim() : c;
};
/** "China State Construction Engineering Corporation" and "CSCEC ME" are the same company. */
const initials = (n: string) => flat(n.replace(/\(.*?\)/g, " ")).trim().split(" ").filter((w) => !/^(and|of|the|for)$/.test(w)).map((w) => w[0]).join("");
const shortFor = (a: string, b: string) => { const x = flat(a).trim().split(" ")[0]; return x.length >= 3 && (initials(b).startsWith(x) || flat(b).includes(` ${x} `)) && /^[A-Z0-9&]{3,}/.test(a.trim()); };

/** The quote must be on the page word for word (ignoring case and punctuation), and must itself contain the fact. */
export function quoteHolds(c: Claim, page: Page | undefined): boolean {
  if (!page || typeof c.q !== "string" || typeof c.v !== "string" || !c.v.trim()) return false;
  const q = flat(c.q), words = q.trim().split(" ").length;
  if (words < 3 || words > 60) return false;
  if (!page.text.split(" … ").concat(page.title).some((part) => flat(part).includes(q))) return false;
  if (COMPANY.has(c.f)) return q.includes(` ${core(c.v)} `) || q.includes(flat(c.v));
  if (c.f === "construction_pct") return new RegExp(`\\b${String(Math.floor(parseFloat(c.v)))}(\\.\\d+)?\\b`).test(q);
  if (c.f === "opening") { const y = c.v.match(/\b20\d\d\b/)?.[0]; return !!y && q.includes(y); }
  if (c.f === "value") { const n = c.v.match(/\d[\d,.]*/)?.[0]?.replace(/[,.]+$/, ""); return !!n && c.q.replace(/,/g, "").includes(n.replace(/,/g, "")); }
  return true;
}

/* ── Dates ── */
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MON = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
const day = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
export type Period = { start: string; end: string; precision: "day" | "month" | "quarter" | "half" | "year" };
/** "Q2 2028", "15 December 2026", "second half of 2027", "2030" → the period it covers. Null when no year is given. */
export function parsePeriod(text: string | null | undefined): Period | null {
  if (!text) return null;
  const t = text.toLowerCase();
  let m = t.match(/\b(20\d\d)-(\d\d)-(\d\d)\b/); if (m) return { start: m[0], end: m[0], precision: "day" };
  m = t.match(/\b(20\d\d)-(\d\d)\b/); if (m) return { start: day(+m[1], +m[2] - 1, 1), end: day(+m[1], +m[2], 0), precision: "month" };
  m = t.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${MON},? (20\\d\\d)\\b`)); if (m) { const d = day(+m[3], MONTHS.indexOf(m[2]), +m[1]); return { start: d, end: d, precision: "day" }; }
  m = t.match(new RegExp(`\\b${MON} (\\d{1,2})(?:st|nd|rd|th)?,? (20\\d\\d)\\b`)); if (m) { const d = day(+m[3], MONTHS.indexOf(m[1]), +m[2]); return { start: d, end: d, precision: "day" }; }
  m = t.match(new RegExp(`\\b${MON},? (?:of )?(20\\d\\d)\\b`)); if (m) { const k = MONTHS.indexOf(m[1]); return { start: day(+m[2], k, 1), end: day(+m[2], k + 1, 0), precision: "month" }; }
  const y = +(t.match(/\b(20\d\d)\b/)?.[1] ?? 0); if (!y) return null;
  const q = t.match(/\bq([1-4])\b/)?.[1] ?? { first: "1", second: "2", third: "3", fourth: "4", final: "4" }[t.match(/\b(first|second|third|fourth|final) quarter\b/)?.[1] ?? ""];
  if (q) return { start: day(y, (+q - 1) * 3, 1), end: day(y, +q * 3, 0), precision: "quarter" };
  const h = t.match(/\bh([12])\b/)?.[1] ?? { first: "1", second: "2" }[t.match(/\b(first|second) half\b/)?.[1] ?? ""];
  if (h) return { start: day(y, (+h - 1) * 6, 1), end: day(y, +h * 6, 0), precision: "half" };
  if (/\bearly\b/.test(t)) return { start: day(y, 0, 1), end: day(y, 4, 0), precision: "quarter" };
  if (/\bmid\b/.test(t)) return { start: day(y, 4, 1), end: day(y, 8, 0), precision: "quarter" };
  if (/\blate\b/.test(t)) return { start: day(y, 8, 1), end: day(y, 12, 0), precision: "quarter" };
  return { start: day(y, 0, 1), end: day(y, 12, 0), precision: "year" };
}
const overlap = (a: Period, b: Period) => a.start <= b.end && b.start <= a.end;

/** When a page was published: the search result's date, else a date in its address, else one at the very top of the text. */
export function pageDate(r: { publishedAt?: string | null; url: string; text?: string | null; snippet?: string | null }, today = new Date()): string | null {
  const max = today.toISOString().slice(0, 10), ok = (d: string | null | undefined) => (d && d > "2015" && d <= max ? d : null);
  const direct = ok(toIsoDate(r.publishedAt)); if (direct) return direct;
  const u = r.url.match(/\/(20\d\d)[/-](\d{1,2})[/-](\d{1,2})(?:\/|-|$)/); if (u) { const d = ok(toIsoDate(`${u[1]}-${u[2].padStart(2, "0")}-${u[3].padStart(2, "0")}`)); if (d) return d; }
  const p = parsePeriod((r.text ?? "").slice(0, 400).match(new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)? ${MON},? 20\\d\\d|\\b${MON} \\d{1,2}(?:st|nd|rd|th)?,? 20\\d\\d|\\b20\\d\\d-\\d\\d-\\d\\d`, "i"))?.[0]);
  return p?.precision === "day" ? ok(p.start) : null;
}
export const STALE_DAYS = 183;
export const isStale = (date: string | null | undefined, today = new Date()) => !!date && (today.getTime() - Date.parse(date)) / 864e5 > STALE_DAYS;

/* ── Sources ── */
const SOCIAL = /(^|\.)(facebook|fb|instagram|linkedin|x|twitter|youtube|tiktok|threads|t)\.(com|me|net|be)$|(^|\.)youtu\.be$/;
const GOV = /(\.gov\.ae|^mediaoffice\.ae|^mediaoffice\.abudhabi|^wam\.ae|^rakmediaoffice\.ae|^sgmb\.ae)$/;
const host = (url: string) => sourceFromUrl(url) ?? "";
export const isSocial = (url: string) => SOCIAL.test(host(url));
/** Search-engine pages are never a project's source. */
export const isSearchEngine = (url: string) => /(^|\.)(tavily|google|bing|duckduckgo)\.com$/.test(host(url));
const squash = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
/** The site's or account's own name: "facebook.com/CSCECNews/posts/…" → "cscecnews", "www.dubaiholding.com" → "dubaiholding". */
export function publisher(url: string): string {
  const h = host(url);
  if (!isSocial(url)) return h.replace(/\.(com|ae|net|org|co|abudhabi|io|me)(\.[a-z]{2})?$/, "").split(".").pop() ?? h;
  try {
    const seg = new URL(url).pathname.split("/").filter(Boolean);
    if (/linkedin/.test(h)) return seg[0] === "posts" ? (seg[1] ?? "").split("_")[0] : seg[1] ?? "";
    if (/^(groups|p|reel|reels|watch|posts|share|photo|photos|permalink\.php|story\.php)$/.test(seg[0] ?? "")) return "";
    return seg[0] ?? "";
  } catch { return ""; }
}
/** Official = a government channel, or the site/account of the project's own developer, contractor or operator. */
export function isOfficial(url: string, companies: string[]): boolean {
  if (GOV.test(host(url))) return true;
  const who = squash(publisher(url)); if (who.length < 4) return false;
  return companies.some((c) => {
    const full = squash(c.replace(/\(.*?\)/g, "").replace(/\b(l\.?l\.?c|p\.?j\.?s\.?c|ltd|limited)\b\.?/gi, "")), short = squash(core(c));
    return [full, short].some((n) => n.length >= 4 && (who === n || (n.length >= 5 && who.startsWith(n) && who.length - n.length <= 14)));
  });
}
const grams = (t: string) => { const w = flat(t).trim().split(" "); const s = new Set<string>(); for (let i = 0; i + 5 <= w.length; i++) s.add(w.slice(i, i + 5).join(" ")); return s; };
/** Two pages carrying the same press release. */
export function isCopy(a: string, b: string): boolean {
  const x = grams(a), y = grams(b), small = Math.min(x.size, y.size); if (small < 12) return false;
  let n = 0; for (const g of x) if (y.has(g)) n++;
  return n / small >= 0.35;
}
/** Verified = one official source or two independent ones. Social posts alone are never more than an unverified lead. */
export function labelFor(pages: Page[], companies: string[]): SourceLabel {
  if (pages.some((p) => isOfficial(p.url, companies))) return "verified";
  const solid = pages.filter((p) => !isSocial(p.url)), groups: Page[] = [];
  for (const p of solid) if (!groups.some((g) => host(g.url) === host(p.url) || isCopy(g.text, p.text))) groups.push(p);
  return groups.length >= 2 ? "verified" : groups.length ? "partly_verified" : "unverified";
}

/* ── Choosing between sources ── */
export function sameValue(f: FactField, a: string, b: string): boolean {
  if (COMPANY.has(f)) { const x = core(a), y = core(b); return x === y || shortFor(a, b) || shortFor(b, a) || ` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `); }
  if (f === "opening") { const x = parsePeriod(a), y = parsePeriod(b); return !!x && !!y && overlap(x, y); }
  if (f === "construction_pct") return Math.abs(parseFloat(a) - parseFloat(b)) <= 3;
  if (f === "value") { const n = (s: string) => parseFloat((s.match(/\d[\d,.]*/)?.[0] ?? "").replace(/,/g, "")); return n(a) === n(b); }
  if (f === "type" || f === "location") return true;
  return flat(a) === flat(b);
}
/** Stage and % built change with time, so an official page only wins when it is about as recent as the newest one. */
const MOVING = new Set<FactField>(["stage", "construction_pct"]);
const near = (a: string | null, b: string | null, days: number) => !a || !b || Math.abs(Date.parse(a) - Date.parse(b)) / 864e5 <= days;

/** Official first, then newest. Anything that disagrees is kept as a conflict so it can be shown. */
export function resolve(claims: Claim[], pages: Page[], companies: string[]): Partial<Record<FactField, FactEvidence[]>> {
  const out: Partial<Record<FactField, FactEvidence[]>> = {};
  for (const f of FACT_FIELDS) {
    const all = claims.filter((c) => c.f === f).map((c) => ({ value: c.v.trim(), quote: c.q.trim().slice(0, 300), url: pages[c.p].url, source: host(pages[c.p].url), date: pages[c.p].date, official: isOfficial(pages[c.p].url, companies) }));
    if (!all.length) continue;
    const newest = all.reduce<string | null>((d, e) => (e.date && (!d || e.date > d) ? e.date : d), null);
    const rank = (e: (typeof all)[number]) => (e.official && (!MOVING.has(f) || (e.date && near(e.date, newest, 60))) ? 1 : 0);
    const width = (e: { value: string }) => { const p = f === "opening" ? parsePeriod(e.value) : null; return p ? Date.parse(p.end) - Date.parse(p.start) : 0; };
    all.sort((a, b) => rank(b) - rank(a) || (b.date ?? "").localeCompare(a.date ?? "") || width(a) - width(b));
    const groups: (typeof all)[] = [];
    for (const e of all) { const g = groups.find((x) => sameValue(f, x[0].value, e.value)); if (g) g.push(e); else groups.push([e]); }
    // Within one agreed answer show the most exact wording of a date ("Q2 2028" rather than "2028")
    if (f === "opening") groups.forEach((g) => g.sort((a, b) => width(a) - width(b)));
    if (MULTI.has(f)) { out[f] = groups.slice(0, 3).map((g) => g[0]); continue; }
    const others = groups.slice(1).map((g) => g[0]).filter((e) => !MOVING.has(f) || near(e.date, groups[0][0].date, 60));
    out[f] = [{ ...groups[0][0], ...(others.length ? { conflicts: others.slice(0, 3).map(({ value, url, source, date, quote }) => ({ value, url, source, date, quote })) } : {}) }];
  }
  return out;
}

/**
 * An opening date that has passed means the project is finished — unless a newer source gives a later date (a delay),
 * or shows a refurbishment after it opened. Returns the facts to use, or null when the project must be turned down.
 */
export function settleOpening(facts: Partial<Record<FactField, FactEvidence[]>>, today = new Date()): Partial<Record<FactField, FactEvidence[]>> | null {
  const o = facts.opening?.[0]; if (!o) return facts;
  const now = today.toISOString().slice(0, 10), end = (v: string) => parsePeriod(v)?.end ?? null, e = end(o.value);
  if (!e || e >= now) return facts;
  const later = o.conflicts?.find((c) => (end(c.value) ?? "") >= now && c.date && (!o.date || c.date > o.date));
  if (later) return { ...facts, opening: [{ ...later, official: false, conflicts: [{ value: o.value, url: o.url, source: o.source, date: o.date, quote: o.quote }] }] };
  const s = facts.stage?.[0];
  if (s?.value === "refurbishment" && s.date && s.date > e) { const { opening: _old, ...rest } = facts; return rest; }
  return null;
}

export const EMIRATES = /\b(u\.?a\.?e|united arab emirates|dubai|abu dhabi|sharjah|ajman|ras al[ -]khaimah|rak|fujairah|umm al[ -]quwain|al ain)\b/i;
export const pageKey = (u: string) => normalizeUrl(u) ?? u;
