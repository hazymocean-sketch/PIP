/** Reads the old LOCKIN.MODE app's saved weeks and works out what is still open and what was done. Pure, no network. */
import { addDays } from "./dubai";
import { DAY_KEYS, type Biz } from "./lockin";

type OldTask = [biz: string, proj: string, text: string, top?: number];
export type OldWeek = {
  mon: string;
  plan: { days?: { key: string; blocks?: { title?: string; tasks?: OldTask[] }[] }[] } | null;
  ticks: { done?: Record<string, unknown>; extra?: { id: string; day: string; biz: string; proj?: string; text: string; top?: boolean; from?: string; meet?: boolean }[]; at?: number; carried?: string | null } | null;
};
export type OldEntry = { key: string; biz: Biz | "vanta"; proj: string; text: string; top: boolean; meet: boolean; step: string; day: string; done: boolean };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const hash = (s: string) => { let a = 5381, b = 52711; for (const c of s) { const n = c.codePointAt(0)!; a = (a * 33 + n) >>> 0; b = (b * 31 + n) >>> 0; } return a.toString(36) + b.toString(36); };

/** "Tue 10 Nov" → the latest such date on or before the week it was carried into. */
function originDay(from: string | undefined, mon: string): string | null {
  const m = from?.match(/(\d{1,2}) ([A-Z][a-z]{2})$/);
  if (!m || !MONTHS.includes(m[2])) return null;
  const at = (y: number) => `${y}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  const y = Number(mon.slice(0, 4)), d = at(y);
  return d <= addDays(mon, 6) ? d : at(y - 1);
}

export function collect(weeks: OldWeek[]) {
  const used = weeks.filter((w) => w.plan?.days?.length || w.ticks?.at || w.ticks?.extra?.length).sort((a, b) => a.mon.localeCompare(b.mon));
  const open = new Map<string, OldEntry>(), done = new Map<string, OldEntry>();
  used.forEach((w, i) => {
    // The old app copies unfinished tasks into the next week it opens; those are counted there, not twice
    const carriedOn = used.slice(i + 1).some((n) => n.ticks?.carried === `wk-${w.mon}`);
    const ticks = w.ticks?.done ?? {};
    const add = (dayKey: string, biz: string, proj: string, text: string, top: boolean, meet: boolean, from: string | undefined, own: boolean) => {
      if (!own && (!proj || proj === "Boardroom")) return; // the old fixed routine
      const idx = DAY_KEYS.indexOf(dayKey as (typeof DAY_KEYS)[number]);
      if (idx < 0 || !text) return;
      const id = `${dayKey}|${proj}|${text}`, isDone = !!ticks[id];
      if (!isDone && carriedOn) return;
      const day = originDay(from, w.mon) ?? addDays(w.mon, idx), step = ticks[`m|${id}`];
      const e: OldEntry = { key: `lockin:${day}:${hash(`${proj}|${text}`)}`, biz: ["moog", "calibro", "all", "vanta"].includes(biz) ? (biz as OldEntry["biz"]) : "all", proj, text, top, meet, step: typeof step === "string" ? step : "", day, done: isDone };
      (isDone ? done : open).set(e.key, e);
    };
    for (const d of w.plan?.days ?? []) for (const b of d.blocks ?? []) for (const t of b.tasks ?? []) add(d.key, t[0], t[1] ?? "", t[2], !!t[3], /meet/i.test(b.title ?? "") || /meet/i.test(t[2]), undefined, false);
    for (const x of w.ticks?.extra ?? []) add(x.day, x.biz, x.proj ?? "", x.text, !!x.top, !!x.meet || /meet/i.test(x.text), x.from, true);
  });
  for (const k of done.keys()) open.delete(k);
  const byDay = (a: OldEntry, b: OldEntry) => a.day.localeCompare(b.day) || Number(b.top) - Number(a.top);
  return { weeks: used.length, open: [...open.values()].sort(byDay), done: [...done.values()].sort(byDay) };
}

const plain = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
const tight = (s: string) => plain(s).replace(/ /g, "");
/** Suggests a PIP project for the name typed in the old app. Only a clear match; otherwise null, for Mohamed to pick. */
export function matchProject(name: string, projects: { value: string; label: string }[]): string | null {
  const n = tight(name);
  if (n.length < 4) return null;
  const hit = projects.filter((p) => tight(p.label) === n);
  if (hit.length === 1) return hit[0].value;
  const words = plain(name).split(" ").filter((w) => w.length > 2);
  const near = projects.filter((p) => { const t = tight(p.label), w = new Set(plain(p.label).split(" ")); return t.startsWith(n) || (words.length > 0 && words.every((x) => w.has(x))); });
  return near.length === 1 ? near[0].value : null;
}
