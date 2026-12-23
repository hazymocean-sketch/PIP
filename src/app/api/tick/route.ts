import { NextResponse } from "next/server";
import { currentUser } from "@/server/auth";
import { tick, workDue } from "@/server/workflows/engine";

export const maxDuration = 300;

/** Backup for the timer: while you have PIP open it runs anything that is due. Uses your login, so no secret is needed. */
export async function POST() {
  if (!(await currentUser())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await workDue())) return NextResponse.json({ idle: true });
  return NextResponse.json(await tick(new Date(), "app"));
}
