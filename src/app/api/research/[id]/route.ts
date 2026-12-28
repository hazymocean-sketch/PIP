export const maxDuration = 300; // the budget below, plus one AI call that may take up to 90 s
import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/server/auth";
import { isUuid } from "@/lib/normalize";
import { advanceLookup, checkForNew, checkMore, retryLookup, saveLookupResult } from "@/server/lookup";

/** One search: carry it forward, look for new projects, check more, try again, or save a result as a project. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return NextResponse.json({ error: "Your session expired. Sign in again." }, { status: 401 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Bad id" }, { status: 400 });
  const b = await req.json().catch(() => ({}));
  try {
    switch (b.do) {
      case "step": return NextResponse.json(await advanceLookup(id, Date.now() + 20_000)); // short steps, so the page can show progress
      case "new": return NextResponse.json({ ok: await checkForNew(id) });
      case "more": return NextResponse.json({ ok: await checkMore(id) });
      case "retry": return NextResponse.json({ ok: await retryLookup(id) });
      case "save": { const r = typeof b.key === "string" ? await saveLookupResult(id, b.key) : null; return r ? NextResponse.json(r) : NextResponse.json({ error: "This project is no longer in the list." }, { status: 404 }); }
      default: return NextResponse.json({ error: "Bad request" }, { status: 400 });
    }
  } catch (e) { console.error(e); return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 }); }
}
