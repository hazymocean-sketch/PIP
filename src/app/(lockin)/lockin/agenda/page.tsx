import { addDays, addMonths, hourOf, isoDay, label, todayDubai, weekStart } from "@/lib/dubai";
import { followUpNudge, morningBrief } from "@/lib/lockin";
import { refOptions } from "@/server/entities";
import { loadMonth, loadWeek } from "@/server/lockin";
import { LockinAgenda, LockinHead, LockinMonth } from "@/components/lockin-agenda";

export const metadata = { title: "Agenda" };

export default async function LockinAgendaPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams, today = todayDubai(), day = isoDay(sp.d) ?? today;
  if (sp.view === "month") {
    const ym = day.slice(0, 7), m = await loadMonth(ym);
    const all = Object.values(m.days).reduce((a, d) => ({ done: a.done + d.done, total: a.total + d.total }), { done: 0, total: 0 });
    return (<>
      <LockinHead view="month" day={day} eyebrow={label(m.first, { month: "long", year: "numeric" })} title={label(m.first, { month: "long", year: "numeric" })} prev={addMonths(day, -1)} next={addMonths(day, 1)} now={ym !== today.slice(0, 7) ? today : null} stats={all} />
      <LockinMonth {...m} today={today} />
    </>);
  }
  const mon = weekStart(day), w = await loadWeek(mon), here = w.days.includes(today);
  // Until 4 PM the morning brief, then the follow-up nudge (Monday to Saturday)
  const nudge = here && hourOf(new Date()) >= 16 && today !== w.days[6] ? followUpNudge(today, w.items) : null;
  const brief = here && !nudge ? morningBrief(today, w.items, new Set(w.ticks), w.prayers[today]) : null;
  return <LockinAgenda key={mon} {...w} today={today} start={day} message={nudge ?? brief} projects={await refOptions("projects")}
    eyebrow={`${label(mon, { day: "numeric", month: "short" })} – ${label(w.days[6], { day: "numeric", month: "short", year: "numeric" })}`} title={`Week of ${label(mon, { day: "numeric", month: "long" })}`} prev={addDays(mon, -7)} next={addDays(mon, 7)} />;
}
