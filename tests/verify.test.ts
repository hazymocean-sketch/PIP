import { describe, expect, it } from "vitest";
import { isCopy, isOfficial, isStale, labelFor, pageDate, parsePeriod, quoteHolds, resolve, sameValue, settleOpening, type Claim, type Page } from "@/server/verify";

const now = new Date("2026-12-27T10:00:00Z");
const pg = (url: string, date: string | null, text = "", title = "t"): Page => ({ url, date, text, title });

describe("quotes", () => {
  const p = pg("https://a.com", null, "ALEC Engineering & Contracting LLC won the job. The tower is 51% complete and opens in Q2 2028. It cost AED 1,800 million.");
  const c = (f: Claim["f"], v: string, q: string) => quoteHolds({ f, v, p: 0, q }, p);
  it("must be on the page and contain the fact", () => {
    expect(c("main_contractor", "ALEC Engineering and Contracting", "ALEC Engineering & Contracting LLC won the job")).toBe(true);
    expect(c("main_contractor", "ALEC", "ALEC was chosen as contractor")).toBe(false); expect(c("developer", "Nakheel", "The tower is 51% complete")).toBe(false);
    expect(c("construction_pct", "51", "The tower is 51% complete")).toBe(true); expect(c("construction_pct", "68", "The tower is 51% complete")).toBe(false);
    expect(c("opening", "Q2 2028", "opens in Q2 2028")).toBe(true); expect(c("opening", "2029", "opens in Q2 2028")).toBe(false); expect(c("value", "AED 1.8 billion", "It cost AED 1,800 million")).toBe(false); expect(c("value", "AED 1,800 million", "It cost AED 1,800 million")).toBe(true);
  });
  it("a place name is not enough to match a company", () => { expect(quoteHolds({ f: "developer", v: "Dubai Holding", p: 0, q: "a new tower in Dubai" }, pg("https://a.com", null, "a new tower in Dubai"))).toBe(false); expect(sameValue("developer", "Dubai Holding", "Dubai Properties")).toBe(false); });
  it("the same company under two names is not a conflict", () => { expect(sameValue("main_contractor", "CSCEC ME", "China State Construction Engineering Corporation Middle East")).toBe(true); expect(sameValue("main_contractor", "ALEC", "ALEC Engineering & Contracting LLC")).toBe(true); });
});

describe("dates", () => {
  it("reads the ways dates are written", () => {
    expect(parsePeriod("Second half of 2027")).toMatchObject({ start: "2027-07-01", end: "2027-12-31" }); expect(parsePeriod("Q3 2030")).toMatchObject({ end: "2030-09-30", precision: "quarter" });
    expect(parsePeriod("Reopens 15 December 2026")).toMatchObject({ end: "2026-12-15", precision: "day" }); expect(parsePeriod("June 2028")).toMatchObject({ end: "2028-06-30", precision: "month" }); expect(parsePeriod("soon")).toBeNull();
  });
  it("page date: the result's own, then the address, then the top of the page; never the future", () => {
    expect(pageDate({ publishedAt: "Sat, 22 Nov 2026 10:00:00 GMT", url: "https://a.com" }, now)).toBe("2026-11-22"); expect(pageDate({ url: "https://skift.com/2026/11/16/mgm" }, now)).toBe("2026-11-16");
    expect(pageDate({ url: "https://a.com/x", text: "Dubai, 8 December 2026: The resort…" }, now)).toBe("2026-12-08"); expect(pageDate({ url: "https://a.com/x", text: "Opening 1 March 2028" }, now)).toBeNull();
  });
  it("evidence older than 6 months is flagged", () => { expect(isStale("2026-05-01", now)).toBe(true); expect(isStale("2026-10-01", now)).toBe(false); expect(isStale(null, now)).toBe(false); });
});

describe("sources", () => {
  const release = "Dubai United Arab Emirates Nakheel has awarded a contract worth over one billion dirhams for the construction of an exclusive residential tower on Palm Jumeirah to a leading contractor renowned for its landmark projects across the region and beyond";
  it("official accounts and sites", () => {
    expect(isOfficial("https://www.dubaiholding.com/en/x", ["Dubai Holding"])).toBe(true); expect(isOfficial("https://www.facebook.com/CSCECNews/posts/1", ["CSCEC"])).toBe(true); expect(isOfficial("https://mediaoffice.ae/en/news", [])).toBe(true);
    expect(isOfficial("https://www.instagram.com/p/abc", ["Emaar"])).toBe(false); expect(isOfficial("https://www.facebook.com/dubaibroker/posts/1", ["Dubai Holding"])).toBe(false); expect(isOfficial("https://www.linkedin.com/posts/rrs-international-development_x-activity-1", ["RRS International Development"])).toBe(true);
  });
  it("copies of one press release count once", () => {
    expect(isCopy(release, `Press release. ${release} (Editing by A)`)).toBe(true); expect(isCopy(release, "A totally different article about schools opening in Sharjah next year with new laboratories and sports halls for older pupils and staff")).toBe(false);
    expect(labelFor([pg("https://a.com", null, release), pg("https://b.com", null, release)], [])).toBe("partly_verified"); expect(labelFor([pg("https://a.com", null, release), pg("https://b.com", null, "Another writer visited the site")], [])).toBe("verified");
    expect(labelFor([pg("https://instagram.com/p/1", null), pg("https://facebook.com/groups/1", null)], [])).toBe("unverified");
  });
});

describe("conflicts", () => {
  const cl = (v: string, p: number, f: Claim["f"] = "opening"): Claim => ({ f, v, p, q: v });
  it("official first, then newest; the other date is shown", () => {
    const pages = [pg("https://news.com/a", "2026-10-01"), pg("https://www.rrsdevelopment.com/a", "2026-03-01"), pg("https://other.com/a", "2026-11-01")];
    const o = resolve([cl("early 2028", 0), cl("2027", 1), cl("early 2028", 2)], pages, ["RRS Development"]).opening![0]; expect(o).toMatchObject({ value: "2027", official: true }); expect(o.conflicts!.map((x) => x.value)).toEqual(["early 2028"]);
    expect(resolve([cl("early 2028", 0), cl("2027", 1)], pages, []).opening![0].value).toBe("early 2028");
  });
  it("“2028” and “Q2 2028” agree, and the exact one is shown", () => { const o = resolve([cl("2028", 0), cl("Q2 2028", 1)], [pg("https://a.com", "2026-11-01"), pg("https://b.com", "2026-01-01")], []).opening![0]; expect(o.value).toBe("Q2 2028"); expect(o.conflicts).toBeUndefined(); });
  it("a passed opening is refused unless a newer source shows a delay or a refurbishment", () => {
    const e = (value: string, date: string | null, conflicts?: any) => [{ value, date, quote: value, url: "https://a.com", source: "a.com", conflicts }];
    expect(settleOpening({ opening: e("June 2026", "2025-01-01") }, now)).toBeNull(); expect(settleOpening({ opening: e("2027", null) }, now)).toBeTruthy();
    expect(settleOpening({ opening: e("June 2026", "2025-01-01", [{ value: "September 2027", date: "2026-08-05", quote: "", url: "u", source: "s" }]) }, now)!.opening![0].value).toBe("September 2027");
    expect(settleOpening({ opening: e("March 2011", "2011-01-01"), stage: e("refurbishment", "2026-11-01") }, now)).not.toHaveProperty("opening"); expect(settleOpening({ opening: e("15 December 2026", "2026-12-08"), stage: e("refurbishment", "2026-12-08") }, now)).toBeNull();
  });
});
