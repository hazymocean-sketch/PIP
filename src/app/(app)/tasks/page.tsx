import Link from "next/link";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { completeTask, reopenTask, syncCalendarAction } from "@/server/actions";
import { isConfigured, syncCalendar } from "@/server/gcal";
import { Badge, Card, Demo, Empty, Flash, PageHead, SectionTabs, Tabs, fmtDate } from "@/components/ui";
import { todayDubai } from "@/lib/dubai";
import { Icon } from "@/components/icons";

export const metadata = { title: "Tasks & Follow-ups" };
export default async function Tasks({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const cal = isConfigured() ? await syncCalendar({ throttle: true }) : null;
  const today = todayDubai();
  const view = sp.view ?? "open";
  const where = view === "overdue" ? sql`t.due_date < ${today}::date and t.status in ('open','in_progress','waiting')`
    : view === "week" ? sql`t.due_date <= ${today}::date + 7 and t.status in ('open','in_progress','waiting')`
    : view === "done" ? sql`t.status in ('done','cancelled')` : view === "all" ? sql`true` : sql`t.status in ('open','in_progress','waiting')`;
  const rows = (await db.execute(sql`select t.*, p.name as project, o.title as opp, c.name as company, k.full_name as contact, a.name as agent from tasks t
    left join projects p on p.id = t.project_id left join opportunities o on o.id = t.opportunity_id left join companies c on c.id = t.company_id
    left join contacts k on k.id = t.contact_id left join agents a on a.id = t.created_by_agent_id
    where ${where} order by (t.due_date is null), t.due_date, case t.priority when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 else 3 end limit 500`)).rows as any[];
  const counts = (await db.execute(sql`select count(*) filter (where due_date < ${today}::date and status in ('open','in_progress','waiting'))::int as overdue,
    count(*) filter (where status in ('open','in_progress','waiting'))::int as open from tasks`)).rows[0] as any;
  return (<>
    <PageHead title="Agenda" sub="Your tasks and follow-ups, plus the log of meetings, calls and site visits. Tasks created by agents or workflows are tagged." actions={<>{cal ? <form action={syncCalendarAction} style={{ display: "inline" }}><button className="btn">Sync calendar</button></form> : null} <Link className="btn primary" href="/tasks/new?back=/tasks"><Icon name="plus" />New task</Link></>} />
    {cal ? <p className="small faint" style={{ margin: "0 0 8px" }}>{cal.error ? <span style={{ color: "var(--red)" }}>Calendar sync failed: {cal.error}</span> : <>Google Calendar last synced {new Date(cal.at).toLocaleString("en-GB", { timeZone: "Asia/Dubai", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}{cal.created ? `, ${cal.created} new` : ""}</>}</p> : null}
    <SectionTabs section="agenda" active="Tasks & follow-ups" />
    <Flash sp={sp} />
    <Tabs active={{ open: "Open", overdue: "Overdue", week: "Due in 7 days", done: "Done", all: "All" }[view] ?? "Open"} items={[
      { href: "/tasks", label: "Open", count: counts.open }, { href: "/tasks?view=overdue", label: "Overdue", count: counts.overdue },
      { href: "/tasks?view=week", label: "Due in 7 days" }, { href: "/tasks?view=done", label: "Done" }, { href: "/tasks?view=all", label: "All" }]} />
    <Card tight>{rows.length ? <div className="table-wrap"><table className="t"><thead><tr><th style={{ width: 40 }}></th><th>Task</th><th>Project</th><th>Due</th></tr></thead><tbody>
      {rows.map((t) => { const closed = ["done", "cancelled"].includes(t.status); const here = `/tasks${view !== "open" ? `?view=${view}` : ""}`; const late = !closed && t.due_date && t.due_date < today; return <tr key={t.id} className={closed ? "t-done" : ""}>
        <td><form action={(closed ? reopenTask : completeTask).bind(null, t.id, here)}><button className={`cal-tick${closed ? " on" : ""}`} title={closed ? "Reopen" : "Mark done"} aria-label={closed ? `Reopen “${t.title}”` : `Mark “${t.title}” done`} /></form></td>
        <td><Link className="title" href={`/tasks/${t.id}/edit?back=${encodeURIComponent(here)}`}>{t.title}</Link>{late ? <> <span className="late-tag">Overdue</span></> : null} <Demo on={t.is_demo} />{t.agent ? <> <Badge tone="info">{t.agent.replace(" Agent", "")}</Badge></> : null}{t.workflow_run_id ? <> <Badge tone="info">workflow</Badge></> : null}</td>
        <td className="small">{[t.project && <Link key="p" className="link" href={`/projects/${t.project_id}`}>{t.project}</Link>, !t.project && t.opp && <Link key="o" className="link" href={`/opportunities/${t.opportunity_id}`}>{t.opp}</Link>, t.company, t.contact].filter(Boolean).map((x, i) => <span key={i}>{i ? " · " : ""}{x}</span>)}</td>
        <td className="nowrap small" style={{ color: late ? "var(--bad)" : undefined }}>{fmtDate(t.due_date) ?? <span className="faint">—</span>}</td></tr>; })}
    </tbody></table></div> : <Empty title="Nothing here" action={<Link className="btn primary" href="/tasks/new?back=/tasks"><Icon name="plus" />Add task</Link>} />}</Card>
  </>);
}
