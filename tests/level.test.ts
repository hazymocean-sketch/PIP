import { describe, expect, it } from "vitest";
import { buildLevelWeek, buildPlan, isLevelItem, lateVideos, levelStats, nextSession, satOf, VIDEOS, weekFor } from "@/lib/level";
import { WEEKS } from "@/lib/level-plan";

const none = new Set<string>();
describe("LEVEL.MODE", () => {
  it("has the approved plan: 17 weeks, 65 different videos, about 20 hours, 30 sessions", () => {
    expect(WEEKS.length).toBe(17); expect(new Set(VIDEOS.map((v) => v[0])).size).toBe(65); expect(VIDEOS.every((v) => /^[\w-]{11}$/.test(v[0]))).toBe(true);
    expect(Math.round(VIDEOS.reduce((a, v) => a + v[3], 0) / 60)).toBe(21); expect(WEEKS.flatMap((w) => [w.sat, w.sun]).filter(Boolean).length).toBe(30);
  });
  it("dates and the week to open", () => {
    expect([satOf(1), satOf(17)]).toEqual(["2027-01-02", "2027-04-24"]);
    expect(["2026-12-27", "2027-01-03", "2027-01-04", "2027-02-14", "2027-06-01"].map(weekFor)).toEqual([1, 1, 2, 7, 17]);
    expect([1, 5, 7].map((n) => buildLevelWeek(n, "2027-01-01", none).dates)).toEqual(["2–3 Jan", "30–31 Jan", "14 Feb"]);
    expect(buildLevelWeek(7, "2027-01-01", none).blocks[0].title).toBe("No session");
  });
  it("the menu skips Ramadan Saturdays", () => {
    expect(["2026-12-27", "2027-01-02", "2027-01-03", "2027-02-13", "2027-05-01"].map(nextSession)).toEqual(["Next: Sat 2 Jan, 6:00–9:00 PM", "Today 6:00–9:00 PM", "Today 3:00–6:00 PM", "Next: Sun 14 Feb, 3:00–6:00 PM", "January to April is finished"]);
  });
  it("catch-up: only in the current week, at most five, everything in the last week", () => {
    const w1 = VIDEOS.slice(0, 4).map((v) => v[0]), t = new Set(w1.slice(0, 3));
    expect(lateVideos(2, "2027-01-05", t).map((l) => l.key)).toEqual([w1[3]]); expect(lateVideos(2, "2027-01-02", t)).toEqual([]); expect(lateVideos(3, "2027-01-05", t)).toEqual([]);
    expect(lateVideos(5, "2027-01-28", none)).toEqual([]); expect(lateVideos(17, "2027-04-24", none).length).toBe(65);
  });
  it("counts, and accepts only its own items", () => {
    const w1 = new Set([...VIDEOS.slice(0, 4).map((v) => v[0]), "r1"]); expect(levelStats(w1)).toMatchObject({ seen: 4, results: 1 }); expect(buildPlan(w1)[0].weeks[0].stat).toBe("Done");
    expect([isLevelItem("r17"), isLevelItem("b5"), isLevelItem("r18"), isLevelItem("a2"), isLevelItem("x")]).toEqual([true, true, false, false, false]);
  });
});
