import Link from "next/link";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getAIProvider, getSearchProvider } from "@/server/ai/providers";
import { recentLookups } from "@/server/lookup";
import { ResearchAct, ResearchForm } from "@/components/research";
import { Card, Flash, PageHead, fmtDate } from "@/components/ui";

export const metadata = { title: "Research" };
export default async function Research({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const [sp, names, sectors] = await Promise.all([searchParams, recentLookups(), db.execute(sql`select slug as value, name as label from sectors where parent_id is null order by sort_order`)]);
  const ready = !!getSearchProvider() && !!getAIProvider();
  return <>
    <PageHead title="Research" sub="Every project of one developer, contractor, designer, operator or area, from the whole web. Uses search and AI credit only when you press Search." />
    <Flash sp={sp} />
    {ready ? null : <div className="weak-bar">Web search or the AI is not connected. <Link className="link" href="/settings/integrations">Open Integrations</Link></div>}
    <ResearchForm sectors={sectors.rows as { value: string; label: string }[]} />
    {names.length ? <div style={{ marginTop: 18 }}><Card title="Names you searched" tight><div className="rs-names">{names.map((n) => <div key={n.id}>
      <Link href={`/research/${n.id}`}><b>{n.name}</b><span>{n.who}. {n.status === "running" ? "Still searching" : n.status === "failed" ? "The search failed" : `${n.n} project${n.n === 1 ? "" : "s"}, ${fmtDate(n.at)}`}</span></Link>
      {n.status === "running" ? null : <ResearchAct id={n.id} act={n.status === "failed" ? "retry" : "new"}>{n.status === "failed" ? "Try again" : "Check for new"}</ResearchAct>}
    </div>)}</div></Card></div> : null}
  </>;
}
