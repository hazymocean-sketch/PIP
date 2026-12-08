import { describe, expect, it } from "vitest";
import { parseIcs, selectImportable, toTaskRow } from "@/server/gcal";

const ics = [
  "BEGIN:VCALENDAR",
  "BEGIN:VEVENT",
  "UID:abc123@google.com",
  "DTSTART:20261211T070000Z",
  "DTEND:20261211T073000Z",
  "SUMMARY:V Residences: call Vipun to follow up\\, book meeting",
  "DESCRIPTION:Line one\\nLine two that is quite long and gets",
  "  folded",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:allday@google.com",
  "DTSTART;VALUE=DATE:20261214",
  "SUMMARY:V Residences: meeting with Vipun this week",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:series@google.com",
  "DTSTART;TZID=Asia/Dubai:20261210T090000",
  "RRULE:FREQ=WEEKLY",
  "SUMMARY:Old recurring block",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:far@google.com",
  "DTSTART;VALUE=DATE:20270601",
  "SUMMARY:Too far ahead",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:gone@google.com",
  "STATUS:CANCELLED",
  "DTSTART;VALUE=DATE:20261212",
  "SUMMARY:Cancelled",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

describe("Google Calendar iCal parsing", () => {
  const events = parseIcs(ics);
  it("parses events, unfolds lines, unescapes text and converts UTC to Dubai time", () => {
    const call = events.find((e) => e.uid === "abc123@google.com")!;
    expect(call.summary).toBe("V Residences: call Vipun to follow up, book meeting");
    expect(call.description).toBe("Line one\nLine two that is quite long and gets folded");
    expect(call).toMatchObject({ date: "2026-12-11", time: "11:00", endTime: "11:30", recurring: false });
    expect(events.find((e) => e.uid === "allday@google.com")).toMatchObject({ date: "2026-12-14", time: null });
    expect(events.some((e) => e.uid === "gone@google.com")).toBe(false);
  });
  it("imports only single events inside the window", () => {
    const picked = selectImportable(events, new Date("2026-12-09T08:00:00Z")).map((e) => e.uid);
    expect(picked).toEqual(["abc123@google.com", "allday@google.com"]);
  });
  it("builds a stable external id per event so re-syncs never duplicate", () => {
    const [a] = selectImportable(events, new Date("2026-12-09T08:00:00Z"));
    expect(toTaskRow(a).externalId).toBe("gcal:abc123@google.com");
    expect(toTaskRow(a).externalId).toBe(toTaskRow(parseIcs(ics)[0]).externalId);
    expect(toTaskRow(a)).toMatchObject({ dueDate: "2026-12-11", status: "open", notes: "Calendar time: 11:00–11:30 (Dubai)" });
  });
});
