import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import * as S from "@/db/schema";
import { addDays, atDubai, todayDubai } from "@/lib/dubai";
import { buildDay, followUpNudge, morningBrief, prayersOf, thursdayGym, workSlots, type Item } from "@/lib/lockin";
import { buildHours, columns } from "@/lib/lockin-hours";
import { collect, matchProject, type OldWeek } from "@/lib/lockin-move";
import { claimReminder, loadItems, loadPrayers, parsePrayerMonth, tagOf } from "@/server/lockin";

const P = { fajr: "05:40", dhuhr: "12:23", asr: "15:18", maghrib: "17:41", isha: "19:00" };
const item = (x: Partial<Item>): Item => ({ kind: "task", id: "1", day: "2026-12-28", orig: "2026-12-28", done: false, biz: "moog", label: "MOOG", proj: null, text: "T", top: false, meet: false, step: "", at: null, end: null, own: false, projectId: null, ...x });
const text = (d: string, items: Item[] = []) => buildDay(d, items, new Set(), P).map((b) => `${b.time} ${b.title ?? b.rows[0].text}`);

describe("the weekly routine", () => {
  it("Monday runs as asked", () => expect(text("2026-12-28")).toEqual(["5:40 AM Fajr", "8:00–9:00 Shower, prayer, breakfast, Quran", "9:00–12:00 Work", "12:00 PM Snack", "12:00–3:00 Work", "3:00 PM Lunch", "3:00–6:00 Work", "6:00–8:00 Gym", "7:00 PM Isha", "8:00–9:00 Rest", "9pm–12am Work", "12:00 AM Dinner"]));
  it("Wednesday stops at 5 and has no night work", () => { expect(workSlots("2026-12-30").map((s) => s.label)).toEqual(["9:00–12:00", "12:00–3:00", "3:00–5:00"]); expect(text("2026-12-30").at(-1)).toBe("Evening Football"); });
  it("Saturday starts with three hours of site prospecting", () => { const b = buildDay("2027-01-02", [], new Set(), P); expect(b.find((x) => x.title === "Site prospecting")).toMatchObject({ time: "9:00–12:00" }); expect(b.filter((x) => x.title === "Work").length).toBe(2); expect(text("2027-01-02")).toContain("6:00–9:00 Learning"); });
  it("Sunday is free until 12, with no Boardroom", () => { const t = text("2027-01-03"); expect(t.filter((x) => !/Fajr/.test(x))[0]).toBe("12:00–1:00 Shower, prayer, breakfast, Quran"); expect(t.join()).not.toMatch(/Boardroom/); expect(workSlots("2027-01-03").map((s) => s.label)).toEqual(["6:00–12:00"]); });
  it("Thursday changes week to week", () => expect(["2026-12-31", "2027-01-07", "2027-01-14", "2027-01-21", "2026-12-24"].map(thursdayGym)).toEqual(["Cardio", "Abs", "Mobility", "Cardio", "Mobility"]));
  it("Friday prayer is at 12:45; pauses never run past the block", () => { expect(prayersOf("2027-01-01", P)[1]).toMatchObject({ text: "Friday prayer", at: 765, pause: 45 }); const b = buildDay("2026-12-28", [], new Set(), P).flatMap((x) => x.rows); expect(b.find((r) => r.id === "maghrib")!.sub).toBe("5:41 PM, work pauses until 6:00 PM"); });
  it("every prayer shows once, every day", () => { for (let i = 0; i < 7; i++) { const r = buildDay(addDays("2026-12-28", i), [], new Set(), P).flatMap((b) => b.rows).filter((x) => x.tag === "pray"); expect(new Set(r.map((x) => x.id)).size).toBe(5); expect(r.length).toBe(5); } });
});

describe("a day's work", () => {
  it("no task is ever lost, whatever its time", () => { for (let m = 0; m < 1440; m += 15) for (const d of ["2026-12-28", "2026-12-30", "2027-01-02", "2027-01-03"]) { const n = buildDay(d, [item({ day: d, orig: d, at: m })], new Set(), P).flatMap((b) => b.rows).filter((r) => r.kind === "task").length; expect(n, `${d} ${m}`).toBe(1); } });
  it("forwarded on top, ticked at the bottom, old day shows where it went", () => {
    const xs = [item({ id: "a", orig: "2026-12-26", done: true }), item({ id: "b", orig: "2026-12-24" })];
    const [f] = buildDay("2026-12-28", xs, new Set(), P); expect(f.cls).toBe("fwd"); expect(f.rows.map((r) => r.id)).toEqual(["b", "a"]); expect(f.rows[0].from).toBe("Thu 24 Dec");
    expect(buildDay("2026-12-24", xs, new Set(), P).flatMap((b) => b.rows).find((r) => r.kind === "moved")?.sub).toBe("moved to Mon 28 Dec");
  });
  it("brief and nudge", () => {
    const xs = [item({ text: "Draw plan", at: 540 }), item({ id: "2", text: "Call Ali", top: true, proj: "Vida" })];
    expect(morningBrief("2026-12-28", xs, new Set(), P)).toBe("Good morning Mohamed. Start with Vida: Call Ali. 2 planned. Prayers during work: Dhuhr 12:23, Asr 3:18, Maghrib 5:41.");
    expect(morningBrief("2027-01-02", [], new Set(), P)).toMatch(/Site prospecting 9:00–12:00/);
    expect(followUpNudge("2026-12-28", xs)).toMatch(/follow-ups: Vida: Call Ali\./); expect(followUpNudge("2026-12-28", [xs[0]])).toBeNull();
  });
  it("tags come from the task, else the project's ventures", () => { expect(tagOf(null, ["calibro", "moog"], []).label).toBe("Both"); expect(tagOf(null, ["ffd"], ["FFD (Furniture Focused Design)"])).toEqual({ biz: null, label: "FFD" }); expect(tagOf("life", ["moog"], []).label).toBe("Personal"); });
});

describe("hour by hour", () => {
  const D = "2026-12-28", H = (items: Item[], d = D) => buildHours(d, items, new Set(), P);
  it("a task runs from its start to its end", () => { const [k] = H([item({ at: 840, end: 930 })]).work; expect(k).toMatchObject({ from: 840, to: 930, end: 930, time: "2:00–3:30", cols: 1 }); });
  it("no end time shows the start only, drawn as an hour", () => expect(H([item({ at: 840 })]).work[0]).toMatchObject({ to: 900, time: "2:00" }));
  it("overlapping tasks sit side by side, same-time tasks share a card, ticked last", () => {
    const h = H([item({ id: "a", at: 540, end: 660 }), item({ id: "b", at: 600, end: 720 }), item({ id: "c", at: 900, end: 960, done: true }), item({ id: "d", at: 900, end: 960 })]);
    expect(h.work.map((k) => [k.col, k.cols])).toEqual([[0, 2], [1, 2], [0, 1]]); expect(h.work[2].rows.map((r) => r.id)).toEqual(["d", "c"]);
  });
  it("nothing is lost or drawn over, any day, any time", () => {
    for (let i = 0; i < 7; i++) { const d = addDays(D, i); for (let m = 0; m < 1440; m += 45) {
      const h = H([item({ id: "x", day: d, orig: d, at: m, end: Math.min(1440, m + 15) }), item({ id: "y", day: d, orig: d, at: null }), item({ id: "z", day: d, orig: addDays(d, -1), at: m })], d);
      const all = [...h.lists.flatMap((b) => b.rows), ...h.early, ...[...h.work, ...h.life].flatMap((k) => k.rows)];
      expect(all.filter((r) => r.kind === "task").map((r) => r.id).sort()).toEqual(["x", "y", "z"]); expect(all.filter((r) => r.tag === "pray").length).toBe(5);
      for (const lane of [h.work, h.life]) for (const a of lane) for (const b of lane) if (a !== b && a.col === b.col) expect(a.end <= b.from || b.end <= a.from).toBe(true);
    } }
  });
  it("columns keep three overlaps apart", () => expect(columns([0, 1, 2].map((k) => ({ from: k * 10, end: 60, col: 0, cols: 1 }))).map((x) => x.col)).toEqual([0, 1, 2]));
});

describe("same data as PIP", () => {
  beforeEach(async () => { await db.delete(S.tasks); await db.delete(S.meetings); });
  it("late tasks move to today, keep their day, and stay there once ticked", async () => {
    const t = todayDubai(), late = addDays(t, -3);
    const [a] = await db.insert(S.tasks).values({ title: "late", dueDate: late, biz: "moog" }).returning();
    await db.insert(S.tasks).values([{ title: "next", dueDate: addDays(t, 1), startsAt: atDubai(addDays(t, 1), "09:00") }, { title: "gone", dueDate: t, status: "cancelled" }, { title: "no date" }]);
    await db.insert(S.meetings).values({ title: "meet", startsAt: atDubai(t, "13:00") });
    let x = await loadItems(t, t); expect(x.map((i) => i.text).sort()).toEqual(["late", "meet"]); expect(x.find((i) => i.text === "late")).toMatchObject({ day: t, orig: late, done: false });
    await db.update(S.tasks).set({ status: "done", completedAt: new Date() }).where(eq(S.tasks.id, a.id));
    x = await loadItems(t, t); expect(x.find((i) => i.text === "late")).toMatchObject({ day: t, done: true });
    expect((await loadItems(addDays(t, 1), addDays(t, 1)))[0]).toMatchObject({ text: "next", at: 540 });
  });
  it("a reminder goes out once a day", async () => { expect(await claimReminder("brief", "2026-12-28")).toBe(true); expect(await claimReminder("brief", "2026-12-28")).toBe(false); expect(await claimReminder("brief", "2026-12-29")).toBe(true); });
});

describe("prayer times", () => {
  const month = (n: number) => ({ data: Array.from({ length: n }, (_, i) => ({ date: { gregorian: { date: `${String(i + 1).padStart(2, "0")}-02-2030` } }, timings: { Fajr: "05:25 (+04)", Dhuhr: "12:11 (+04)", Asr: "15:09 (+04)", Maghrib: "17:31 (+04)", Isha: "18:50 (+04)" } })) });
  it("reads the source, saves it, and survives the source being down", async () => {
    expect(parsePrayerMonth({ data: [{ timings: {} }] })).toEqual([]);
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(month(28))));
    expect((await loadPrayers(["2030-02-03"]))["2030-02-03"].dhuhr).toBe("12:11");
    f.mockRejectedValue(new Error("down")); vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await loadPrayers(["2030-02-03"]))["2030-02-03"].isha).toBe("18:50"); expect(await loadPrayers(["2031-05-01"])).toEqual({});
    vi.restoreAllMocks();
  });
});

describe("moving the old app", () => {
  const w = (mon: string, extra: any[], done = {}, carried: string | null = null, plan: OldWeek["plan"] = null): OldWeek => ({ mon, plan, ticks: { extra, done, at: 1, carried } });
  const weeks = [
    w("2026-11-23", [{ id: "1", day: "mon", biz: "moog", proj: "A", text: "one" }, { id: "2", day: "tue", biz: "calibro", proj: "B", text: "two" }], { "tue|B|two": true }, null,
      { days: [{ key: "wed", blocks: [{ title: "Daily lead check", tasks: [["all", "", "routine"]] }, { title: "Boardroom", tasks: [["all", "Boardroom", "review"]] }, { title: "Calls", tasks: [["vanta", "C", "old", 1]] }] }] }),
    w("2026-11-30", [{ id: "c1", day: "mon", biz: "moog", proj: "A", text: "one", from: "Mon 23 Nov" }], {}, "wk-2026-11-23"),
    w("2026-12-21", [], {}, "none"),
  ];
  it("counts a carried task once, with its first date, and skips the old routine", () => {
    const r = collect(weeks); expect(r.open.map((e) => [e.text, e.day])).toEqual([["one", "2026-11-23"]]); expect(r.done.map((e) => e.text)).toEqual(["two"]);
    expect(collect(weeks.slice(0, 1)).open.map((e) => e.text)).toEqual(["one", "old"]);
    expect(collect(weeks.slice(0, 1)).open[0].key).toBe(r.open[0].key); // same key next time, so nothing doubles
  });
  it("suggests a project only when it is clear", () => { const ps = [{ value: "1", label: "Deja Vu" }, { value: "2", label: "Earth Hotel" }, { value: "3", label: "Holm One" }, { value: "4", label: "Holm Central" }]; expect([matchProject("DEJAVU", ps), matchProject("Earth", ps), matchProject("HOLM", ps), matchProject("", ps)]).toEqual(["1", "2", null, null]); });
});
