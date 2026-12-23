import Link from "next/link";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireAdmin } from "@/server/auth";
import { completeTask } from "@/server/actions";
import { refOptions } from "@/server/entities";
import { stateSql, taskDaySql } from "@/server/project-state";
import { addDays, label, startUtc, timeOf, todayDubai } from "@/lib/dubai";
import { AddButton, AgendaDialog } from "@/components/agenda-form";
import { Flash, fmtDate } from "@/components/ui";
import { Icon } from "@/components/icons";

export const metadata = { title: "Dashboard" };

type Row = { id: string; kind: "task" | "meeting"; title: string; rel: string | null; day: string; due: string; starts_at: string | null; ends_at: string | null };

/** Top: the numbers. Bottom: what to do today (same list as the Agenda) and what is coming tomorrow. */
export default async function Dashboard({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const user = await requireAdmin();
  const first = user.name && user.name !== "Administrator" ? user.name.split(" ")[0] : null;
  const today = todayDubai(), tomorrow = addDays(today, 1);
  const hour = Number(timeOf(new Date()).slice(0, 2));
  const greeting = hour < 5 ? "Working late" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const day = taskDaySql();
  const [kR, tR, mR, projects] = await Promise.all([
    db.execute(sql`with s as (select p.id, ${stateSql} as state from projects p)
      select (select count(*) from s where state = 'pursue')::int as pursue, (select count(*) from s where state = 'live')::int as live, (select count(*) from s where state = 'stock')::int as stock,
        (select coalesce(sum(estimated_value), 0) from opportunities where commercial_status not in ('won','lost','on_hold'))::float as pipeline,
        (select coalesce(sum(coalesce(w.contract_value, o.estimated_value)), 0) from opportunities o left join won_projects w on w.opportunity_id = o.id where o.commercial_status = 'won')::float as live_value,
        (select count(*) from discoveries where status in ('new','needs_verification'))::int as review`),
    db.execute(sql`select t.id, 'task' as kind, t.title, coalesce(p.name, o.title) as rel, ${day}::text as day, t.due_date::text as due, t.starts_at, t.ends_at from tasks t
      left join projects p on p.id = t.project_id left join opportunities o on o.id = t.opportunity_id
      where t.status in ('open','in_progress','waiting') and ${day} between ${today}::date and ${tomorrow}::date`),
    db.execute(sql`select m.id, 'meeting' as kind, m.title, coalesce(p.name, o.title, c.name) as rel, m.starts_at, m.ends_at from meetings m
      left join projects p on p.id = m.project_id left join opportunities o on o.id = m.opportunity_id left join companies c on c.id = m.company_id
      where m.status <> 'cancelled' and m.starts_at >= ${startUtc(today).toISOString()} and m.starts_at < ${startUtc(addDays(tomorrow, 1)).toISOString()}`),
    refOptions("projects"),
  ]);
  const k = kR.rows[0] as Record<string, number>;
  const items: Row[] = [...(tR.rows as Row[]), ...(mR.rows as Row[]).map((m) => { const d = new Date(new Date(m.starts_at!).getTime() + 4 * 3600_000).toISOString().slice(0, 10); return { ...m, day: d, due: d }; })];
  const time = (r: Row) => (r.starts_at && r.due >= r.day ? timeOf(new Date(r.starts_at)) : null);
  const late = (r: Row) => r.kind === "task" && r.due < r.day;
  const key = (r: Row) => `${late(r) ? 0 : time(r) ? 1 : 2}${late(r) ? r.due : time(r) ?? ""}${r.title}`;
  const of = (d: string) => items.filter((i) => i.day === d).sort((a, b) => key(a).localeCompare(key(b)));
  const now = of(today), next = of(tomorrow);

  const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n)));
  const stats = [
    { l: "Pursuing", v: k.pursue, s: "projects", href: "/projects", c: "pursue" }, { l: "Pipeline value", v: k.pipeline ? short(k.pipeline) : "–", s: "AED, being pursued", href: "/opportunities", c: "" },
    { l: "Live", v: k.live, s: "won projects", href: "/won", c: "live" }, { l: "Live value", v: k.live_value ? short(k.live_value) : "–", s: "AED, under contract", href: "/won", c: "" },
    { l: "Stock", v: k.stock, s: "saved for later", href: "/projects?list=stock", c: "" }, { l: "To review", v: k.review, s: "in Discover", href: "/discoveries", c: "" },
  ];
  const Line = ({ r, tick }: { r: Row; tick?: boolean }) => {
    const t = time(r), end = t && r.ends_at ? timeOf(new Date(r.ends_at)) : null;
    return (
      <li className={`dash-i ${r.kind}`}>
        {tick && r.kind === "task" ? <form action={completeTask.bind(null, r.id, "/")}><button className="dash-tick" type="submit" title="Mark done" aria-label={`Mark “${r.title}” done`} /></form> : <Icon name={r.kind === "meeting" ? "agenda" : "check"} className="dash-ic" />}
        <Link href={`/${r.kind}s/${r.id}/edit?back=/`}><b>{r.title}</b>{r.rel ? <small>{r.rel}</small> : null}</Link>
        {late(r) ? <span className="late-tag" title={`Was due ${fmtDate(r.due)}`}>Overdue</span> : t ? <span className="dash-t">{t}{end ? `–${end === "00:00" ? "24:00" : end}` : ""}</span> : null}
      </li>);
  };

  return (
    <div className="dash">
      <div className="dash-head">
        <div><div className="crumbs">{label(today, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</div>
          <h1>{greeting}{first ? `, ${first}` : ""}.</h1></div>
        <Link className="btn primary" href="/projects/new"><Icon name="plus" />New project</Link>
      </div>
      <Flash sp={sp} />
      <AgendaDialog projects={projects} back="/" />
      <div className="dash-stats">{stats.map((x) => <Link key={x.l} href={x.href} className={`card dash-stat ${x.c}`}><span className="l">{x.l}</span><span className="v">{x.v}</span><span className="s">{x.s}</span></Link>)}</div>
      <div className="dash-act">
        <section className="card" aria-labelledby="dash-today">
          <div className="dash-h"><h2 id="dash-today">Today</h2><span className="muted small">{now.length ? `${now.length} to do` : ""}</span><span className="spacer" />
            <AddButton kind="task" date={today} className="btn sm">+ Task</AddButton><AddButton kind="meeting" date={today} className="btn sm">+ Meeting</AddButton><Link className="btn sm ghost" href={`/agenda?view=day&d=${today}`}>Agenda</Link></div>
          {now.length ? <ul className="dash-list">{now.map((r) => <Line key={r.id} r={r} tick />)}</ul> : <p className="dash-none">Nothing left for today.</p>}
        </section>
        <section className="card" aria-labelledby="dash-next">
          <div className="dash-h"><h2 id="dash-next">Tomorrow</h2><span className="muted small">{label(tomorrow, { weekday: "long", day: "numeric", month: "short" })}</span><span className="spacer" /><AddButton kind="task" date={tomorrow} className="btn sm">+ Add</AddButton></div>
          {next.length ? <ul className="dash-list">{next.map((r) => <Line key={r.id} r={r} />)}</ul> : <p className="dash-none">Nothing planned yet.</p>}
        </section>
      </div>
    </div>
  );
}
