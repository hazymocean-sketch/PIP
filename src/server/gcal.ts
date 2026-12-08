/**
 * Google Calendar → Tasks sync.
 *
 * Reads the calendar's private iCal feed (env GCAL_ICS_URL, server-side only)
 * and creates one PIP task per new event. One-way and insert-only: existing
 * tasks are never updated or deleted, and each event is imported at most once
 * (keyed by tasks.external_id = "gcal:<uid>[:<recurrence-id>]").
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { appSettings, tasks } from "@/db/schema";

export const GCAL_STATE_KEY = "gcal_sync";
const TZ_OFFSET_MIN = 4 * 60; // Asia/Dubai, no DST
const PAST_DAYS = 7;
const FUTURE_DAYS = 60;
const PAGE_LOAD_THROTTLE_MS = 10 * 60 * 1000;

export type CalEvent = { uid: string; summary: string; description: string | null; date: string; time: string | null; endTime: string | null; recurring: boolean };

function unescape(v: string) {
  return v.replace(/\\n/gi, "\n").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\").trim();
}

/** Parses an iCal DTSTART/DTEND value to a local (Dubai) date and HH:MM time. */
function parseDt(params: string, value: string): { date: string; time: string | null } | null {
  const v = value.trim();
  if (/VALUE=DATE(?!-)/i.test(params) || /^\d{8}$/.test(v)) {
    const m = v.match(/^(\d{4})(\d{2})(\d{2})/);
    return m ? { date: `${m[1]}-${m[2]}-${m[3]}`, time: null } : null;
  }
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z?)$/);
  if (!m) return null;
  if (m[7] === "Z") {
    const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    const local = new Date(utc + TZ_OFFSET_MIN * 60000).toISOString();
    return { date: local.slice(0, 10), time: local.slice(11, 16) };
  }
  // TZID=... or floating time: treat as wall-clock time (Google uses the calendar's zone, Asia/Dubai)
  return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` };
}

/** Minimal RFC 5545 parser for VEVENTs (no recurrence expansion; recurring series are flagged). */
export function parseIcs(text: string): CalEvent[] {
  const lines = text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const out: CalEvent[] = [];
  let cur: Record<string, { params: string; value: string }> | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") { cur = {}; continue; }
    if (line === "END:VEVENT") {
      if (cur?.UID && cur.DTSTART && (cur.STATUS?.value ?? "").toUpperCase() !== "CANCELLED") {
        const start = parseDt(cur.DTSTART.params, cur.DTSTART.value);
        const end = cur.DTEND ? parseDt(cur.DTEND.params, cur.DTEND.value) : null;
        const rid = cur["RECURRENCE-ID"]?.value;
        if (start) out.push({
          uid: rid ? `${cur.UID.value}:${rid}` : cur.UID.value,
          summary: unescape(cur.SUMMARY?.value ?? "(untitled event)"),
          description: cur.DESCRIPTION ? unescape(cur.DESCRIPTION.value) || null : null,
          date: start.date, time: start.time, endTime: end?.time ?? null,
          recurring: !!cur.RRULE,
        });
      }
      cur = null; continue;
    }
    if (!cur) continue;
    const i = line.indexOf(":");
    if (i < 0) continue;
    const [name, ...params] = line.slice(0, i).split(";");
    cur[name.toUpperCase()] = { params: params.join(";"), value: line.slice(i + 1) };
  }
  return out;
}

/** Events worth importing: single (non-recurring) events within the sync window. */
export function selectImportable(events: CalEvent[], now = new Date()): CalEvent[] {
  const day = (offset: number) => new Date(now.getTime() + TZ_OFFSET_MIN * 60000 + offset * 86400000).toISOString().slice(0, 10);
  const from = day(-PAST_DAYS), to = day(FUTURE_DAYS);
  return events.filter((e) => !e.recurring && e.date >= from && e.date <= to);
}

export function toTaskRow(e: CalEvent) {
  return {
    title: e.summary.slice(0, 300),
    description: e.description,
    dueDate: e.date,
    notes: e.time ? `Calendar time: ${e.time}${e.endTime ? `–${e.endTime}` : ""} (Dubai)` : "From Google Calendar (all day)",
    priority: "medium",
    status: "open",
    externalId: `gcal:${e.uid}`,
  };
}

export type SyncState = { at: string; created: number; error?: string };

async function saveState(state: SyncState) {
  await db.insert(appSettings).values({ key: GCAL_STATE_KEY, value: state })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: state, updatedAt: new Date() } });
}

export async function getSyncState(): Promise<SyncState | null> {
  const r = await db.execute(sql`select value from app_settings where key = ${GCAL_STATE_KEY}`);
  return (r.rows[0]?.value as SyncState | undefined) ?? null;
}

export function isConfigured() { return !!process.env.GCAL_ICS_URL?.trim(); }

/** Runs the sync. With throttle=true it skips if a sync ran in the last 10 minutes. */
export async function syncCalendar(opts: { throttle?: boolean } = {}): Promise<SyncState | null> {
  const url = process.env.GCAL_ICS_URL?.trim();
  if (!url) return null;
  if (opts.throttle) {
    const last = await getSyncState();
    if (last && Date.now() - new Date(last.at).getTime() < PAGE_LOAD_THROTTLE_MS) return last;
  }
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Calendar feed returned HTTP ${res.status}`);
    const rows = selectImportable(parseIcs(await res.text())).map(toTaskRow);
    let created = 0;
    if (rows.length) {
      const inserted = await db.insert(tasks).values(rows).onConflictDoNothing({ target: tasks.externalId }).returning({ id: tasks.id });
      created = inserted.length;
    }
    const state = { at: new Date().toISOString(), created };
    await saveState(state);
    return state;
  } catch (e) {
    // Never include the feed URL in messages or logs
    const state = { at: new Date().toISOString(), created: 0, error: e instanceof Error ? e.message.replace(url, "[feed]") : "Sync failed" };
    await saveState(state).catch(() => {});
    return state;
  }
}
