import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import * as S from "@/db/schema";
import type { DiscoveryBrief } from "@/db/schema";
import * as C from "@/lib/constants";
import { normalizeName, normalizeUrl, sourceFromUrl } from "@/lib/normalize";
import { getAIProvider, getSearchProvider, type AIProvider, type SearchOpts } from "./ai/providers";
import { AiDown, ask, askAll, briefFacts, checkFacts, confirmed, DATA, isShortLead, judge, knownAs, lookUp, mainPage, MAX_AI_FAILS, one, OutOfTime, PARALLEL, readFacts, real, type Find, type Progress, type RunState, type StagedItem } from "./curate";
import { emitEvent } from "./core";
import { passages } from "./facts";
import { core, flat, isSearchEngine, pageDate, pageKey, parsePeriod, sameValue, type FactField } from "./verify";

/**
 * Research: every project of one name (a developer, contractor, designer, operator, project or area).
 * The same Reader, Checker and Judge as Discover, with three differences: the whole web with no date limit,
 * every project is listed (what does not fit says why), and nothing goes to the Discover review list.
 *   search → read (which projects are theirs?) → pick → check → judge → done
 */

/** How many projects are fully checked at a time. The others are listed by name, to check when asked. */
export const CHECK_AT_ONCE = 12;
const UNCHECKED = "Could not be checked this time";
const MAX_PAGES = 45, READ_BATCH = 4, PAGE_CHARS = 4500;

export type LookupWho = "developer" | "contractor" | "designer" | "operator" | "project" | "area";
export type LookupAsk = { name: string; who: LookupWho; emirate: string | null; sector: string | null; handover: string | null };
export type LookupResult = {
  key: string; name: string; url: string | null; where: string | null; sector: string | null;
  /** Set when it does not fit, in plain words. */ out?: string;
  brief?: DiscoveryBrief | null; location?: string | null; shortLead?: boolean; score?: number | null; ventureIds?: string[];
  /** Is it really theirs? "confirmed" = a page says so in the right role; "mentioned" = they are named, but not in that role. */
  link?: "confirmed" | "mentioned";
  projectId?: string; discoveryId?: string; /** Which check found it: 1 = the first search. */ round: number;
};
type LFind = Find & { sector: string | null; go?: boolean };
export type LookupState = Omit<RunState, "finds" | "results"> & { ask: LookupAsk; finds: LFind[]; results: LookupResult[]; round: number; checkedAt?: string; resume?: RunState["stage"]; pages?: number };

const WHO_WORDS: Record<LookupWho, string> = {
  developer: "the developer, owner or client", contractor: "the main contractor or fit-out contractor", designer: "the interior designer, architect or consultant",
  operator: "the hotel operator or brand", project: "", area: "",
};
const WHO_FIELDS: Partial<Record<LookupWho, FactField[]>> = {
  developer: ["developer"], contractor: ["main_contractor", "fitout_contractor"], designer: ["interior_designer", "architect", "consultant"], operator: ["operator"],
};
const SECTOR_WORD: Record<string, string> = {
  "hotels-resorts": "hotel resort", residential: "residential residences villas", "office-commercial": "office tower", "fnb-retail-leisure": "mall retail restaurant",
  "education-institutional": "school university", healthcare: "hospital clinic", "government-cultural": "museum mosque government building",
};

/** The searches for one name. Every one contains the name, so nothing general gets in. */
export function lookupQueries(a: LookupAsk, today = new Date()): { q: string; opts: SearchOpts }[] {
  const n = `"${a.name}"`, loc = a.emirate ?? "UAE", y = today.getUTCFullYear(), sec = a.sector ? SECTOR_WORD[a.sector] ?? "" : "";
  const web = (...qs: string[]) => qs.map((q) => ({ q: `${n} ${q}`.replace(/\s+/g, " ").trim(), opts: { topic: "general", maxResults: 8, full: true } as SearchOpts }));
  const news = { q: `${n} ${sec} project ${loc}`.replace(/\s+/g, " "), opts: { topic: "news", days: 365, maxResults: 10, full: true } as SearchOpts };
  switch (a.who) {
    case "contractor": return [...web(`${sec} contract awarded ${loc}`, `main contractor projects under construction ${loc}`, `fit-out contract ${loc}`, `projects portfolio ongoing ${loc}`, `handover ${y + 1} ${loc}`), news];
    case "designer": return [...web(`${sec} project ${loc}`, `appointed interior design architect ${loc}`, `projects portfolio ${loc}`, `hotel residences design ${loc}`), news];
    case "operator": return [...web(`new hotel opening ${loc} ${y + 1}`, `hotel pipeline signed ${loc}`, `resort under construction ${loc}`, `branded residences ${loc}`, `refurbishment ${loc}`), news];
    case "project": return [...web(`${loc} developer main contractor`, `${loc} construction progress handover`), news];
    case "area": return [...web(`new projects under construction ${sec}`, `hotel resort ${loc}`, `residences tower developer launch`, `main contractor awarded`, `projects handover ${y + 1}`, `masterplan developers list`), news];
    default: return [...web(`${sec} projects ${loc}`, `new project launch ${loc} ${y}`, `under construction handover ${y + 1} ${loc}`, `main contractor awarded ${loc}`, `projects portfolio upcoming ${loc}`, `hotel branded residences ${loc}`), news];
  }
}

/* ───────────── Same project, different spelling ───────────── */
const PLACE = /\b(dubai|abu|dhabi|sharjah|ajman|uae|project|development)\b/g;
/** "Skyrise by Binghatti", "Binghatti Skyrise" and "Skyrise, Dubai" are one project; "Phase 1" and "Phase 2" are not. */
export function projectKey(name: string, asked?: string) {
  const words = (s: string) => normalizeName(s).replace(PLACE, " ").split(" ").filter(Boolean);
  const all = words(name), own = new Set(asked ? words(core(asked)) : []), rest = all.filter((x) => !own.has(x));
  return [...new Set(rest.length && !rest.every((x) => /^\d+$/.test(x)) ? rest : all.length ? all : [normalizeName(name)])].sort().join(" ");
}

/* ───────────── Start, search again, check more ───────────── */
const cast = (st: LookupState) => st as unknown as RunState;
const update = (id: string, st: LookupState, x: Partial<typeof S.researchSessions.$inferInsert> = {}) =>
  db.update(S.researchSessions).set({ candidates: cast(st), updatedAt: new Date(), ...x }).where(eq(S.researchSessions.id, id));

export async function startLookup(a: LookupAsk) {
  if (!getSearchProvider() || !getAIProvider()) return null;
  const st: LookupState = { ask: a, keep: CHECK_AT_ONCE, items: [], finds: [], results: [], near: [], errors: [], stage: "search", queries: lookupQueries(a).map((x) => x.q), round: 1 };
  const [s] = await db.insert(S.researchSessions).values({ kind: "lookup", title: a.name, query: st.queries!.join("\n"), location: a.emirate, provider: getSearchProvider()!.id, status: "running", candidates: cast(st) }).returning({ id: S.researchSessions.id });
  return s.id;
}

/** Only a finished search can be changed, so a second press (or the background check) can never undo work in progress. */
async function reopen(id: string, change: (st: LookupState, failed: boolean) => LookupState | null) {
  const [s] = await db.select().from(S.researchSessions).where(and(eq(S.researchSessions.id, id), eq(S.researchSessions.kind, "lookup")));
  const st = s?.candidates as unknown as LookupState | null;
  if (!st) return false;
  const waiting = s.status === "running" && !!st.next; // paused because the AI did not answer
  if (st.stage !== "done" && !waiting) return false;
  const next = change(st, s.status === "failed" || waiting); if (!next) return false;
  const r = await db.update(S.researchSessions).set({ status: "running", report: null, updatedAt: new Date(), candidates: cast({ ...next, lock: null, next: null, aiFails: 0, aiError: null, errors: [] }) })
    .where(and(eq(S.researchSessions.id, id), sql`(candidates->>'stage' = 'done' or candidates->>'next' is not null) and coalesce(candidates->>'lock', '') < ${new Date().toISOString()}`)).returning({ id: S.researchSessions.id });
  return r.length > 0;
}
/** Search the same name again and add only what is new. Projects already listed are not checked (or paid for) twice. */
export const checkForNew = (id: string) => reopen(id, (st, failed) => failed ? null : { ...st, stage: "search", queries: lookupQueries(st.ask).map((x) => x.q), items: [], read: [], finds: st.finds.filter((f) => !f.go && !f.checked).map((f) => ({ ...f, items: [] })), results: st.results.filter((r) => r.out !== UNCHECKED), round: st.round + 1 });
/** Check the next projects that were found but only listed by name. */
export const checkMore = (id: string) => reopen(id, (st, failed) => failed || !st.finds.length ? null : { ...st, stage: "pick" });
/** Carry on after the search or the AI failed. */
export const retryLookup = (id: string) => reopen(id, (st, failed) => !failed ? null : st.items.length ? { ...st, stage: st.stage === "done" ? st.resume ?? "read" : st.stage, finds: st.finds.map((f) => ({ ...f, held: false })) } : { ...st, stage: "search", queries: lookupQueries(st.ask).map((x) => x.q) });

/* ───────────── Reader: which projects are theirs? ───────────── */
async function readPages(ai: AIProvider, st: LookupState, today: string) {
  const a = st.ask, done = new Set(st.read ?? []), todo = st.items.map((_, i) => i).filter((i) => !done.has(i));
  const task = a.who === "project" ? `The project being looked up is "${a.name}". List it, and its separate phases or towers if the page names them. "theirs" = true only for that project.`
    : a.who === "area" ? `The area or masterplan being looked up is "${a.name}". List the separate building projects inside it, by any developer. "theirs" = true only if the page says the project is in ${a.name}.`
      : `The company being looked up is "${a.name}". List the building projects where the page says this company is ${WHO_WORDS[a.who]}. "theirs" = true only if the page connects this company to that project in that role.`;
  const batches = Array.from({ length: Math.ceil(todo.length / READ_BATCH) }, (_, k) => todo.slice(k * READ_BATCH, (k + 1) * READ_BATCH));
  let down: Error | null = null;
  const run = async (ids: number[]) => {
    try {
      const missed = await askAll<{ i: number; projects?: { name?: string; location?: string | null; in_uae?: boolean | null; sector?: string | null; theirs?: boolean; interiors?: boolean; finished?: boolean; near_completion?: boolean }[] }>(ids, (b) => ask(ai,
        `You read web pages and list the specific building projects of one company or place. Use ONLY what each page states. Today is ${today}. ${DATA}`,
        `${task}\n\nPages:\n${b.map((i) => { const r = st.items[i]; return `[${i}] ${r.title}\nURL: ${r.url}\nDate: ${r.publishedAt ?? "unknown"}\n${r.snippet ?? ""}`; }).join("\n\n")}\n\n` +
        `Return a JSON array with one object for EVERY page: {"i": page number, "projects": [up to 20 of {"name": the project's own name, "location": place as stated or null, "in_uae": true|false|null when not stated, ` +
        `"sector": one of ${Object.keys(SECTOR_WORD).join("|")} or null, "theirs": true|false, "interiors": false only if it clearly has no indoor space to furnish or finish (road, land plots, infrastructure), ` +
        `"finished": true only if stated as already open, completed or handed over, "near_completion": true if stated as topped out, over half built or in fit-out}]}. ` +
        `Use "projects": [] when the page names none. Do not list whole companies, cities or communities as projects unless they are one development.`, 6000),
        (x) => {
          (st.read ??= []).push(x.i);
          for (const p of (Array.isArray(x.projects) ? x.projects : []).filter((p) => p && real(p.name) && p.theirs === true).slice(0, 20)) take(st, x.i, p as any);
        });
      for (const i of missed) { (st.read ??= []).push(i); st.unread = (st.unread ?? 0) + 1; }
    } catch (e) { if (e instanceof AiDown || e instanceof OutOfTime) down = e; else throw e; }
  };
  for (let k = 0; k < batches.length && !down; k += PARALLEL) await Promise.all(batches.slice(k, k + PARALLEL).map(run));
  if (down) throw down;
}

function take(st: LookupState, i: number, p: { name: string; location?: string | null; in_uae?: boolean | null; sector?: string | null; interiors?: boolean; finished?: boolean; near_completion?: boolean }) {
  const a = st.ask, name = p.name.trim().slice(0, 160), asked = a.who === "project" || a.who === "area" ? undefined : a.name, key = projectKey(name, asked);
  if (a.who !== "project" && projectKey(name) === projectKey(a.name)) return; // the company or the area itself
  if (st.results.some((r) => r.key === key)) return;
  if (p.in_uae === false) { st.outsideUae = (st.outsideUae ?? 0) + 1; return; }
  const sector = p.sector && SECTOR_WORD[p.sector] ? p.sector : null, where = real(p.location) ? p.location : null;
  const f = st.finds.find((x) => projectKey(x.name, asked) === key), hint = (p.near_completion ? 3 : 0) + (p.in_uae ? 1 : 0) + (st.items[i].publishedAt ? 1 : 0);
  if (f) { if (!f.items.includes(i)) f.items.push(i); f.hint = Math.max(f.hint, hint) + 1; f.where ??= where; f.sector ??= sector; if (p.finished) f.out = "Already open or handed over"; return; }
  const no = p.interiors === false ? "Nothing to furnish or finish" : p.finished ? "Already open or handed over" : a.sector && sector && sector !== a.sector ? "Not in the sector you chose" : outsideEmirate(where, a.emirate) ? `Not in ${a.emirate}` : undefined;
  st.finds.push({ name, where, items: [i], hint, sector, ...(no ? { out: no } : {}) });
}

const EMIRATE: [string, RegExp][] = [["Dubai", /\bdubai\b/i], ["Abu Dhabi", /\babu dhabi\b|\bal ain\b/i], ["Sharjah", /\bsharjah\b/i], ["Ajman", /\bajman\b/i], ["Umm Al Quwain", /\bumm al[ -]qu?wain\b/i], ["Ras Al Khaimah", /\bras al[ -]khaimah\b|\brak\b/i], ["Fujairah", /\bfujairah\b/i]];
/** Another emirate is named and the chosen one is not. A place without its emirate ("Palm Jumeirah") is kept. */
export const outsideEmirate = (where: string | null | undefined, emirate: string | null) => { if (!where || !emirate) return false; const hit = EMIRATE.filter(([, r]) => r.test(where)).map(([n]) => n); return hit.length > 0 && !hit.includes(emirate); };
/** Does a handover date fall in the chosen year? A project without a date is kept and shown as not confirmed. */
export function outsideHandover(opening: string | null | undefined, handover: string | null) {
  const p = handover ? parsePeriod(opening) : null; if (!p) return false;
  const from = +p.start.slice(0, 4), to = +p.end.slice(0, 4), y = +handover!;
  return y >= 2030 ? to < 2030 : y < from || y > to;
}

/** Is this project really theirs, going by the confirmed facts and the pages about it? */
export function linkFor(a: LookupAsk, f: Find, today = new Date()): "confirmed" | "mentioned" | null {
  const c = confirmed(f, today), fields = WHO_FIELDS[a.who], name = a.name;
  if (a.who === "project") return "confirmed";
  const all = fields?.flatMap((k) => (c.all[k] ?? []).flatMap((e) => [e.value, ...(e.conflicts ?? []).map((x) => x.value)])) ?? [];
  if (fields?.some((k) => all.some((v) => sameValue(k, v, name)))) return "confirmed";
  const said = c.about.some((p) => { const t = flat(`${p.title} ${p.text}`); return t.includes(` ${core(name)} `) || t.includes(flat(name)); });
  return said ? (a.who === "area" ? "confirmed" : "mentioned") : null;
}

/** Why a checked project does not fit, or null. Missing facts are no reason: they show as "Not confirmed". */
export function lookupReject(a: LookupAsk, f: Find, today = new Date()): string | null {
  const c = confirmed(f, today);
  if (!c.about.length) return "Could not be proved to be a real, specific project";
  if (f.inUae === false) return "Outside the UAE";
  if (!linkFor(a, f, today)) return `No page confirms a link to ${a.name}`;
  if (!c.facts) return "Opening date has already passed";
  if (one(c.facts, "stage")?.value === "completed") return "Already completed";
  const loc = one(c.all, "location");
  if (outsideEmirate(loc && `${loc.value} ${loc.quote}`, a.emirate)) return `Not in ${a.emirate}`;
  if (outsideHandover(one(c.facts, "opening")?.value, a.handover)) return a.handover === "2030" ? "Handover is before 2030" : `Handover is not in ${a.handover}`;
  return null;
}

/* ───────────── Running it ───────────── */
/** Carries a search forward until it is finished or the time is up. Safe to call again: finished steps are never repeated. */
export async function advanceLookup(id: string, until = Date.now() + 200_000, today = new Date()): Promise<Progress> {
  const nowIso = new Date().toISOString();
  const locked = await db.execute(sql`update research_sessions set candidates = candidates || jsonb_build_object('lock', ${new Date(Date.now() + 300_000).toISOString()}::text)
    where id = ${id} and kind = 'lookup' and status = 'running' and candidates->>'stage' <> 'done' and coalesce(candidates->>'lock', '') < ${nowIso} and coalesce(candidates->>'next', '') <= ${nowIso} returning id`);
  const [session] = await db.select().from(S.researchSessions).where(eq(S.researchSessions.id, id));
  const st = session?.candidates as unknown as LookupState | null;
  const at = (x: Partial<Progress> = {}): Progress => ({ done: st?.stage === "done", stage: st?.stage ?? "done", saved: st?.results.filter((r) => !r.out).length ?? 0, shortLead: 0, status: session?.status, ...x });
  if (!st) return at({ done: true });
  if (!locked.rows.length) return at({ paused: st.next ? st.aiError : null });
  const model = getAIProvider(), search = getSearchProvider(), iso = today.toISOString().slice(0, 10), now = () => Date.now() < until;
  const ai: AIProvider | null = model && { id: model.id, label: model.label, complete: (a, b, c) => { if (Date.now() > until + 10_000) throw new OutOfTime(); return model.complete(a, b, c); } };
  const a = st.ask, close = async (status: string) => { st.resume = st.stage; st.stage = "done"; st.lock = null; st.next = null; st.checkedAt = new Date().toISOString(); tidy(st); await update(id, st, { status, report: st.aiError ?? st.errors?.[0] ?? null }); return at({ done: true, status }); };
  st.errors ??= []; st.results ??= []; st.finds ??= [];
  try {
    if (!ai) throw new AiDown("AI not connected");
    while (now() && st.stage !== "done") {
      if (st.stage === "search") {
        const plan = new Map(lookupQueries(a, today).map((x) => [x.q, x.opts]));
        const part = st.queries!.slice(0, 4);
        const got = await Promise.all(part.map(async (q) => { let err = ""; for (let k = 0; k < 2; k++) try { return { q, r: await search!.search(q, plan.get(q) ?? { topic: "general", maxResults: 8, full: true }), err }; } catch (e) { err = String((e as Error).message).slice(0, 160); } return { q, r: null, err }; }));
        const seen = new Set(st.items.map((i) => pageKey(i.url)));
        for (const g of got) {
          if (!g.r) { st.errors.push(g.err); continue; }
          for (const r of g.r) {
            if (!r.url || isSearchEngine(r.url) || seen.has(pageKey(r.url)) || st.items.length >= MAX_PAGES) continue;
            const text = [r.snippet, r.text].filter(Boolean).join(" … ");
            // Only pages that really name them are read
            if (!flat(`${r.title} ${r.url} ${text}`).includes(` ${core(a.name)} `) && !flat(`${r.title} ${text}`).includes(flat(a.name))) continue;
            seen.add(pageKey(r.url));
            st.items.push({ title: (r.title || r.url).slice(0, 300), url: r.url, snippet: passages(text, PAGE_CHARS, a.name), publishedAt: r.publishedAt ?? pageDate(r, today), sourceName: r.sourceName ?? null, query: g.q } satisfies StagedItem);
          }
        }
        st.queries = st.queries!.slice(part.length);
        if (!st.queries.length) {
          st.pages = st.items.length;
          if (!st.items.length && st.errors.length) { const r = await close("failed"); return r; }
          st.stage = "read";
        }
      } else if (st.stage === "read") {
        await readPages(ai, st, iso); st.stage = "pick";
      } else if (st.stage === "pick") {
        const asked = a.who === "project" || a.who === "area" ? undefined : a.name;
        for (const f of [...st.finds].filter((x) => !x.go)) {
          const base = { key: projectKey(f.name, asked), name: f.name, url: st.items[f.items[0]]?.url ?? null, where: f.where, sector: f.sector, round: st.round };
          const k = await knownAs(f.name);
          let r: LookupResult | null = null;
          if (k?.projectId) r = { ...base, projectId: k.projectId };
          else if (f.out) r = { ...base, out: f.out };
          else if (k?.ignore) r = { ...base, out: "You rejected this in Discover" };
          else if (k?.discoveryId) {
            const [d] = await db.select().from(S.discoveries).where(eq(S.discoveries.id, k.discoveryId));
            // A find that was already checked is shown as it is; an older one is checked again now
            if (d?.brief?.checkedAt) r = { ...base, discoveryId: d.id, brief: d.brief, location: d.location, url: d.url, shortLead: d.shortLead, score: d.score, ventureIds: d.suggestedVentureIds ?? [],
              ...(outsideEmirate(d.location, a.emirate) ? { out: `Not in ${a.emirate}` } : outsideHandover(d.brief.opening, a.handover) ? { out: a.handover === "2030" ? "Handover is before 2030" : `Handover is not in ${a.handover}` } : {}) };
          }
          if (r) { st.results.push(r); st.finds.splice(st.finds.indexOf(f), 1); }
        }
        st.finds.sort((x, y) => y.hint - x.hint);
        for (const f of st.finds.slice(0, CHECK_AT_ONCE)) f.go = true;
        st.stage = "check";
      } else if (st.stage === "check") {
        const todo = st.finds.filter((f) => f.go && !f.checked && !f.held);
        if (!todo.length) { st.stage = "judge"; await update(id, st); continue; }
        let down: Error | null = null;
        await Promise.all(todo.slice(0, PARALLEL).map(async (f) => {
          try {
            if (!f.pages) await lookUp(f, cast(st), today);
            if (f.held) return;
            if (!now()) throw new OutOfTime();
            if (!f.claims) await readFacts(ai, f, iso);
            if (f.held) return;
            if (!f.claims!.length) { f.checked = true; f.about = []; return; }
            await checkFacts(ai, f, iso);
          } catch (e) { if (e instanceof AiDown || e instanceof OutOfTime) down = e; else throw e; }
        }));
        if (down) throw down;
      } else if (st.stage === "judge") {
        const ventures = await db.select().from(S.ventures).where(eq(S.ventures.active, true)).orderBy(S.ventures.sortOrder);
        const list = ventures.map((v) => `- ${v.name}: ${(v.services ?? v.description ?? "").toString().slice(0, 240)}`).join("\n");
        for (const f of st.finds) if (f.go && f.checked && !f.out) { const no = lookupReject(a, f, today); if (no) f.out = no; }
        const todo = st.finds.filter((f) => f.go && f.checked && !f.out && !f.verdict && !f.held);
        for (let k = 0; k < todo.length; k += 6) { await judge(ai, todo.slice(k, k + 6), list, today); await update(id, st); }
        const byName = new Map(ventures.flatMap((v) => [[normalizeName(v.name), v.id], [normalizeName(v.name.replace(/\s*\(.*\)\s*$/, "")), v.id]] as [string, string][]));
        for (const f of st.finds.filter((x) => x.go)) st.results.push(result(st, f, byName, today));
        st.finds = st.finds.filter((f) => !f.go);
        st.stage = "done";
      }
      st.aiFails = 0; st.aiError = null; st.next = null;
      await update(id, st);
    }
  } catch (e) {
    if (e instanceof OutOfTime) { st.lock = null; await update(id, st); return at({ done: false }); }
    if (!(e instanceof AiDown)) { st.lock = null; await update(id, st); throw e; }
    st.aiFails = (st.aiFails ?? 0) + 1; st.aiError = e.message;
    if (st.aiFails >= MAX_AI_FAILS || !ai) return close("failed");
    st.next = new Date(Date.now() + [10, 30, 90, 240][st.aiFails - 1] * 60_000).toISOString(); st.lock = null;
    await update(id, st);
    return at({ done: false, paused: e.message });
  }
  if (st.stage === "done") return close(st.errors.length || st.unread ? "partial" : "completed");
  st.lock = null; await update(id, st);
  return at({ done: false });
}

/** Once finished, only the pages of projects still waiting to be checked are kept. */
function tidy(st: LookupState) {
  if (st.resume !== "done") return;
  const need = new Set(st.finds.flatMap((f) => f.items.slice(0, 3)));
  st.items = st.items.map((x, i) => (need.has(i) ? x : { ...x, snippet: null }));
}

function result(st: LookupState, f: LFind, byName: Map<string, string>, today: Date): LookupResult {
  const a = st.ask, base: LookupResult = { key: projectKey(f.name, a.who === "project" || a.who === "area" ? undefined : a.name), name: f.name, url: st.items[f.items[0]]?.url ?? null, where: f.where, sector: f.sector, round: st.round };
  if (f.held || !f.checked) return { ...base, out: UNCHECKED };
  if (f.out) return { ...base, out: f.out };
  const c = confirmed(f, today), facts = c.facts!, v = f.verdict!, b = briefFacts(c, facts, today), main = mainPage(c.about, c.companies, f);
  const sl = isShortLead(b.constructionPct, b.openingIso, today), entry = (v.entry_points ?? []).filter((e) => e && real(e.venture) && real(e.how)).slice(0, 6);
  const brief: DiscoveryBrief = { projectName: f.name, summary: v.summary ?? null, why: v.why ?? null, entryPoints: entry, ...b, shortLeadReason: sl.reason, headline: main.title, sources: b.sources!.filter((s) => s.url !== main.url) };
  const no = v.interior_scope !== true ? "Nothing left to furnish or finish" : !entry.length ? "No venture has something to sell" : undefined;
  return { ...base, url: main.url, brief, location: one(facts, "location")?.value ?? f.where, shortLead: sl.yes, score: Math.max(0, Math.min(100, Math.round(v.score ?? 0))), link: linkFor(a, f, today) ?? undefined,
    ventureIds: [...new Set(entry.map((e) => byName.get(normalizeName(e.venture))).filter(Boolean) as string[])], ...(no ? { out: no } : {}) };
}

/* ───────────── What the screens show ───────────── */
export type LookupRow = LookupResult & { state: "new" | "known" | "out"; projectName?: string; contractor?: string | null; designer?: string | null; developer?: string | null; stage?: string | null; opening?: string | null; /** Last day of the handover period, for sorting. */ end?: string | null };
export type LookupView = { id: string; ask: LookupAsk; status: string; stage: string; paused: string | null; error: string | null; checkedAt: string | null; startedAt: string; round: number; waiting: { name: string; where: string | null }[]; counts: { pages: number; found: number; checking: number; checked: number }; rows: LookupRow[]; usual: { label: string; name: string; n: number; of: number }[] };

export async function loadLookup(id: string): Promise<LookupView | null> {
  const [s] = await db.select().from(S.researchSessions).where(and(eq(S.researchSessions.id, id), eq(S.researchSessions.kind, "lookup")));
  const st = s?.candidates as unknown as LookupState | null; if (!st) return null;
  // Saved since: read from the database every time, so a project that was deleted or saved elsewhere is always right
  const mine = await db.select({ id: S.discoveries.id, t: S.discoveries.normalizedTitle, p: S.discoveries.projectId, s: S.discoveries.status }).from(S.discoveries).where(eq(S.discoveries.researchSessionId, id));
  const names = st.results.map((r) => normalizeName(r.name)), ids = st.results.map((r) => r.projectId).filter(Boolean) as string[];
  const inList = (xs: string[]) => sql.join(xs.map((x) => sql`${x}`), sql`, `);
  const projects = st.results.length ? (await db.execute(sql`select p.id, p.name, p.normalized_name as n, p.development_stage as stage, p.expected_completion as opening, p.city,
      (select c.name from project_companies x join companies c on c.id = x.company_id where x.project_id = p.id and x.role = 'developer' limit 1) as developer,
      (select c.name from project_companies x join companies c on c.id = x.company_id where x.project_id = p.id and x.role = 'main_contractor' limit 1) as contractor,
      (select c.name from project_companies x join companies c on c.id = x.company_id where x.project_id = p.id and x.role = 'interior_designer' limit 1) as designer
    from projects p where p.normalized_name in (${inList(names)}) ${ids.length || mine.some((m) => m.p) ? sql`or p.id::text in (${inList([...ids, ...mine.map((m) => m.p).filter(Boolean) as string[]])})` : sql``}`)).rows as any[] : [];
  const rows: LookupRow[] = st.results.map((r) => {
    const n = normalizeName(r.name), m = mine.find((x) => x.t === n);
    const p = projects.find((x) => x.id === m?.p) ?? projects.find((x) => x.id === r.projectId) ?? projects.find((x) => x.n === n), b = r.brief;
    const other = (role: string) => b?.others?.find((o) => o.role === role)?.name ?? null;
    return { ...r, projectId: p?.id, projectName: p?.name, state: p ? "known" : r.out || r.projectId ? "out" : "new", ...(r.projectId && !p ? { out: "Was in PIP and has been deleted" } : {}),
      location: r.location ?? r.where ?? p?.city ?? null, stage: b?.stage ?? (p?.stage === "unknown" ? null : p?.stage) ?? null, opening: b?.opening ?? p?.opening ?? null,
      developer: b?.developer ?? p?.developer ?? null, contractor: b?.mainContractor ?? p?.contractor ?? null, designer: other("interior_designer") ?? p?.designer ?? null };
  });
  for (const r of rows) r.end = parsePeriod(r.opening)?.end ?? null;
  const live = rows.filter((r) => r.state !== "out");
  const checking = st.finds.filter((f) => f.go);
  return { id, ask: st.ask, status: s.status, stage: st.stage ?? "done", paused: st.next ? st.aiError ?? "The AI did not answer" : null, error: s.status === "failed" ? s.report : null, checkedAt: st.checkedAt ?? null, startedAt: s.createdAt.toISOString(), round: st.round,
    waiting: st.stage === "done" ? st.finds.map((f) => ({ name: f.name, where: f.where })) : [], counts: { pages: st.items.length, found: st.finds.length + st.results.filter((r) => r.round === st.round).length, checking: checking.length, checked: checking.filter((f) => f.checked || f.held).length },
    rows, usual: usual(st.ask.who, live) };
}

/** Who they work with most: shown only when the same company comes back at least twice. */
export function usual(who: LookupWho, rows: Pick<LookupRow, "developer" | "contractor" | "designer">[]) {
  const top = (label: string, field: FactField, get: (r: (typeof rows)[number]) => string | null | undefined) => {
    const groups: string[][] = [];
    for (const v of rows.map(get).filter(real)) { const g = groups.find((x) => sameValue(field, x[0], v)); if (g) g.push(v); else groups.push([v]); }
    const g = groups.sort((a, b) => b.length - a.length)[0];
    return g && g.length > 1 ? [{ label, name: g[0], n: g.length, of: rows.length }] : [];
  };
  if (who === "project") return [];
  return [...(who === "developer" ? [] : top(who === "area" ? "Most active developer" : "Usual developer", "developer", (r) => r.developer)),
    ...(who === "contractor" ? [] : top("Usual main contractor", "main_contractor", (r) => r.contractor)),
    ...(who === "designer" ? [] : top("Usual interior designer", "interior_designer", (r) => r.designer))].slice(0, 2);
}

/** Names searched before, newest first, once each. */
export async function recentLookups(limit = 20) {
  const all = await db.select({ id: S.researchSessions.id, status: S.researchSessions.status, c: S.researchSessions.candidates, at: S.researchSessions.updatedAt }).from(S.researchSessions).where(eq(S.researchSessions.kind, "lookup")).orderBy(desc(S.researchSessions.createdAt)).limit(100);
  const seen = new Set<string>();
  return all.flatMap((s) => { const st = s.c as unknown as LookupState, k = `${st.ask.who}:${normalizeName(st.ask.name)}`; if (seen.has(k)) return []; seen.add(k);
    return [{ id: s.id, name: st.ask.name, who: C.label(C.LOOKUP_WHO, st.ask.who), status: s.status, n: st.results.length, at: st.checkedAt ?? s.at.toISOString() }]; }).slice(0, limit);
}
export async function deleteLookup(id: string) { // saved projects keep their own copy of the find, so they stay
  await db.delete(S.researchSessions).where(and(eq(S.researchSessions.id, id), eq(S.researchSessions.kind, "lookup")));
}

/** Save one result as a project (Stock). Pursue is the normal project button, pressed right after. */
export async function saveLookupResult(id: string, key: string): Promise<{ projectId: string; merged: boolean } | null> {
  const [s] = await db.select().from(S.researchSessions).where(and(eq(S.researchSessions.id, id), eq(S.researchSessions.kind, "lookup")));
  const st = s?.candidates as unknown as LookupState | null, r = st?.results.find((x) => x.key === key); if (!r) return null;
  const { saveDiscoveryAsProject, sectorIdForSlug } = await import("./research");
  const n = normalizeName(r.name);
  let [d] = r.discoveryId ? await db.select().from(S.discoveries).where(eq(S.discoveries.id, r.discoveryId))
    : await db.select().from(S.discoveries).where(and(eq(S.discoveries.researchSessionId, id), eq(S.discoveries.normalizedTitle, n)));
  if (d?.projectId) return { projectId: d.projectId, merged: true };
  if (!d) {
    [d] = await db.insert(S.discoveries).values({ researchSessionId: id, title: r.name.slice(0, 300), normalizedTitle: n, summary: r.brief?.summary ?? null, url: r.url, normalizedUrl: normalizeUrl(r.url), sourceName: sourceFromUrl(r.url),
      sectorId: await sectorIdForSlug(r.sector), location: r.location?.slice(0, 200) ?? null, developerName: r.brief?.developer ?? null, operatorName: r.brief?.others?.find((o) => o.role === "operator")?.name ?? null,
      status: "new", infoStatus: "reported", aiGenerated: true, shortLead: !!r.shortLead, score: r.score ?? null, brief: r.brief ?? null, suggestedVentureIds: r.ventureIds?.length ? r.ventureIds : null }).returning();
    await emitEvent("discovery.created", "discovery", d.id, { fromResearch: id });
  }
  const p = await saveDiscoveryAsProject(d.id, { name: r.name, ventureIds: r.ventureIds ?? [] });
  return { projectId: p.id, merged: !!p.mergedInto };
}
