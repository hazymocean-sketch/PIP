import { NextResponse, type NextRequest } from "next/server";
export const maxDuration = 300; // daily tick may run several discovery searches back to back
import { timingSafeEqual } from "node:crypto";
import { db } from "@/db";
import { appSettings } from "@/db/schema";
import { tick } from "@/server/workflows/engine";

/** Scheduled automation tick. Protected by CRON_SECRET (Vercel Cron sends it as a Bearer token). */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  const got = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  if (!secret || got.length !== secret.length || !timingSafeEqual(Buffer.from(got), Buffer.from(secret))) {
    // Vercel's own timer was turned away: remember why, so Automation can show it (nothing is run)
    if (req.headers.get("user-agent")?.startsWith("vercel-cron")) {
      const value = { at: new Date().toISOString(), why: !secret ? "CRON_SECRET is not set in Vercel" : !got ? "Vercel sent no secret" : "the secret Vercel sent does not match CRON_SECRET" };
      await db.insert(appSettings).values({ key: "scheduler_refused", value }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } }).catch(() => null);
    }
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const result = await tick(new Date(), "timer");
  return NextResponse.json({ ok: true, ...result });
}
