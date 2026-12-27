/** LOCKIN.MODE day view, hour by hour: work on the left, routine and prayers beside it. Pure; minutes after midnight, Dubai time. */
import { buildDay, clock, prayersOf, routine, span, type Block, type Item, type Prayers, type Row } from "./lockin";

export const HOUR = 84; // px
export const DAY_START = 7;
const mins = (px: number) => (px / HOUR) * 60;
/** Smallest drawn heights, in minutes, so text always fits. */
const ONE = mins(30), CHIP = mins(24), shared = (n: number) => mins(26 + n * 24);

export type Card = { key: string; from: number; to: number; time: string; tone: "work" | "meeting" | "life" | "pray" | "learn"; rows: Row[]; col: number; cols: number; /** drawn end, never shorter than the text needs */ end: number };
export type Hours = { lists: Block[]; early: Row[]; first: number; last: number; bands: { from: number; to: number; empty: boolean }[]; pauses: { from: number; to: number }[]; work: Card[]; life: Card[] };

/** Cards that overlap (as drawn) sit side by side. */
export function columns<T extends { from: number; end: number; col: number; cols: number }>(cards: T[]): T[] {
  const out = [...cards].sort((a, b) => a.from - b.from || b.end - a.end);
  let group: T[] = [], end = -1;
  const close = () => { const n = Math.max(1, ...group.map((g) => g.col + 1)); group.forEach((g) => { g.cols = n; }); group = []; };
  for (const c of out) {
    if (c.from >= end) { close(); end = -1; }
    const used = new Set(group.filter((g) => g.end > c.from).map((g) => g.col));
    c.col = 0; while (used.has(c.col)) c.col++;
    group.push(c); end = Math.max(end, c.end);
  }
  close();
  return out;
}

/** Routine on the left, a prayer that falls inside it on the right; each takes the full width when alone. */
function beside(cards: Card[]): Card[] {
  const pray = (c: Card) => c.tone === "pray";
  for (const c of cards) if (cards.some((o) => pray(o) !== pray(c) && o.from < c.end && o.end > c.from)) { c.cols = 2; c.col = pray(c) ? 1 : 0; }
  return cards.sort((a, b) => a.from - b.from);
}

export function buildHours(day: string, items: Item[], ticks: Set<string>, prayers?: Prayers | null): Hours {
  const blocks = buildDay(day, items, ticks, prayers), slots = routine(day).slots;
  const isList = (b: Block) => b.key === "fwd" || b.key === "any";
  const rows = new Map(blocks.filter((b) => !isList(b)).flatMap((b) => b.rows).map((r) => [r.key, r]));
  const lists = blocks.filter(isList), moved = [...rows.values()].filter((r) => r.kind === "moved");
  if (moved.length) lists.push({ key: "moved", cls: "work", time: "Moved", title: "Moved to another day", rows: moved });
  const card = (key: string, from: number, to: number, time: string, tone: Card["tone"], r: Row[], min: number): Card => ({ key, from, to, time, tone, rows: r, col: 0, cols: 1, end: Math.max(to, from + min) });

  // Work: tasks with the same start and end share one card, unticked first
  const work: Card[] = [];
  for (const i of items) {
    const r = rows.get(`${i.kind}-${i.id}`);
    if (!r || i.day !== day || i.at === null) continue;
    const to = i.end !== null && i.end > i.at ? i.end : Math.min(1440, i.at + 60), time = i.end !== null && i.end > i.at ? span(i.at, i.end) : clock(i.at).slice(0, -3), row = { ...r, sub: undefined };
    const same = i.kind === "task" ? work.find((c) => c.tone === "work" && c.from === i.at && c.to === to && c.time === time) : undefined;
    if (same) { same.rows.push(row); same.rows.sort((a, b) => Number(a.done) - Number(b.done)); same.end = Math.max(same.to, same.from + shared(same.rows.length)); }
    else work.push(card(r.key, i.at, to, time, i.kind === "meeting" ? "meeting" : "work", [row], ONE));
  }
  const life: Card[] = [], early: Row[] = [];
  for (const s of slots) {
    if ("work" in s) continue;
    const r = rows.get(`r-${day}-${s.key}`)!;
    if (s.title) work.push(card(s.key, s.a, s.b, span(s.a, s.b), "work", [{ ...r, proj: s.title }], ONE));
    else life.push(card(s.key, s.a, s.b, s.when ?? (s.a === s.b ? clock(s.a).slice(0, -3) : span(s.a, s.b)), s.tag === "learn" ? "learn" : "life", [r], CHIP));
  }
  const first = Math.min(DAY_START, ...work.map((c) => Math.floor(c.from / 60)));
  const pr = prayersOf(day, prayers);
  for (const p of pr) {
    const r = { ...rows.get(`r-${day}-${p.key}`)!, sub: undefined };
    if (p.at < first * 60) early.push({ ...r, sub: clock(p.at) }); else life.push(card(p.key, p.at, p.at + p.pause, clock(p.at).slice(0, -3), "pray", [r], CHIP));
  }
  const bands = slots.filter((s) => "work" in s || s.title).map((s) => ({ from: s.a, to: s.b, empty: !work.some((c) => c.from < s.b && c.end > s.a) }));
  const pauses = pr.flatMap((p) => { const b = bands.find((x) => p.at >= x.from && p.at < x.to); return b ? [{ from: p.at, to: Math.min(p.at + p.pause, b.to) }] : []; });
  return { lists, early, first, last: Math.max(1440, ...[...work, ...life].map((c) => c.end)), bands, pauses, work: columns(work), life: beside(life) };
}
