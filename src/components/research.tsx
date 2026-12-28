"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import * as C from "@/lib/constants";
import type { LookupAsk, LookupRow, LookupView } from "@/server/lookup";
import { FactList, SourceBadge, StageAsOf } from "./evidence";

type Opt = { value: string; label: string };
const post = async (url: string, body: object) => {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? "Something went wrong. Try again."); return j;
};

/** The search box. On a results page the choices are folded away behind "Filters". */
export function ResearchForm({ sectors, ask, compact = false }: { sectors: Opt[]; ask?: LookupAsk; compact?: boolean }) {
  const router = useRouter();
  const [who, setWho] = useState<string>(ask?.who ?? "developer"), [open, setOpen] = useState(!compact), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const n = [ask?.emirate, ask?.sector, ask?.handover].filter(Boolean).length;
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (busy) return; setBusy(true); setError(null);
    try { const { id } = await post("/api/research/start", { ...Object.fromEntries(new FormData(e.currentTarget)), who }); router.push(`/research/${id}`); if (compact) setTimeout(() => setBusy(false), 3000); }
    catch (x) { setError((x as Error).message); setBusy(false); }
  }
  const box = <div className="rs-box">
    <input id="rs-name" name="name" required minLength={2} maxLength={120} defaultValue={ask?.name} placeholder="Company, project or place" aria-label="Name to research" autoComplete="off" autoCapitalize="words" enterKeyHint="search" />
    {compact ? <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>{C.label(C.LOOKUP_WHO, who)}{n ? ` · ${n} filter${n === 1 ? "" : "s"}` : ""}</button> : null}
    <button className="btn primary" type="submit" disabled={busy}>{busy ? "Starting…" : compact ? "Search again" : "Search"}</button>
  </div>;
  return <form onSubmit={submit} className={`rs-form${compact ? " compact" : " card"}`}>
    {compact ? null : <label htmlFor="rs-name" className="rs-q">Whose projects do you want to see?</label>}
    {box}
    <div hidden={!open} className="rs-more">
      <div className="rs-who" role="group" aria-label="What the name is">{C.LOOKUP_WHO.map((o) => <button key={o.value} type="button" aria-pressed={who === o.value} onClick={() => setWho(o.value)}>{o.label}</button>)}</div>
      <div className="rs-filters">
        <div className="field"><label htmlFor="rs-em">Emirate</label><select id="rs-em" name="emirate" defaultValue={ask?.emirate ?? ""}><option value="">All UAE</option>{C.LOOKUP_EMIRATES.map((x) => <option key={x}>{x}</option>)}</select></div>
        <div className="field"><label htmlFor="rs-se">Sector</label><select id="rs-se" name="sector" defaultValue={ask?.sector ?? ""}><option value="">Any sector</option>{sectors.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select></div>
        <div className="field"><label htmlFor="rs-ha">Handover</label><select id="rs-ha" name="handover" defaultValue={ask?.handover ?? ""}>{C.LOOKUP_HANDOVER.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select></div>
      </div>
    </div>
    {error ? <p className="rs-err" role="alert">{error}</p> : null}
  </form>;
}

/** One button that asks for more work on a search, then opens it. */
export function ResearchAct({ id, act, children, className = "btn" }: { id: string; act: "new" | "more" | "retry"; children: React.ReactNode; className?: string }) {
  const router = useRouter(); const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  return <><button type="button" className={className} disabled={busy} onClick={async () => {
    setBusy(true); setError(null);
    try { const r = await post(`/api/research/${id}`, { do: act }); if (!r.ok) setError("This search is busy. Try again in a minute."); router.push(`/research/${id}`); router.refresh(); } catch (e) { setError((e as Error).message); }
    setTimeout(() => setBusy(false), 800);
  }}>{busy ? "Starting…" : children}</button>{error ? <span className="rs-err" role="alert">{error}</span> : null}</>;
}

const TEXT = (v: LookupView) => ({
  search: "Searching the web", read: `Reading ${v.counts.pages} page${v.counts.pages === 1 ? "" : "s"} to find their projects`, pick: "Comparing with your projects",
  check: `Checking projects: ${v.counts.checked} of ${v.counts.checking}`, judge: "Deciding which ventures can sell into them",
}[v.stage] ?? "Finishing");
const PCT = (v: LookupView) => ({ search: 8, read: 25, pick: 40, check: 40 + Math.round((v.counts.checked / Math.max(1, v.counts.checking)) * 45), judge: 90 }[v.stage] ?? 96);

/** Runs the search step by step while the page is open. If it is closed, PIP finishes by itself. */
export function ResearchProgress({ v }: { v: LookupView }) {
  const router = useRouter(); const alive = useRef(true), [error, setError] = useState<string | null>(null);
  useEffect(() => {
    alive.current = true;
    (async () => {
      let bad = 0;
      for (let k = 0; k < 200 && alive.current; k++) {
        try { const r = await post(`/api/research/${v.id}`, { do: "step" }); bad = 0; router.refresh(); if (r.done || r.paused) return; }
        catch (e) { if (++bad >= 4) { setError((e as Error).message); return; } }
        await new Promise((r) => setTimeout(r, 1500));
      }
    })();
    return () => { alive.current = false; };
  }, [v.id, v.round]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="search-progress" role="status" aria-live="polite">
    <div className="sp-top"><span className="sp-pulse" /><span className="sp-state">{TEXT(v)}…</span><span className="sp-pct">{PCT(v)}<small>%</small></span></div>
    <div className="sp-bar"><span style={{ width: `${PCT(v)}%` }} /></div>
    <div className="sp-meta"><span>{error ? `${error} The search is saved; reload the page to carry on.` : v.counts.found ? `${v.counts.found} project${v.counts.found === 1 ? "" : "s"} found so far. You can leave this page; the results are kept.` : "This takes a few minutes. You can leave this page; the results are kept."}</span></div>
  </div>;
}

/** Same reading of dates as the server: the end of the period, unknown dates last. */
const endOf = (r: LookupRow) => r.end ?? "9999";
type Tab = "all" | "new" | "known" | "out";

export function ResearchResults({ v }: { v: LookupView & { rows: LookupRow[] } }) {
  const [tab, setTab] = useState<Tab>("all"), [sort, setSort] = useState<"date" | "score">("date");
  const by = (s: LookupRow["state"]) => v.rows.filter((r) => r.state === s);
  const main = useMemo(() => v.rows.filter((r) => r.state !== "out" && (tab === "all" || r.state === tab)).sort((a, b) => sort === "score" ? (b.score ?? -1) - (a.score ?? -1) || endOf(a).localeCompare(endOf(b)) : endOf(a).localeCompare(endOf(b)) || (b.score ?? -1) - (a.score ?? -1)), [v.rows, tab, sort]);
  const out = tab === "all" || tab === "out" ? by("out") : [];
  const tabs: [Tab, string, number][] = [["all", "All", v.rows.length], ["new", "New to you", by("new").length], ["known", "Already in PIP", by("known").length], ["out", "Not a fit", by("out").length]];
  if (!v.rows.length) return null;
  return <>
    <div className="rs-bar">
      <div className="rs-tabs" role="group" aria-label="Show">{tabs.map(([k, l, n]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{l} {n}</button>)}</div>
      <select className="pill-select" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as "date" | "score")}><option value="date">Nearest handover first</option><option value="score">Best fit first</option></select>
    </div>
    <section className="card rs-list">
      {main.map((r) => <Row key={r.key} v={v} r={r} />)}
      {!main.length && tab !== "out" ? <p className="rs-none">{tab === "known" ? "None of these are in PIP yet." : tab === "new" ? "Nothing new here." : "None of the projects found fit."}</p> : null}
      {out.length ? <div className="rs-out"><h2>Not a fit</h2>{out.map((r) => <div key={r.key}><span>{r.url ? <a className="link" href={r.url} target="_blank" rel="noopener noreferrer">{r.name}</a> : r.name}</span><span>{r.out}</span></div>)}</div> : tab === "out" ? <p className="rs-none">Nothing was turned down.</p> : null}
    </section>
  </>;
}

const Fact = ({ k, children }: { k: string; children: React.ReactNode }) => <div><dt>{k}</dt><dd>{children || <span className="nc">Not confirmed</span>}</dd></div>;

function Row({ v, r }: { v: LookupView; r: LookupRow }) {
  const router = useRouter(); const [busy, setBusy] = useState<null | "stock" | "pursue">(null), [error, setError] = useState<string | null>(null);
  async function save(mode: "stock" | "pursue") {
    if (busy) return; setBusy(mode); setError(null);
    try {
      const { projectId } = await post(`/api/research/${v.id}`, { do: "save", key: r.key });
      if (mode === "pursue") { const x = await post(`/api/projects/${projectId}/live`, { on: true }); if (x.research) void fetch(`/api/projects/${projectId}/research`, { method: "POST" }); }
      router.refresh();
    } catch (e) { setError((e as Error).message); setBusy(null); }
  }
  const b = r.brief, fit = [...new Set((b?.entryPoints ?? []).map((e) => e.venture))].join(", ");
  const what = [b?.projectType, r.location].filter(Boolean).join(", ");
  return <article className="rs-row">
    <div className="rs-main">
      <div className="rs-t"><h2>{r.name}</h2>{r.shortLead ? <span className="sl-txt">Short lead</span> : null}{b?.label ? <SourceBadge value={b.label} /> : null}{v.round > 1 && r.round === v.round && r.state === "new" ? <span className="rs-new">New since last time</span> : null}</div>
      {what ? <p className="rs-what">{what}</p> : null}
      <dl>
        <Fact k="Stage">{r.stage ? <>{C.label(C.DEVELOPMENT_STAGE, r.stage, r.stage)}{typeof b?.constructionPct === "number" ? `, ${b.constructionPct}%` : ""}{b?.stale ? <> <StageAsOf b={b} /></> : null}</> : null}</Fact>
        <Fact k="Handover">{r.opening}</Fact>
        <Fact k="Contractor">{r.contractor}</Fact>
        {r.state === "known" && !fit ? <Fact k="Developer">{r.developer}</Fact> : <Fact k="Sell through">{fit}</Fact>}
      </dl>
      {r.link === "mentioned" ? <p className="rs-warn">{v.ask.name} is named on these pages, but not clearly as {C.label(C.LOOKUP_WHO, v.ask.who).toLowerCase()}.{v.ask.who === "developer" && r.developer ? ` The developer is given as ${r.developer}.` : ""}</p> : null}
      {b?.facts || b?.entryPoints?.length ? <details className="rs-more-d"><summary>Details and sources</summary>
        {b.summary ? <p>{b.summary}</p> : null}{b.why ? <p><b>Why now:</b> {b.why}</p> : null}
        {b.entryPoints?.length ? <ul>{b.entryPoints.map((e, i) => <li key={i}><b>{e.venture}:</b> {e.how}</li>)}</ul> : null}
        {b.facts ? <FactList b={b} /> : null}
      </details> : null}
      {error ? <p className="rs-err" role="alert">{error}</p> : null}
    </div>
    <div className="rs-act">{r.state === "known" ? <Link className="rs-open" href={`/projects/${r.projectId}`}>Open in Projects →</Link> : <>
      <button type="button" className="btn" disabled={!!busy} onClick={() => save("stock")}>{busy === "stock" ? "Saving…" : "Stock"}</button>
      <button type="button" className="btn rs-pursue" disabled={!!busy} onClick={() => save("pursue")}>{busy === "pursue" ? "Saving…" : "Pursue"}</button></>}</div>
  </article>;
}
