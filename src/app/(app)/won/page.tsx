import Link from "next/link";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { todayDubai } from "@/lib/dubai";
import { wonForDeals } from "@/server/won";
import { Badge, Card, Demo, Empty, Flash, PageHead, fmtDate, fmtMoney } from "@/components/ui";

export const metadata = { title: "Live project management" };

/** Every won project in one place. Each opens its scope of work, project and account management. */
export default async function LiveProjects({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams; const today = todayDubai();
  const deals = (await db.execute(sql`select id from opportunities where commercial_status = 'won'`)).rows as { id: string }[];
  const next = await wonForDeals(deals.map((d) => d.id), today); // also creates the page for any won deal that lacks one
  const rows = (await db.execute(sql`select w.id, w.opportunity_id, coalesce(p.name, w.name) as name, w.won_at, coalesce(w.contract_value, o.estimated_value) as value, w.is_demo, p.city,
      (select string_agg(regexp_replace(v.name, '\\s*\\(.*\\)\\s*$', ''), ' / ' order by v.sort_order) from project_ventures pv join ventures v on v.id = pv.venture_id where pv.project_id = w.project_id) as ventures,
      (select count(*) from won_items i where i.won_project_id = w.id)::int as items, (select count(*) from won_items i where i.won_project_id = w.id and i.issue <> 'none')::int as flagged,
      (select count(*) from won_milestones m where m.won_project_id = w.id and m.done)::int as done, (select count(*) from won_milestones m where m.won_project_id = w.id)::int as steps
    from won_projects w join opportunities o on o.id = w.opportunity_id left join projects p on p.id = w.project_id where o.commercial_status = 'won' order by w.won_at desc`)).rows as any[];
  return (<>
    <PageHead title="Live projects" sub="Projects you have won. Open one for its scope of work, payment milestones and account log." actions={<Link className="btn primary" href="/projects/new">Add a project</Link>} />
    <Flash sp={sp} />
    <Card tight>{rows.length ? <div className="lp-list">{rows.map((r) => { const up = next.get(r.opportunity_id)?.upcoming ?? []; return (
      <Link key={r.id} href={`/won/${r.id}`} className="lp-row">
        <div><span className="onair live"><i />Live</span></div>
        <div><b className="pl-title">{r.name}</b> <Demo on={r.is_demo} /><div className="pl-meta"><span>{r.city ?? "Location unknown"}</span>·<span>Won {fmtDate(r.won_at)}</span>{r.ventures ? <Badge tone="outline">{r.ventures}</Badge> : null}</div></div>
        <div><small>Contract</small>{r.value ? fmtMoney(r.value) : <span className="faint">Not set</span>}</div>
        <div><small>Milestones</small>{r.done} of {r.steps} done</div>
        <div><small>Scope</small>{r.items ? <>{r.items} item{r.items === 1 ? "" : "s"}{r.flagged ? <span style={{ color: "var(--bad)" }}> · {r.flagged} flagged</span> : null}</> : <span className="faint">Empty</span>}</div>
        <div><small>Next</small>{up[0] ? <span style={up[0].late ? { color: "var(--bad)" } : undefined}>{up[0].title}{up[0].due ? ` · ${fmtDate(up[0].due)}` : ""}</span> : <span className="faint">Nothing open</span>}</div>
      </Link>); })}</div> : <Empty title="No Live projects yet">Mark a project as Won in the CRM, or add one that is already Live.</Empty>}</Card>
  </>);
}
