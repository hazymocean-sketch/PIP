import { describe, expect, it, beforeAll, afterAll } from "vitest";
import http from "node:http";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import * as S from "@/db/schema";
import { syncCalendar } from "@/server/gcal";

const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10).replace(/-/g, "");
const feed = () => ["BEGIN:VCALENDAR",
  "BEGIN:VEVENT", "UID:e1@google.com", `DTSTART;VALUE=DATE:${day(1)}`, "SUMMARY:Call Vipun", "END:VEVENT",
  "BEGIN:VEVENT", "UID:e2@google.com", `DTSTART:${day(2)}T060000Z`, "SUMMARY:Share quotation", "END:VEVENT",
  "END:VCALENDAR"].join("\r\n");
let server: http.Server;
beforeAll(async () => {
  server = http.createServer((_q, r) => { r.setHeader("content-type", "text/calendar"); r.end(feed()); });
  await new Promise<void>((ok) => server.listen(0, ok));
  process.env.GCAL_ICS_URL = `http://127.0.0.1:${(server.address() as any).port}/basic.ics`;
});
afterAll(() => { server.close(); delete process.env.GCAL_ICS_URL; });

describe("Calendar sync against the database", () => {
  it("imports new events once, never duplicates, never touches existing tasks", async () => {
    const [mine] = await db.insert(S.tasks).values({ title: "Existing PIP task", status: "in_progress" }).returning();
    const first = await syncCalendar();
    expect(first).toMatchObject({ created: 2 });
    await db.update(S.tasks).set({ status: "done" }).where(sql`external_id = 'gcal:e1@google.com'`);
    const second = await syncCalendar();
    expect(second).toMatchObject({ created: 0 });
    const rows = (await db.execute(sql`select title, status, external_id from tasks where external_id like 'gcal:%' order by title`)).rows;
    expect(rows).toEqual([{ title: "Call Vipun", status: "done", external_id: "gcal:e1@google.com" },
      { title: "Share quotation", status: "open", external_id: "gcal:e2@google.com" }]);
    const again = (await db.execute(sql`select title, status from tasks where id = ${mine.id}`)).rows[0];
    expect(again).toEqual({ title: "Existing PIP task", status: "in_progress" });
    expect((await syncCalendar({ throttle: true }))?.at).toBe(second?.at); // throttled: no refetch
  });
});
