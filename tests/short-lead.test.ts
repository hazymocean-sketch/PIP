import { describe, expect, it } from "vitest";
import { parseCompletion, projectShortLead } from "@/lib/short-lead";

const today = new Date("2026-12-08T12:00:00Z");
describe("project short lead", () => {
  it("parses exact dates, not vague ones", () => {
    expect(parseCompletion("2027-01")).toBe(Date.UTC(2027, 1, 0));
    expect(parseCompletion("January 2027")).toBe(Date.UTC(2027, 1, 0));
    expect(parseCompletion("15 Feb 2027")).toBe(Date.UTC(2027, 1, 15));
    expect(parseCompletion("Q1 2027")).toBeNull();
    expect(parseCompletion("2027")).toBeNull();
  });
  it("flags discovery short-lead and near completions", () => {
    expect(projectShortLead({ fromDiscovery: true, discoveryReason: "Construction about 70% complete" }, today)).toEqual({ yes: true, reason: "Construction about 70% complete" });
    expect(projectShortLead({ expectedCompletion: "Feb 2027" }, today).yes).toBe(true);
    expect(projectShortLead({ expectedCompletion: "Dec 2027" }, today).yes).toBe(false);
    expect(projectShortLead({ expectedCompletion: "Q1 2027" }, today).yes).toBe(false);
    expect(projectShortLead({}, today).yes).toBe(false);
  });
});
