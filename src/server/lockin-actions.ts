"use server";
/** LOCKIN.MODE actions. Work ticks change PIP's own tasks, so both places always agree. */
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import * as S from "@/db/schema";
import { atDubai, hhmm, isoDay } from "@/lib/dubai";
import { isLevelItem } from "@/lib/level";
import { isBiz, MEETING_STEPS } from "@/lib/lockin";
import { isUuid } from "@/lib/normalize";
import { requireAdmin } from "./auth";
import { createRecord, deleteRecord, updateRecord } from "./entities";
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

export async function tickLevel(item: string, done: boolean): Promise<Result> {
  await requireAdmin();
  if (!isLevelItem(item)) return fail("Unknown item");
  if (done) await db.insert(S.levelTicks).values({ item }).onConflictDoNothing();
  else await db.delete(S.levelTicks).where(eq(S.levelTicks.item, item));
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

type WorkForm = { day: string; from: number | null; to: number | null; biz: string; projectId: string; text: string; top: boolean; meet: boolean };
/** Checks the add/edit sheet. Returns a sentence to show, or the values to save. */
function readWork(v: WorkForm) {
  const text = String(v.text ?? "").trim().slice(0, 300), ok = (m: unknown, max: number) => m === null || (Number.isInteger(m) && (m as number) >= 0 && (m as number) <= max);
  if (!text) return "Write the task first";
  if (!isoDay(v.day)) return "Pick a day";
  if (!ok(v.from, 1439) || !ok(v.to, 1440)) return "Pick a time from the list";
  if (v.to !== null && v.from === null) return "Pick a start time too";
  if (v.from !== null && v.to !== null && v.to <= v.from) return "The end must be after the start";
  const at = (m: number | null) => (m === null ? null : atDubai(v.day, hhmm(m)));
  return { title: text, dueDate: v.day, startsAt: at(v.from), endsAt: at(v.to), projectId: isUuid(v.projectId) ? v.projectId : null, isMeeting: !!v.meet };
}

export async function addWork(v: WorkForm): Promise<Result> {
  await requireAdmin();
  const w = readWork(v);
  if (typeof w === "string") return fail(w);
  if (!isBiz(v.biz)) return fail("Pick a business");
  await createRecord("tasks", { ...w, biz: v.biz, priority: v.top ? "high" : "medium", status: "open" });
  fresh();
  return { ok: true };
}

/** Change a task from the day view. Only what was changed is written, so PIP's own details stay as they are. */
export async function editWork(id: string, v: WorkForm): Promise<Result> {
  await requireAdmin();
  const w = readWork(v);
  if (typeof w === "string") return fail(w);
  if (!isUuid(id)) return fail("Unknown task");
  const [t] = await db.select().from(S.tasks).where(eq(S.tasks.id, id));
  if (!t) return fail("Task not found");
  const { projectId, ...rest } = w, wasTop = ["high", "urgent"].includes(t.priority);
  await updateRecord("tasks", id, { ...rest, ...(projectId === t.projectId ? {} : { projectId }), ...(isBiz(v.biz) ? { biz: v.biz } : {}), ...(wasTop !== !!v.top ? { priority: v.top ? "high" : "medium" } : {}) });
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
