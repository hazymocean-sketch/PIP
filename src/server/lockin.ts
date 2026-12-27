import "server-only";
/** LOCKIN.MODE data: PIP's own tasks and meetings, the routine ticks, and Dubai prayer times. */
import { and, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { appSettings, levelTicks, lockinTicks, prayerTimes } from "@/db/schema";
import { addDays, addMonths, dayOf, minutes, timeOf, todayDubai } from "@/lib/dubai";
import { BIZ, followUpNudge, isBiz, morningBrief, type Biz, type Item, type Prayers } from "@/lib/lockin";
import { taskDaySql } from "./project-state";

/** The tag: the task's own, else from its project's ventures. */
export function tagOf(biz: string | null, slugs: string[], names: string[]): { biz: Biz | null; label: string | null } {
  if (isBiz(biz)) return { biz, label: BIZ[biz] };
  const m = slugs.includes("moog"), c = slugs.includes("calibro");
  const b: Biz | null = m && c ? "all" : m ? "moog" : c ? "calibro" : null;
  return b ? { biz: b, label: BIZ[b] } : { biz: null, label: names[0]?.replace(/\s*\(.*\)$/, "") ?? null };
}

/** Work between two days (inclusive). A ticked late task stays on the day it was ticked; an open one is on today. */
export async function loadItems(from: string, to: string): Promise<Item[]> {
  const open = taskDaySql();
  const day = sql`(case when t.status = 'done' then greatest(t.due_date, coalesce((t.completed_at at time zone 'Asia/Dubai')::date, t.due_date)) else ${open} end)`;
  // A task finished early stays on the day it was planned for
  const vent = (p: string) => sql.raw(`(select coalesce(json_agg(json_build_object('slug', v.slug, 'name', v.name) order by v.sort_order), '[]') from project_ventures pv join ventures v on v.id = pv.venture_id where pv.project_id = ${p}.project_id)`);
  const [t, m] = await Promise.all([
    db.execute(sql`select t.id, t.title, t.due_date::text as orig, ${day}::text as day, t.status, t.priority, t.biz, t.is_meeting, t.meeting_status, t.starts_at, t.ends_at, t.project_id, p.name as proj, ${vent("t")} as ventures
      from tasks t left join projects p on p.id = t.project_id
      where t.due_date is not null and t.status <> 'cancelled' and ((${day} between ${from}::date and ${to}::date) or (t.due_date between ${from}::date and ${to}::date))
      order by t.due_date, t.starts_at nulls last, t.created_at`),
    db.execute(sql`select m.id, m.title, m.starts_at, m.ends_at, m.status, p.name as proj, ${vent("m")} as ventures from meetings m left join projects p on p.id = m.project_id
      where m.status <> 'cancelled' and (m.starts_at at time zone 'Asia/Dubai')::date between ${from}::date and ${to}::date order by m.starts_at`),
  ]);
  const at = (d: unknown) => (d ? minutes(timeOf(new Date(d as string))) : null);
  const until = (d: unknown) => { const m = at(d); return m === 0 ? 1440 : m; }; // midnight closes the day
  const tag = (r: any) => tagOf(r.biz ?? null, r.ventures.map((v: any) => v.slug), r.ventures.map((v: any) => v.name));
  return [
    ...(t.rows as any[]).map((r): Item => ({ kind: "task", id: r.id, day: r.day, orig: r.orig, done: r.status === "done", ...tag(r), proj: r.proj, text: r.title, top: ["high", "urgent"].includes(r.priority),
      meet: r.is_meeting || !!r.meeting_status, step: r.meeting_status ?? "", at: at(r.starts_at), end: until(r.ends_at), own: !!r.biz, projectId: r.project_id })),
    ...(m.rows as any[]).map((r): Item => { const d = dayOf(new Date(r.starts_at)); return { kind: "meeting", id: r.id, day: d, orig: d, done: r.status === "done", ...tag(r), proj: r.proj, text: r.title, top: false, meet: false, step: "", at: at(r.starts_at), end: until(r.ends_at), own: false, projectId: null }; }),
  ];
}

export async function loadTicks(from: string, to: string): Promise<string[]> {
  return (await db.select().from(lockinTicks).where(and(gte(lockinTicks.day, from), lte(lockinTicks.day, to)))).map((r) => `${r.day}|${r.item}`);
}

export const loadLevelTicks = async () => (await db.select({ item: levelTicks.item }).from(levelTicks)).map((r) => r.item);

/* ── Prayer times ── */
const SOURCE = "https://api.aladhan.com/v1/calendar"; // method 16 = Dubai
const HHMM = /^([01]\d|2[0-3]):[0-5]\d/;
const DAY_MS = 86400_000;

export function parsePrayerMonth(json: unknown): (Prayers & { day: string })[] {
  const data = (json as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];
  return data.flatMap((d: any) => {
    const g = String(d?.date?.gregorian?.date ?? "").match(/^(\d\d)-(\d\d)-(\d{4})$/), t = d?.timings ?? {};
    const pick = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"].map((k) => String(t[k] ?? "").match(HHMM)?.[0]);
    if (!g || pick.some((x) => !x)) return [];
    const [fajr, dhuhr, asr, maghrib, isha] = pick as string[];
    return [{ day: `${g[3]}-${g[2]}-${g[1]}`, fajr, dhuhr, asr, maghrib, isha }];
  });
}

async function fetchMonth(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  const r = await fetch(`${SOURCE}/${y}/${m}?latitude=25.2048&longitude=55.2708&method=16`, { cache: "no-store", signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`Prayer times: HTTP ${r.status}`);
  const rows = parsePrayerMonth(await r.json());
  if (rows.length < 28) throw new Error("Prayer times: incomplete month");
  const now = new Date();
  await db.insert(prayerTimes).values(rows.map((x) => ({ ...x, fetchedAt: now }))).onConflictDoUpdate({ target: prayerTimes.day,
    set: { fajr: sql`excluded.fajr`, dhuhr: sql`excluded.dhuhr`, asr: sql`excluded.asr`, maghrib: sql`excluded.maghrib`, isha: sql`excluded.isha`, fetchedAt: now } });
}

/** Times for these days. Missing months, and this month once a day, are read from the source; if it is down, the saved times are used. */
export async function loadPrayers(days: string[]): Promise<Record<string, Prayers>> {
  const read = async () => db.select().from(prayerTimes).where(inArray(prayerTimes.day, days));
  let rows = await read();
  const have = new Map(rows.map((r) => [r.day, r])), today = todayDubai().slice(0, 7);
  const stale = [...new Set(days.filter((d) => { const r = have.get(d); return !r || (d.slice(0, 7) === today && Date.now() - r.fetchedAt.getTime() > DAY_MS); }).map((d) => d.slice(0, 7)))];
  if (stale.length) {
    const done = await Promise.allSettled(stale.map(fetchMonth));
    done.forEach((x) => { if (x.status === "rejected") console.error((x.reason as Error).message); });
    if (done.some((x) => x.status === "fulfilled")) rows = await read();
  }
  return Object.fromEntries(rows.map(({ day, fajr, dhuhr, asr, maghrib, isha }) => [day, { fajr, dhuhr, asr, maghrib, isha }]));
}

/* ── Pages ── */
export async function loadWeek(mon: string) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(mon, i));
  const [items, ticks, prayers] = await Promise.all([loadItems(mon, days[6]), loadTicks(mon, days[6]), loadPrayers(days)]);
  return { days, items, ticks, prayers };
}

export async function loadMonth(ym: string) {
  const first = `${ym}-01`, last = addDays(addMonths(first, 1), -1);
  const items = await loadItems(first, last);
  const out: Record<string, { done: number; total: number; biz: string[]; flag: boolean }> = {};
  for (const i of items) {
    if (i.day < first || i.day > last) continue;
    const d = (out[i.day] ??= { done: 0, total: 0, biz: [], flag: false });
    d.total++; if (i.done) d.done++; if (i.top) d.flag = true;
    const b = i.biz ?? "all"; if (!d.biz.includes(b)) d.biz.push(b);
  }
  return { first, last, days: out };
}

/** The words for today's phone reminder; null when there is nothing to say. */
export async function reminderText(kind: "brief" | "nudge", day = todayDubai()): Promise<string | null> {
  const items = await loadItems(day, day);
  if (kind === "nudge") return followUpNudge(day, items);
  const [ticks, p] = await Promise.all([loadTicks(day, day), loadPrayers([day])]);
  return morningBrief(day, items, new Set(ticks), p[day]);
}

/** True for the first caller each day, so a reminder never goes out twice. */
export async function claimReminder(kind: "brief" | "nudge", day = todayDubai()) {
  const r = await db.insert(appSettings).values({ key: `lockin_sent_${kind}`, value: { day } })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: { day }, updatedAt: new Date() }, setWhere: sql`${appSettings.value}->>'day' is distinct from ${day}` }).returning({ k: appSettings.key });
  return r.length > 0;
}
