/** LEVEL.MODE: works out one week, the whole plan and the next session from the content and the saved ticks. */
import { addDays, label } from "./dubai";
import { FIRST_SATURDAY, HABITS, PARTS, WEEKS, type Session, type Video } from "./level-plan";

export const LAST = WEEKS.length;
export const VIDEOS = WEEKS.flatMap((w) => [...(w.sat?.vids ?? []), ...w.sun.vids]);
export const satOf = (n: number) => addDays(FIRST_SATURDAY, (n - 1) * 7);
export const sunOf = (n: number) => addDays(satOf(n), 1);
/** Video ids, plus r1 (a week's result), a1 and b1 (Saturday's and Sunday's extra task). */
const KEYS = new Set([...VIDEOS.map((v) => v[0]), ...WEEKS.flatMap((w, i) => [`r${i + 1}`, ...(w.sat?.todo ? [`a${i + 1}`] : []), ...(w.sun.todo ? [`b${i + 1}`] : [])])]);
export const isLevelItem = (k: unknown): k is string => typeof k === "string" && KEYS.has(k);
/** The week to open: the first one whose Sunday is not over. */
export const weekFor = (today: string) => { for (let n = 1; n <= LAST; n++) if (sunOf(n) >= today) return n; return LAST; };

export type Line = { key: string; text: string; sub?: string; href?: string; min?: number; done: boolean };
export type LevelBlock = { key: string; time: string; title: string; note?: string; late?: boolean; lines: Line[] };
const NOTE = "Then practise for an hour on a live job, and use the last hour for this week’s result.";
const short = (d: string) => label(d, { day: "numeric", month: "short" });
const video = (v: Video, t: Set<string>, from?: number): Line => ({ key: v[0], text: v[1], sub: from ? `${v[2]} · from week ${from}` : v[2], href: `https://www.youtube.com/watch?v=${v[0]}`, min: v[3], done: t.has(v[0]) });
const vidsOf = (n: number) => { const w = WEEKS[n - 1]; return [...(w.sat?.vids ?? []), ...w.sun.vids]; };

/** Missed videos from weeks that are over: shown in the current week only. More than five stay in Plan, except in the last week, which is for catching up. */
export function lateVideos(n: number, today: string, t: Set<string>): Line[] {
  if (n !== weekFor(today)) return [];
  const late = Array.from({ length: n - 1 }, (_, i) => i + 1).filter((k) => sunOf(k) < today).flatMap((k) => vidsOf(k).filter((v) => !t.has(v[0])).map((v) => video(v, t, k)));
  return late.length > 5 && n !== LAST ? [] : late;
}

export function buildLevelWeek(n: number, today: string, t: Set<string>) {
  const w = WEEKS[n - 1], sat = satOf(n), sun = sunOf(n), blocks: LevelBlock[] = [], late = lateVideos(n, today, t);
  const session = (s: Session, key: string, time: string): LevelBlock => ({ key, time, title: s.title, note: s.vids.length ? NOTE : undefined, lines: [...s.vids.map((v) => video(v, t)), ...(s.todo ? [{ key: `${key}${n}`, text: s.todo, done: t.has(`${key}${n}`) }] : [])] });
  if (late.length) blocks.push({ key: "late", late: true, time: "Catch up", title: `Not watched yet · ${late.length}`, lines: late });
  if (w.sat) blocks.push(session(w.sat, "a", `Sat ${short(sat)}, 6–\u20609\u00a0PM`));
  else blocks.push({ key: "a", time: `Sat ${short(sat)}`, title: "No session", note: "Ramadan: 6–9 PM falls on iftar. Sunday stays.", lines: [] });
  blocks.push(session(w.sun, "b", `Sun ${short(sun)}, 3–\u20606\u00a0PM`));
  blocks.push({ key: "r", time: "By Sunday night", title: "This week’s result", lines: [{ key: `r${n}`, text: w.result, done: t.has(`r${n}`) }] });
  const month = label(sun, { month: "long" }), same = sat.slice(0, 7) === sun.slice(0, 7);
  return { blocks, month, habits: HABITS[month], dates: w.sat ? (same ? `${Number(sat.slice(8))}–${short(sun)}` : `${short(sat)} – ${short(sun)}`) : short(sun), part: PARTS.find((p) => n >= p[3] && n <= p[4])![0] };
}

export const levelStats = (t: Set<string>) => ({ seen: VIDEOS.filter((v) => t.has(v[0])).length, videos: VIDEOS.length, results: WEEKS.filter((_, i) => t.has(`r${i + 1}`)).length, weeks: LAST });

export const buildPlan = (t: Set<string>) => PARTS.map(([name, dates, goal, a, b], i) => ({ name: `${i + 1}. ${name}`, dates, goal, weeks: Array.from({ length: b - a + 1 }, (_, k) => {
  const n = a + k, w = WEEKS[n - 1], v = vidsOf(n), seen = v.filter((x) => t.has(x[0])).length, done = t.has(`r${n}`) && seen === v.length;
  return { n, text: [w.sat?.title, w.sun.title].filter(Boolean).join(" · "), done, stat: done ? "Done" : v.length ? `${seen} / ${v.length}` : "No videos" };
}) }));

/** For the menu: the next session that really happens. */
export function nextSession(today: string) {
  for (let n = 1; n <= LAST; n++) for (const [d, on, time] of [[satOf(n), !!WEEKS[n - 1].sat, "6:00–9:00 PM"], [sunOf(n), true, "3:00–6:00 PM"]] as const)
    if (on && d >= today) return d === today ? `Today ${time}` : `Next: ${label(d, { weekday: "short", day: "numeric", month: "short" }).replace(",", "")}, ${time}`;
  return "January to April is finished";
}
