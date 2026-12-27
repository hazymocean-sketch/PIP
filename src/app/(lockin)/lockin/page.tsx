import Link from "next/link";
import { label, todayDubai } from "@/lib/dubai";
import { dayKey, workStats } from "@/lib/lockin";
import { loadItems } from "@/server/lockin";
import { pushPublicKey } from "@/server/lockin-push";
import { LockinReminders } from "@/components/lockin-reminders";
import c from "@/components/lockin.module.css";

/** Next learning slot: Saturday 6–9 PM or Sunday 3–6 PM. */
function nextLearning(today: string) {
  const k = dayKey(today);
  return k === "sat" ? "Today 6:00–9:00 PM" : k === "sun" ? "Today 3:00–6:00 PM" : "Next: Saturday 6:00–9:00 PM";
}

export default async function LockinMenu() {
  const today = todayDubai();
  const [items, key] = await Promise.all([loadItems(today, today), pushPublicKey()]);
  const s = workStats(today, items);
  return (<>
    <header>
      <div className={c.top}><span className={c.eyebrow}>LOCKIN.MODE · Mohamed · {label(today, { weekday: "short", day: "numeric", month: "short", year: "numeric" }).replace(",", "")}</span><nav className={c.nav}><Link href="/" className={c.quiet}>← PIP</Link></nav></div>
      <h1>Choose your mode</h1>
    </header>
    <div className={c.modes}>
      <Link href="/lockin/agenda" className={c.mode}><b>Agenda</b><span>Work tasks from PIP, your routine and prayer times, day by day.</span><em>Today: {s.total ? `${s.done} of ${s.total} work tasks done` : "no work tasks yet"}</em></Link>
      <Link href="/lockin/level" className={c.mode}><b>LEVEL.MODE</b><span>Your 2027 learning plan.</span><em>{nextLearning(today)}</em></Link>
    </div>
    <LockinReminders publicKey={key} />
  </>);
}
