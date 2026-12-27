import { todayDubai } from "@/lib/dubai";
import { LAST, weekFor } from "@/lib/level";
import { loadLevelTicks } from "@/server/lockin";
import { LockinLevel } from "@/components/lockin-level";

export const metadata = { title: "LEVEL.MODE" };

export default async function Level({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams, today = todayDubai(), now = weekFor(today), w = /^\d{1,2}$/.test(sp.w ?? "") ? Number(sp.w) : now;
  return <LockinLevel week={Math.min(LAST, Math.max(1, w))} now={now} plan={sp.view === "plan"} ticks={await loadLevelTicks()} today={today} />;
}
