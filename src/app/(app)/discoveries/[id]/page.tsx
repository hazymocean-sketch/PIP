import { isUuid } from "@/lib/normalize";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as S from "@/db/schema";
import * as C from "@/lib/constants";
import { deleteDiscoveryAndNext, fillDiscoveryAction, linkDiscovery, promoteDiscovery, setDiscoveryStatus } from "@/server/actions";
import { filterQs, neighbours, parseFilter } from "@/server/discovery-list";
import { ConfirmButton, KeyNav } from "@/components/discovery-client";
import { FactList, SourceBadge, Updates } from "@/components/evidence";
import { Icon } from "@/components/icons";
import { findDuplicateDiscoveries, findDuplicateProjects } from "@/server/research";
import { refOptions } from "@/server/entities";
import { AgentButton, SourcesPanel } from "@/components/panels";
import { Badge, Card, Demo, Empty, Flash, InfoBadge, PageHead, StatusBadge, Val, fmtDate, Sim } from "@/components/ui";
import { Submit } from "@/components/client";

export const maxDuration = 180;
export default async function DiscoveryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; if (!isUuid(id)) notFound(); const sp = await searchParams;
  const [d] = await db.select().from(S.discoveries).where(eq(S.discoveries.id, id));
  if (!d) notFound();
  const f = parseFilter(sp); const qs = filterQs(f);
  const [[sector], dupProjects, dupDisc, ventures, projects, nb] = await Promise.all([
    d.sectorId ? db.select().from(S.sectors).where(eq(S.sectors.id, d.sectorId)) : Promise.resolve([] as (typeof S.sectors.$inferSelect)[]),
    findDuplicateProjects(d.title),
    findDuplicateDiscoveries(d.title, d.url, d.id),
    db.select().from(S.ventures).where(eq(S.ventures.active, true)).orderBy(S.ventures.sortOrder),
    refOptions("projects"),
    neighbours(id, f),
  ]);
  const back = `/discoveries/${id}${qs}`;
  const listUrl = `/discoveries${qs}`;
  const prevUrl = nb.prev ? `/discoveries/${nb.prev}${qs}` : null;
  const nextUrl = nb.next ? `/discoveries/${nb.next}${qs}` : null;
  const afterUrl = nextUrl ?? prevUrl ?? listUrl; // where to go once this one is dealt with
  const suggested = new Set(d.suggestedVentureIds ?? []);
  return (<>
    <PageHead title={<>{d.title} <Demo on={d.isDemo} /></>} crumbs={[{ href: listUrl, label: "Discoveries" }]}
      sub={<span className="row"><StatusBadge value={d.status} opts={C.DISCOVERY_STATUS} /><InfoBadge value={d.infoStatus} /><Sim on={d.isSimulated} /><span className="muted small">Found {fmtDate(d.createdAt, true)}</span></span>}
      actions={<div className="row">
        <nav className="pager" aria-label="Move between discoveries">
          <Link className="btn sm" href={prevUrl ?? "#"} aria-disabled={!prevUrl} aria-label="Previous discovery" title="Previous (←)"><Icon name="back" /></Link>
          <span className="pos">{nb.in_list ? `${nb.pos} / ${nb.total}` : `— / ${nb.total}`}</span>
          <Link className="btn sm" href={nextUrl ?? "#"} aria-disabled={!nextUrl} aria-label="Next discovery" title="Next (→)"><Icon name="arrow" /></Link>
        </nav>
        {d.brief && d.status !== "saved" && !(d.brief.developer && d.brief.mainContractor && d.brief.opening) ? <form action={fillDiscoveryAction.bind(null, id)}><input type="hidden" name="_back" value={back} /><Submit className="btn" pendingText="Looking it up…">Find missing details</Submit></form> : null}
        <AgentButton agentKey="business_development" label="Suggest ventures" instruction="Route new discoveries" back={back} />
      </div>} />
    <KeyNav prev={prevUrl} next={nextUrl} />
    <Flash sp={sp} />
    <div className="split"><div className="stack">
      {d.brief ? <Card title="Sales brief" sub={d.brief.facts ? "Every fact shows the exact words and the page they come from. The reason and entry points are the AI's view." : "Written by the AI from the article(s). Facts are as reported — check the source before acting."} actions={<span className="row">{d.shortLead ? <span className="sl-badge big"><i />Short lead time</span> : null}<SourceBadge value={d.brief.label} n={(d.brief.sources?.length ?? 0) + 1} /></span>}>
        <div className="brief">
          {d.shortLead && d.brief.shortLeadReason ? <div className="brief-sl">{d.brief.shortLeadReason}</div> : null}
          <div className="brief-what">{d.brief.summary ?? d.summary}</div>
          {d.brief.why ? <div className="brief-why"><b>Why it's worth it:</b> {d.brief.why}</div> : null}
          <Updates b={d.brief} />
          {d.brief.facts ? <FactList b={d.brief} /> : <dl className="brief-grid">
            <div><dt>Value</dt><dd className={d.brief.value ? "" : "unk"}>{d.brief.value ?? "Not stated"}</dd></div>
            <div><dt>Stage</dt><dd className={d.brief.stage ? "" : "unk"}>{d.brief.stage ? C.label(C.DEVELOPMENT_STAGE, d.brief.stage, d.brief.stage) : "Not stated"}{typeof d.brief.constructionPct === "number" ? ` · ${d.brief.constructionPct}% built` : ""}</dd></div>
            <div><dt>Opening / handover</dt><dd className={d.brief.opening ? "" : "unk"}>{d.brief.opening ?? "Not stated"}</dd></div>
            <div><dt>Score</dt><dd>{typeof d.score === "number" ? `${d.score} / 100` : "—"}</dd></div>
            <div><dt>Client / developer</dt><dd className={d.brief.developer ? "" : "unk"}>{d.brief.developer ?? "Not stated"}</dd></div>
            <div><dt>Main contractor</dt><dd className={d.brief.mainContractor ? "" : "unk"}>{d.brief.mainContractor ?? "Not stated"}</dd></div>
            <div className="wide"><dt>Consultants &amp; others</dt><dd className={d.brief.others?.length ? "" : "unk"}>{d.brief.others?.length ? d.brief.others.map((o, i) => <span key={i}>{i ? " · " : ""}{o.name} <span className="faint">({o.role.replace(/_/g, " ")})</span></span>) : "Not stated"}</dd></div>
          </dl>}
          {d.brief.entryPoints?.length ? <div className="brief-entry"><div className="lbl">Entry point by venture</div>{d.brief.entryPoints.map((e, i) => <div key={i} className="ep"><Badge tone="outline">{e.venture}</Badge><span>{e.how}</span></div>)}</div> : null}
          {d.brief.sources?.length ? <div className="brief-src"><div className="lbl">Also reported by</div>{d.brief.sources.map((s, i) => <a key={i} className="link small" href={s.url} target="_blank" rel="noopener noreferrer">{s.title || s.url}{d.brief!.checkedAt ? ` · ${fmtDate(s.date) ?? "date unknown"}` : ""}</a>)}</div> : null}
        </div>
      </Card> : null}
      <Card title="What was found"><dl className="kv">
        <dt>Type</dt><dd>{C.label(C.DISCOVERY_KIND, d.kind)}</dd>
        <dt>Source</dt><dd>{d.url ? <a className="link" href={d.url} target="_blank" rel="noopener noreferrer">{d.sourceName ?? d.url}</a> : <Val v={d.sourceName} unknown="No source URL — needs verification" />}</dd>
        <dt>Published</dt><dd><Val v={fmtDate(d.publishedAt)} /></dd><dt>Sector</dt><dd><Val v={sector?.name} /></dd><dt>Location</dt><dd><Val v={d.location} /></dd>
        <dt>Developer (reported)</dt><dd><Val v={d.developerName} /></dd><dt>Operator (reported)</dt><dd><Val v={d.operatorName} /></dd>
        <dt>Summary</dt><dd className="pre"><Val v={d.summary} unknown="—" /></dd>
        {d.routingNotes ? <><dt>Routing notes</dt><dd className="small">{d.routingNotes}</dd></> : null}
        {d.rejectionReason ? <><dt>Rejected because</dt><dd>{d.rejectionReason}</dd></> : null}
      </dl>
      {d.aiGenerated && !d.brief?.facts ? <div className="notice sim" style={{ marginTop: 10 }}>This summary was AI-generated. Treat it as unverified until checked against the source.</div> : null}</Card>
      <Card title="Possible duplicates" tight>
        {dupProjects.length || dupDisc.length ? <div className="list">
          {dupProjects.map((p) => <Link key={p.id} href={`/projects/${p.id}`} className="li"><div className="grow"><div className="ttl">Project: {p.name}</div><div className="meta">{Math.round(p.score * 100)}% name similarity · {C.label(C.PROJECT_STATUS, p.status)}</div></div></Link>)}
          {dupDisc.map((x) => <Link key={x.id} href={`/discoveries/${x.id}`} className="li"><div className="grow"><div className="ttl">Discovery: {x.title}</div><div className="meta">{Math.round(x.score * 100)}% similar · {C.label(C.DISCOVERY_STATUS, x.status)}</div></div></Link>)}
        </div> : <Empty title="No duplicates detected">Checked by normalised URL and name similarity.</Empty>}
      </Card>
      <SourcesPanel target={{ discoveryId: id }} back={back} />
    </div><div className="stack">
      {d.status !== "saved" ? <>
        <Card title="Save as new project">
          <form action={promoteDiscovery.bind(null, id)} className="stack" style={{ gap: 8 }}>
            <div className="field"><label>Project name</label><input name="name" defaultValue={d.title.replace(/^\[DEMO\]\s*/, "").slice(0, 120)} required /></div>
            <span className="lbl-s">Relevant ventures</span>
            {ventures.map((v) => <label key={v.id} className="check"><input type="checkbox" name="ventureId" value={v.id} defaultChecked={suggested.has(v.id)} /> {v.name}{suggested.has(v.id) ? <span className="faint small"> (suggested)</span> : null}</label>)}
            <Submit>Save as project</Submit>
            <span className="muted small">The source URL is attached as evidence. Reported facts stay “unverified”.</span>
          </form>
        </Card>
        <Card title="…or add as evidence to an existing project">
          <form action={linkDiscovery.bind(null, id)} className="row"><select name="projectId" style={{ flex: 1 }} defaultValue={dupProjects[0]?.id ?? ""}><option value="">Choose project…</option>{projects.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select><Submit className="btn sm">Link</Submit></form>
        </Card>
        <Card title="Review">
          <div className="stack" style={{ gap: 8 }}>
            {d.status !== "needs_verification" ? <form action={setDiscoveryStatus.bind(null, id, "needs_verification")}><Submit className="btn">Flag: needs verification</Submit></form> : <form action={setDiscoveryStatus.bind(null, id, "new")}><Submit className="btn">Clear flag</Submit></form>}
            {d.status !== "rejected" ? <form action={setDiscoveryStatus.bind(null, id, "rejected")} className="row"><input type="hidden" name="_back" value={afterUrl} /><input name="reason" placeholder="Reason (optional)" style={{ flex: 1 }} /><Submit className="btn danger">{nextUrl || prevUrl ? "Reject & next" : "Reject"}</Submit></form>
              : <form action={setDiscoveryStatus.bind(null, id, "new")}><Submit className="btn">Reopen</Submit></form>}
          </div>
        </Card>
      </> : <Card title="Saved">{d.projectId ? <Link className="btn primary" href={`/projects/${d.projectId}`}>Open project</Link> : null}</Card>}
      <Card title="Delete"><form action={deleteDiscoveryAndNext.bind(null, id)} className="row">
        <input type="hidden" name="_back" value={afterUrl} />
        <ConfirmButton message={d.status === "saved" ? "Delete this discovery? The project it was saved as stays." : "Delete this discovery permanently?"}><Icon name="trash" />{nextUrl || prevUrl ? "Delete & next" : "Delete"}</ConfirmButton>
        <span className="muted small">A snapshot is kept in the audit log.</span>
      </form></Card>
    </div></div>
  </>);
}
