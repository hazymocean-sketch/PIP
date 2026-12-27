"use server";
/** LOCKIN.MODE actions. Work ticks change PIP's own tasks, so both places always agree. */
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import * as S from "@/db/schema";
import { atDubai, hhmm, isoDay } from "@/lib/dubai";
import { isBiz, MEETING_STEPS, workSlots } from "@/lib/lockin";
import { isUuid } from "@/lib/normalize";
import { requireAdmin } from "./auth";
import { createRecord, deleteRecord } from "./entities";
import { sendPush } from "./lockin-push";

type Result = { ok: true } | { ok: false; error: string };
const fresh = () => { for (const x of ["/", "/agenda", "/tasks", "/opportunities"]) revalidatePath(x); revalidatePath("/lockin", "layout"); };
const fail = (error: string): Result => ({ ok: false, error });

export async function tickWork(kind: "task" | "meeting", id: string, done: boolean): Promise<Result> {
  await requireAdmin();
  if (!isUuid(id)) return fail("Unknown task");
  if (kind === "meeting") await db.update(S.meetings).set({ status: done ? "done" : "scheduled", updatedAt: new Date() }).where(eq(S.meetings.id, id));
  else await db.update(S.tasks).set({ status: done ? "done" : "open", completedAt: done ? new Date() : null, updatedAt: new Date() }).where(eq(S.tasks.id, id));
  fresh();
  return { ok: true };
}

export async function tickRoutine(day: string, item: string, done: boolean): Promise<Result> {
  await requireAdmin();
  if (!isoDay(day) || !/^[a-z]{2,20}$/.test(item)) return fail("Unknown item");
  if (done) await db.insert(S.lockinTicks).values({ day, item }).onConflictDoNothing();
  else await db.delete(S.lockinTicks).where(and(eq(S.lockinTicks.day, day), eq(S.lockinTicks.item, item)));
  revalidatePath("/lockin", "layout");
  return { ok: true };
}

/** Completed also ticks the task, as LOCKIN.MODE always did. */
export async function setMeetingStep(id: string, step: string): Promise<Result> {
  await requireAdmin();
  if (!isUuid(id) || !MEETING_STEPS.some(([k]) => k === step)) return fail("Unknown status");
  const [t] = await db.select().from(S.tasks).where(eq(S.tasks.id, id));
  if (!t) return fail("Task not found");
  const tick = step === "completed" ? { status: "done", completedAt: t.completedAt ?? new Date() } : t.meetingStatus === "completed" ? { status: "open", completedAt: null } : {};
  await db.update(S.tasks).set({ meetingStatus: step || null, isMeeting: true, ...tick, updatedAt: new Date() }).where(eq(S.tasks.id, id));
  fresh();
  return { ok: true };
}

export async function addWork(v: { day: string; at: number | null; biz: string; projectId: string; text: string; top: boolean; meet: boolean }): Promise<Result> {
  await requireAdmin();
  const text = String(v.text ?? "").trim().slice(0, 300);
  if (!text) return fail("Write the task first");
  if (!isoDay(v.day) || !isBiz(v.biz)) return fail("Pick a day and a business");
  const slot = v.at === null ? null : workSlots(v.day).find((s) => s.a === v.at);
  if (v.at !== null && !slot) return fail("That time is not a work block on this day");
  await createRecord("tasks", { title: text, dueDate: v.day, startsAt: slot ? atDubai(v.day, hhmm(slot.a)) : null, biz: v.biz, projectId: isUuid(v.projectId) ? v.projectId : null,
    priority: v.top ? "high" : "medium", isMeeting: !!v.meet, status: "open" });
  fresh();
  return { ok: true };
}

/** Only tasks added here (or moved from the old app) can be removed here; a copy stays in the audit log. */
export async function removeWork(id: string): Promise<Result> {
  await requireAdmin();
  if (!isUuid(id)) return fail("Unknown task");
  const [t] = await db.select({ biz: S.tasks.biz }).from(S.tasks).where(eq(S.tasks.id, id));
  if (!t?.biz) return fail("Remove this one in PIP");
  await deleteRecord("tasks", id);
  fresh();
  return { ok: true };
}

export async function savePush(sub: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }): Promise<Result> {
  await requireAdmin();
  const { endpoint, keys } = sub ?? {};
  if (!endpoint || !/^https:\/\/[^\s]{10,1000}$/.test(endpoint) || !keys?.p256dh || !keys.auth) return fail("This phone did not give a usable address");
  await db.insert(S.pushSubscriptions).values({ endpoint, p256dh: keys.p256dh, auth: keys.auth }).onConflictDoUpdate({ target: S.pushSubscriptions.endpoint, set: { p256dh: keys.p256dh, auth: keys.auth } });
  const r = await sendPush("LOCKIN.MODE", "Reminders are on. You get the morning brief and the late-afternoon follow-ups.", "/lockin/agenda");
  return r.sent ? { ok: true } : fail("Saved, but the test message did not go through");
}
