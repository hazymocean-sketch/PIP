import Link from "next/link";
import { label, todayDubai } from "@/lib/dubai";
import { nextSession } from "@/lib/level";
import { workStats } from "@/lib/lockin";
import { loadItems } from "@/server/lockin";
import { pushPublicKey } from "@/server/lockin-push";
import { LockinReminders } from "@/components/lockin-reminders";
import c from "@/components/lockin.module.css";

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
      <Link href="/lockin/level" className={c.mode}><b>LEVEL.MODE</b><span>Your 2027 learning plan.</span><em>{nextSession(today)}</em></Link>
    </div>
    <LockinReminders publicKey={key} />
  </>);
}
