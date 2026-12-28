import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/server/auth";
import * as C from "@/lib/constants";
import { SECTOR_QUERIES } from "@/server/research";
import { startLookup, type LookupWho } from "@/server/lookup";

/** Start a search by name. The work itself is done in steps by /api/research/[id]. */
export async function POST(req: NextRequest) {
  if (!(await currentUser())) return NextResponse.json({ error: "Your session expired. Sign in again." }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const name = typeof b.name === "string" ? b.name.replace(/["“”]/g, "").replace(/\s+/g, " ").trim().slice(0, 120) : "";
  if (name.length < 2) return NextResponse.json({ error: "Type a name first." }, { status: 400 });
  const pick = (v: unknown, list: string[]) => (typeof v === "string" && list.includes(v) && v ? v : null);
  const id = await startLookup({ name, who: (pick(b.who, C.LOOKUP_WHO.map((o) => o.value)) ?? "developer") as LookupWho,
    emirate: pick(b.emirate, C.LOOKUP_EMIRATES), sector: pick(b.sector, Object.keys(SECTOR_QUERIES)), handover: pick(b.handover, C.LOOKUP_HANDOVER.map((o) => o.value)) });
  return id ? NextResponse.json({ id }) : NextResponse.json({ error: "Web search or the AI is not connected. See Settings, Integrations." }, { status: 503 });
}
