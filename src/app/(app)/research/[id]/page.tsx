import { notFound, redirect } from "next/navigation";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { researchSessions } from "@/db/schema";
import * as C from "@/lib/constants";
import { isUuid } from "@/lib/normalize";
import { loadLookup } from "@/server/lookup";
import { deleteLookupAction } from "@/server/actions";
import { ResearchAct, ResearchForm, ResearchProgress, ResearchResults } from "@/components/research";
import { ConfirmButton } from "@/components/discovery-client";
import { Empty, Flash, PageHead, fmtDate } from "@/components/ui";

export const metadata = { title: "Research" };
export default async function Result({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; if (!isUuid(id)) notFound();
  const [v, sectors, sp] = await Promise.all([loadLookup(id), db.execute(sql`select slug as value, name as label from sectors where parent_id is null order by sort_order`), searchParams]);
  if (!v) { // links from before: a Discover search opens in Discover
    const [old] = await db.select({ id: researchSessions.id }).from(researchSessions).where(eq(researchSessions.id, id));
    if (old) redirect(`/discoveries?status=all&run=${id}`); notFound();
  }
  const running = v.status === "running" && !v.paused, names = sectors.rows as { value: string; label: string }[];
  const chosen = [v.ask.emirate, names.find((s) => s.value === v.ask.sector)?.label, v.ask.handover ? `handover ${C.label(C.LOOKUP_HANDOVER, v.ask.handover)}` : null].filter(Boolean).join(", ");
  return <>
    <PageHead title="Research" crumbs={[{ href: "/research", label: "All names" }]} />
    <Flash sp={sp} />
    <div className="rs-page">
      <ResearchForm key={v.id} sectors={names} ask={v.ask} compact />
      <section className="card rs-head">
        <div className="rs-who-is"><h2>{v.ask.name}</h2><p>{C.label(C.LOOKUP_WHO, v.ask.who)}{chosen ? `, ${chosen}` : ""}. {v.checkedAt ? `Last searched ${fmtDate(v.checkedAt, true)}` : `Started ${fmtDate(v.startedAt, true)}`}</p></div>
        {v.usual.map((u) => <div key={u.label}><span>{u.label}</span><b>{u.name}, {u.n} of {u.of}</b></div>)}
      </section>
      {running ? <ResearchProgress v={v} /> : null}
      {v.paused ? <div className="weak-bar"><span>The AI did not answer. What was found is kept, and PIP tries again by itself.</span><ResearchAct id={id} act="retry" className="btn sm">Try now</ResearchAct></div> : null}
      {v.status === "failed" ? <div className="weak-bar"><span>The search failed{v.error ? `: ${v.error}` : "."}</span><ResearchAct id={id} act="retry" className="btn sm">Try again</ResearchAct></div> : null}
      {v.status === "partial" ? <div className="weak-bar"><span>Some searches or pages could not be read, so a few projects may be missing.</span></div> : null}
      <ResearchResults v={v} />
      {!running && !v.paused && v.status !== "failed" && !v.rows.length ? <section className="card"><Empty title={`No projects found for ${v.ask.name}`}>Check the spelling, choose another kind of name, or remove a filter.</Empty></section> : null}
      {v.waiting.length ? <section className="card rs-wait"><div><h2>Found, not checked yet ({v.waiting.length})</h2><p>{v.waiting.slice(0, 40).map((w) => w.name).join(" · ")}{v.waiting.length > 40 ? " …" : ""}</p></div><ResearchAct id={id} act="more">Check the next {Math.min(12, v.waiting.length)}</ResearchAct></section> : null}
      {running ? null : <div className="rs-foot">{v.status !== "failed" && !v.paused ? <ResearchAct id={id} act="new">Check for new</ResearchAct> : null}<form action={deleteLookupAction.bind(null, id)}><ConfirmButton message={`Remove ${v.ask.name} from Research? Projects you saved are kept.`}>Remove this name</ConfirmButton></form></div>}
    </div>
  </>;
}
