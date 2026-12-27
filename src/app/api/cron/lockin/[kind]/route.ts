import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { claimReminder, reminderText } from "@/server/lockin";
import { sendPush } from "@/server/lockin-push";

/** Morning brief and afternoon nudge to the phone. Called by Vercel's timer with CRON_SECRET, like the main timer. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const secret = process.env.CRON_SECRET?.trim(), got = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  if (!secret || got.length !== secret.length || !timingSafeEqual(Buffer.from(got), Buffer.from(secret))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { kind } = await params;
  if (kind !== "brief" && kind !== "nudge") return NextResponse.json({ error: "Unknown reminder" }, { status: 404 });
  const text = await reminderText(kind);
  if (!text) return NextResponse.json({ ok: true, skipped: "nothing to say" });
  if (!(await claimReminder(kind))) return NextResponse.json({ ok: true, skipped: "already sent today" });
  return NextResponse.json({ ok: true, ...(await sendPush(kind === "brief" ? "Today" : "Follow-ups", text, "/lockin/agenda")) });
}
