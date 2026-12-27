/**
 * LOCKIN.MODE: the fixed weekly routine and how a day is put together.
 * Pure functions, shared by the pages, the phone reminders and the tests. Minutes are after midnight, Dubai time.
 */
import { minutes, weekStart } from "./dubai";

export const BIZ = { moog: "MOOG", calibro: "Calibro", all: "Both", life: "Personal" } as const;
export type Biz = keyof typeof BIZ;
export const isBiz = (v: unknown): v is Biz => typeof v === "string" && v in BIZ;

export const MEETING_STEPS: [string, string][] = [["", "Set status"], ["scheduling", "Scheduling"], ["booked", "Booked"], ["completed", "Completed"],
  ["qual-email", "Initial qualification · Email"], ["qual-wa", "Initial qualification · WhatsApp"], ["standby", "Stand-by"]];

export const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type DayKey = (typeof DAY_KEYS)[number];
export const dayKey = (day: string): DayKey => DAY_KEYS[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7];

export type Tag = "life" | "pray" | "learn" | "all";
type Work = { work: true; a: number; b: number };
type Fixed = { key: string; a: number; b: number; text: string; sub?: string; when?: string; tag?: Tag; title?: string };
type Slot = Work | Fixed;

const W = (a: number, b: number): Slot => ({ work: true, a: a * 60, b: b * 60 });
const F = (key: string, a: number, b: number, text: string, more: Partial<Fixed> = {}): Slot => ({ key, a: a * 60, b: b * 60, text, ...more });
const MORNING = F("personal", 8, 9, "Shower, prayer, breakfast, Quran");
const LUNCHES = [F("snack", 12, 12, "Snack"), W(12, 15), F("lunch", 15, 15, "Lunch")];
const NIGHT = [F("rest", 20, 21, "Rest"), W(21, 24), F("dinner", 24, 24, "Dinner")];
const LIFT = { sub: "Lifting" };

/** Thursday's session changes from week to week. */
export const THURSDAY = ["Cardio", "Abs", "Mobility"];
export const thursdayGym = (day: string) => {
  const weeks = Math.round((Date.parse(weekStart(day)) - Date.parse("2026-12-28")) / (7 * 86400_000));
  return THURSDAY[((weeks % 3) + 3) % 3];
};

export function routine(day: string): { slots: Slot[]; note: string } {
  switch (dayKey(day)) {
    case "mon": case "fri": return { note: "", slots: [MORNING, W(9, 12), ...LUNCHES, W(15, 18), F("gym", 18, 20, "Gym", LIFT), ...NIGHT] };
    case "tue": return { note: "", slots: [MORNING, W(9, 12), ...LUNCHES, W(15, 18), F("rest", 18, 21, "Rest"), W(21, 24), F("dinner", 24, 24, "Dinner")] };
    case "wed": return { note: "No work tonight. Football in the evening.", slots: [MORNING, W(9, 12), ...LUNCHES, W(15, 17), F("gym", 17, 19, "Gym", LIFT), F("football", 20, 22, "Football", { when: "Evening" })] };
    case "thu": return { note: "", slots: [MORNING, W(9, 12), ...LUNCHES, W(15, 18), F("gym", 18, 20, "Gym", { sub: thursdayGym(day) }), ...NIGHT] };
    case "sat": return { note: "", slots: [MORNING, F("site", 9, 12, "On-spot furniture leads in one area or community", { tag: "all", title: "Site prospecting" }), ...LUNCHES, W(15, 18), F("learn", 18, 21, "Learning", { tag: "learn" }), F("friends", 21, 24, "Friends")] };
    default: return { note: "Free until 12:00. Sleep in.", slots: [F("personal", 12, 13, "Shower, prayer, breakfast, Quran"), F("gym", 13, 15, "Gym", LIFT), F("learn", 15, 18, "Learning", { tag: "learn" }), W(18, 24)] };
  }
}

/** Work times offered when adding a task: the work blocks of that day (and Saturday's site prospecting). */
export const workSlots = (day: string) => routine(day).slots.filter((s) => "work" in s || s.key === "site").map((s) => ({ a: s.a, label: span(s.a, s.b) }));

/* ── Times, written the way LOCKIN.MODE writes them ── */
export const clock = (m: number) => { const x = Math.round(m) % 1440, h = Math.floor(x / 60); return `${((h + 11) % 12) + 1}:${String(x % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const bare = (m: number) => clock(m).slice(0, -3);
export const span = (a: number, b: number) => (a === b ? clock(a) : a === 1260 && b === 1440 ? "9pm–12am" : `${bare(a)}–${bare(b)}`);

/* ── Prayers ── */
export type Prayers = { fajr: string; dhuhr: string; asr: string; maghrib: string; isha: string };
const NAMES: [keyof Prayers, string][] = [["fajr", "Fajr"], ["dhuhr", "Dhuhr"], ["asr", "Asr"], ["maghrib", "Maghrib"], ["isha", "Isha"]];
export const PAUSE = 20;
/** Friday prayer is at one fixed time across the UAE (Awqaf, since 2 Jan 2026) and takes longer. */
export const FRIDAY = { at: 12 * 60 + 45, pause: 45 };
export const prayersOf = (day: string, p: Prayers | null | undefined) => !p ? [] : NAMES.map(([key, name]) => {
  const friday = key === "dhuhr" && dayKey(day) === "fri";
  return { key, text: friday ? "Friday prayer" : name, at: friday ? FRIDAY.at : minutes(p[key]), pause: friday ? FRIDAY.pause : PAUSE };
});

/* ── A day ── */
export type Item = {
  kind: "task" | "meeting"; id: string; day: string; /** the day it was first planned for */ orig: string; done: boolean;
  biz: Biz | null; label: string | null; proj: string | null; text: string; top: boolean; meet: boolean; step: string; at: number | null; end: number | null; own: boolean; projectId: string | null;
};
export type Row = {
  key: string; kind: "task" | "meeting" | "routine" | "moved"; id: string; day: string; done: boolean; text: string; tag: Biz | Tag | null; label: string | null;
  proj?: string | null; top?: boolean; sub?: string; from?: string; meet?: boolean; step?: string; own?: boolean;
};
export type Block = { key: string; time: string; title?: string; cls: "work" | "slim" | "fwd"; rows: Row[]; empty?: boolean; learn?: boolean };

const TAG: Record<Tag, string> = { life: "Personal", pray: "Prayer", learn: "LEVEL.MODE", all: "Both" };
export const shortDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).replace(",", "");
/** Ticked rows drop to the bottom, moved ones below them. */
const sink = (rows: Row[]) => { const r = (x: Row) => (x.kind === "moved" ? 2 : x.done ? 1 : 0); return rows.map((x, i) => [x, i] as const).sort((a, b) => r(a[0]) - r(b[0]) || a[1] - b[1]).map(([x]) => x); };

export function buildDay(day: string, items: Item[], ticks: Set<string>, prayers?: Prayers | null): Block[] {
  const { slots } = routine(day);
  const fixed = (key: string, text: string, tag: Tag, sub?: string): Row => ({ key: `r-${day}-${key}`, kind: "routine", id: key, day, done: ticks.has(`${day}|${key}`), text, tag, label: TAG[tag], sub });
  const row = (i: Item): Row => i.day !== day
    ? { key: `v-${i.id}`, kind: "moved", id: i.id, day, done: false, text: i.text, proj: i.proj, tag: null, label: null, sub: `moved to ${shortDay(i.day)}` }
    : { key: `${i.kind}-${i.id}`, kind: i.kind, id: i.id, day, done: i.done, text: i.text, proj: i.proj, tag: i.biz ?? (i.label ? "all" : null), label: i.label, top: i.top, meet: i.meet, step: i.step, own: i.own,
      from: i.orig < i.day ? shortDay(i.orig) : undefined, sub: i.kind === "meeting" && i.at !== null ? `${clock(i.at)}${i.end ? `–${clock(i.end)}` : ""}` : undefined };
  // This day's work, plus what was planned for it and has moved on
  const mine = items.filter((i) => i.day === day || (i.orig === day && i.day > day));
  const forwarded = mine.filter((i) => i.day === day && i.orig < day), rest = mine.filter((i) => !forwarded.includes(i));
  const pr = prayersOf(day, prayers), used = new Set<unknown>();
  const out: (Block & { at: number })[] = [];
  for (const s of slots) {
    const inside = "work" in s || s.title ? rest.filter((i) => i.at !== null && i.at >= s.a && i.at < s.b) : [];
    inside.forEach((i) => used.add(i));
    if ("work" in s || s.title) {
      const p = pr.filter((x) => x.at >= s.a && x.at < s.b); p.forEach((x) => used.add(x));
      const base = "work" in s ? [] : [fixed(s.key, s.text, s.tag ?? "life", s.sub)];
      out.push({ at: s.a + 0.1, key: `w${s.a}`, cls: "work", time: span(s.a, s.b), title: "work" in s ? "Work" : s.title, empty: !inside.length && !base.length,
        rows: sink([...base, ...inside.sort((a, b) => a.at! - b.at!).map(row), ...p.map((x) => fixed(x.key, x.text, "pray", `${clock(x.at)}, work pauses until ${clock(Math.min(x.at + x.pause, s.b))}`))]) });
    } else out.push({ at: s.a, key: s.key, cls: "slim", time: s.when ?? span(s.a, s.b), learn: s.tag === "learn", rows: [fixed(s.key, s.text, s.tag ?? "life", s.sub)] });
  }
  for (const x of pr) if (!used.has(x)) out.push({ at: x.at, key: x.key, cls: "slim", time: clock(x.at), rows: [fixed(x.key, x.text, "pray")] });
  // Work planned outside the work blocks still shows, at its own time
  for (const i of rest) if (i.at !== null && !used.has(i)) out.push({ at: i.at + 0.05, key: `t${i.id}`, cls: "slim", time: clock(i.at), rows: [row(i)] });
  out.sort((a, b) => a.at - b.at);
  const blocks: Block[] = out.map(({ at: _at, ...b }) => b);
  const anytime = rest.filter((i) => i.at === null);
  if (anytime.length) blocks.unshift({ key: "any", cls: "work", time: "Any time", title: "Work without a set time", rows: sink(anytime.map(row)) });
  if (forwarded.length) blocks.unshift({ key: "fwd", cls: "fwd", time: "Forwarded", title: `Forwarded from previous days · ${forwarded.length}`, rows: sink(forwarded.map(row)) });
  return blocks;
}

export const workStats = (day: string, items: Item[]) => { const x = items.filter((i) => i.day === day); return { done: x.filter((i) => i.done).length, total: x.length }; };
export const routineStats = (blocks: Block[]) => { const x = blocks.flatMap((b) => b.rows).filter((r) => r.kind === "routine"); return { done: x.filter((r) => r.done).length, total: x.length }; };

/* ── Morning brief and afternoon nudge: the same words in the app and on the phone ── */
const name = (i: Item) => (i.proj ? `${i.proj}: ${i.text}` : i.text);
const FOLLOW = /\b(call|email|e-mail|ask|follow|confirm|schedule|chase|send|meet(ing)?s?)\b/i;

export function morningBrief(day: string, items: Item[], ticks: Set<string>, prayers?: Prayers | null): string {
  const open = items.filter((i) => i.day === day && !i.done), late = open.filter((i) => i.orig < day), first = open.find((i) => i.top) ?? open.find((i) => i.orig < day) ?? open[0];
  const fixedWork = routine(day).slots.filter((s): s is Fixed => !("work" in s) && !!s.title && !ticks.has(`${day}|${s.key}`));
  const during = buildDay(day, items, ticks, prayers).filter((b) => b.cls === "work").flatMap((b) => b.rows).filter((r) => r.tag === "pray" && !r.done);
  return [
    "Good morning Mohamed.", first ? `Start with ${name(first)}.` : "No work tasks planned yet.",
    open.length ? [late.length ? `${late.length} forwarded` : "", `${open.length - late.length} planned`].filter(Boolean).join(", ") + "." : "",
    ...fixedWork.map((s) => `${s.title} ${span(s.a, s.b)}.`),
    during.length ? `Prayers during work: ${during.map((r) => `${r.text} ${r.sub!.split(",")[0].slice(0, -3)}`).join(", ")}.` : "",
  ].filter(Boolean).join(" ");
}

export function followUpNudge(day: string, items: Item[]): string | null {
  const x = items.filter((i) => i.day === day && !i.done && (i.meet || FOLLOW.test(i.text))).sort((a, b) => Number(b.top) - Number(a.top));
  if (!x.length) return null;
  const list = x.slice(0, 6).map(name).join("; ");
  return `Before 5 PM, follow-ups: ${list}${x.length > 6 ? `; and ${x.length - 6} more` : ""}. Anyone not got back to you? Call before the end of the day.`;
}
