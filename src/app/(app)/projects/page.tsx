import Link from "next/link";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import * as C from "@/lib/constants";
import { Card, Demo, Empty, Flash, PageHead, Badge, fmtDate, fmtMoney } from "@/components/ui";
import { Icon } from "@/components/icons";
import { FindDetails, StateButton } from "@/components/live-button";
import { QuerySelect } from "@/components/discovery-client";
import { projectShortLead } from "@/lib/short-lead";
import { STOCK_FROM_YEAR, STOCK_PERIODS, handoverYear, inPeriod } from "@/lib/project-type";
import { stateSql } from "@/server/project-state";

export const metadata = { title: "Projects" };

type Co = { n: string; r: string };

export default async function Projects({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const q = sp.q?.trim() ?? "";
  const stock = sp.list === "stock";
  const byDate = sp.sort === "date";
  const keep: Record<string, string> = {};
  for (const k of ["q", "list", "due", "sort", "venture", "sector", "sl", "view"]) if (sp[k]) keep[k] = sp[k];
  const compact = sp.view === "compact";
  const href = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(keep);
    for (const [k, v] of Object.entries(patch)) { if (v) p.set(k, v); else p.delete(k); }
    return `/projects${p.toString() ? `?${p}` : ""}`;
  };

  const conds = [sql`true`];
  if (q) conds.push(sql`(p.name ilike ${"%" + q + "%"} or p.brand ilike ${"%" + q + "%"} or p.city ilike ${"%" + q + "%"})`);
  if (sp.sector) conds.push(sql`(p.sector_id = ${sp.sector} or p.sub_sector_id = ${sp.sector})`);
  if (sp.venture) conds.push(sql`exists (select 1 from project_ventures pv where pv.project_id = p.id and pv.venture_id = ${sp.venture})`);
  const base = sql.join(conds, sql` and `);

  const [rowsR, sectorsR, venturesR] = await Promise.all([
    db.execute(sql`select p.id, p.name, p.city, p.is_demo, p.created_at, p.estimated_value, p.value_currency, ${stateSql} as state,
        (select w.id from won_projects w join opportunities wo on wo.id = w.opportunity_id where wo.project_id = p.id order by w.won_at desc limit 1) as won_id, p.development_stage, p.procurement_stage, p.expected_completion,
        p.live_research_status, p.live_research_note, p.live_research_at, s.name as sector, ss.name as sub_sector,
        (select coalesce(json_agg(v.name order by v.sort_order), '[]') from project_ventures pv join ventures v on v.id = pv.venture_id where pv.project_id = p.id) as ventures,
        (select coalesce(json_agg(json_build_object('n', c.name, 'r', pc.role) order by pc.created_at), '[]') from project_companies pc join companies c on c.id = pc.company_id where pc.project_id = p.id) as companies,
        (select min(d.created_at) from discoveries d where d.project_id = p.id) as discovered_at,
        exists (select 1 from discoveries d where d.project_id = p.id and d.short_lead) as disc_sl,
        (select d.brief->>'shortLeadReason' from discoveries d where d.project_id = p.id and d.short_lead order by d.created_at desc limit 1) as disc_sl_reason
      from projects p left join sectors s on s.id = p.sector_id left join sectors ss on ss.id = p.sub_sector_id
      where ${base} order by p.created_at desc limit 1000`),
    db.execute(sql`select id, name from sectors where parent_id is null order by sort_order`),
    db.execute(sql`select id, name from ventures where active order by sort_order`),
  ]);
  const all = (rowsR.rows as any[]).map((p) => ({ ...p, sl: projectShortLead({ fromDiscovery: p.disc_sl, discoveryReason: p.disc_sl_reason, expectedCompletion: p.expected_completion }) }));
  // Stock = saved for later, handover from 2027 on (or unknown). Sooner than that it stays in the main list until you pursue it.
  const isStock = (p: any) => p.state === "stock" && (handoverYear(p.expected_completion) ?? STOCK_FROM_YEAR) >= STOCK_FROM_YEAR;
  const stockAll = all.filter(isStock);
  // A search looks everywhere; otherwise the main list is what you're working on
  const scope = q ? all : stock ? stockAll.filter((p) => !sp.due || inPeriod(p.expected_completion, sp.due)) : all.filter((p) => p.state !== "lost" && !isStock(p));
  const slCount = scope.filter((p) => p.sl.yes).length;
  const rank: Record<string, number> = { live: 0, pursue: 1, stock: 2, lost: 3 };
  // Newest first (the SQL order); "by action" puts Live, then Pursue, then the rest
  const rows = (sp.sl === "1" ? scope.filter((p) => p.sl.yes) : scope).map((p, i) => ({ p, i }))
    .sort((a, b) => (byDate ? 0 : rank[a.p.state] - rank[b.p.state]) || a.i - b.i).map((x) => x.p);
  const sectors = sectorsR.rows as { id: string; name: string }[];
  const ventures = venturesR.rows as { id: string; name: string }[];
  const roleLabel = (r: string) => C.label(C.COMPANY_CATEGORY, r, r).toLowerCase();
  const stage = (p: any) => [p.development_stage !== "unknown" ? C.label(C.DEVELOPMENT_STAGE, p.development_stage) : null, p.procurement_stage !== "unknown" ? C.label(C.PROCUREMENT_STAGE, p.procurement_stage) : null].filter(Boolean).join(" · ");

  return (
    <>
      <PageHead title={stock ? "Stock projects" : "Projects"} sub="Projects you are pursuing and Live (won) projects. Everything saved for later is in Stock. Missing facts show as “Not found yet”, never invented."
        actions={<Link className="btn primary" href="/projects/new"><Icon name="plus" />New project</Link>} />
      <Flash sp={sp} />
      <div className="pl-filters">
        <QuerySelect name="venture" label="Venture" value={sp.venture ?? ""} base="/projects" params={keep} options={[{ value: "", label: "All ventures" }, ...ventures.map((v) => ({ value: v.id, label: v.name.replace(/\s*\(.*\)\s*$/, "") }))]} />
        <QuerySelect name="sector" label="Type" value={sp.sector ?? ""} base="/projects" params={keep} options={[{ value: "", label: "All types" }, ...sectors.map((s) => ({ value: s.id, label: s.name }))]} />
        <QuerySelect name="sort" label="Sort" value={sp.sort ?? ""} base="/projects" params={keep} options={[{ value: "", label: "Sort: by action" }, { value: "date", label: "Sort: by date added" }]} />
        <nav className="seg" aria-label="List view">
          <a className={!compact ? "on" : ""} href={href({ view: null })}>Full</a>
          <a className={compact ? "on" : ""} href={href({ view: "compact" })}>Compact</a>
        </nav>
        <nav className="seg" aria-label="Stock">
          <a className={stock ? "on" : ""} href={href(stock ? { list: null, due: null } : { list: "stock" })}>Stock projects<span className="n">{stockAll.length}</span></a>
        </nav>
        {stock ? <QuerySelect name="due" label="Handover" value={sp.due ?? ""} base="/projects" params={keep} options={[{ value: "", label: "Handover: any" }, ...STOCK_PERIODS.map((x) => ({ value: x.value, label: x.label })), { value: "unknown", label: "Unknown" }]} /> : null}
        <nav className="seg" aria-label="Short lead filter">
          <a className={sp.sl === "1" ? "on sl-on" : ""} href={href({ sl: sp.sl === "1" ? null : "1" })}><span className="sl-dot" />Short lead<span className="n">{slCount}</span></a>
        </nav>
        <form className="search">{Object.entries(keep).filter(([k]) => k !== "q").map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}<input type="search" name="q" placeholder="Search projects" defaultValue={q} /></form>
      </div>

      <Card tight className="pl-list">
        {rows.length ? rows.map((p) => {
          const cos = (p.companies ?? []) as Co[];
          const dev = cos.filter((c) => c.r === "developer" || c.r === "owner").map((c) => c.n);
          const mc = cos.filter((c) => c.r === "main_contractor").map((c) => c.n);
          const others = cos.filter((c) => !["developer", "owner", "main_contractor"].includes(c.r));
          const researching = p.live_research_status === "running" && p.live_research_at && Date.now() - new Date(p.live_research_at).getTime() < 3 * 60_000;
          const st = stage(p);
          if (compact) return (
            <div key={p.id} className={`pl-crow${p.sl.yes ? " sl" : ""}`}>
              <div><StateButton projectId={p.id} state={p.state} wonId={p.won_id} researching={!!researching} name={p.name} /></div>
              <div className="pl-cmain">
                {p.sl.yes ? <span className="sl-badge" title={p.sl.reason ?? "Short lead time"}><i />Short lead</span> : null}<Link className="pl-title" href={`/projects/${p.id}`}>{p.name}</Link> <Demo on={p.is_demo} />
                <span className="pl-cmeta">{p.city ?? "Location unknown"} · {p.sub_sector ?? p.sector ?? "Type unknown"}{p.estimated_value ? ` · ${fmtMoney(p.estimated_value, p.value_currency)}` : ""}</span>
              </div>
              <span className={`pl-cexp${p.sl.yes ? " sl-txt" : p.expected_completion ? "" : " unk"}`}>{p.expected_completion || (p.sl.yes ? p.sl.reason : "Not found yet")}</span>
              <div className="pl-ven">{(p.ventures as string[]).length ? <Badge tone="outline">{(p.ventures as string[]).map((v) => v.replace(/\s*\(.*\)\s*$/, "")).join(" / ")}</Badge> : <span className="faint small">No venture yet</span>}</div>
            </div>
          );
          return (
            <div key={p.id} className={`pl-row${p.sl.yes ? " sl" : ""}`}>
              <div><StateButton projectId={p.id} state={p.state} wonId={p.won_id} researching={!!researching} name={p.name} /></div>
              <div>
                {p.sl.yes ? <span className="sl-badge" title={p.sl.reason ?? "Short lead time"}><i />Short lead</span> : null}<Link className="pl-title" href={`/projects/${p.id}`}>{p.name}</Link> <Demo on={p.is_demo} />
                <div className="pl-meta">
                  <span>{p.city ?? "Location unknown"}</span>·<span>{p.sub_sector ?? p.sector ?? "Type unknown"}</span>
                  {p.estimated_value ? <><span>·</span><b className="pl-val">{fmtMoney(p.estimated_value, p.value_currency)}</b></> : null}
                  {p.state === "lost" ? <Badge tone="bad">Lost</Badge> : null}
                  <span className="pl-from">{p.discovered_at ? `Discover · ${fmtDate(p.discovered_at)}` : "Added manually"}</span>
                </div>
                <dl className="pl-facts">
                  {researching ? ["Client / developer", "Main contractor", "Consultants & others", "Project stage", "Handover"].map((k) => <div key={k}><dt>{k}</dt><dd><div className="shimmer" /></dd></div>) : <>
                    <div><dt>Client / developer</dt><dd className={dev.length ? "" : "unk"}>{dev.join(", ") || "Not found yet"}</dd></div>
                    <div><dt>Main contractor</dt><dd className={mc.length ? "" : "unk"}>{mc.join(", ") || "Not found yet"}</dd></div>
                    <div><dt>Consultants &amp; others</dt><dd className={others.length ? "" : "unk"}>{others.length ? others.map((c, i) => <span key={i}>{i ? " · " : ""}{c.n} <span className="role">({roleLabel(c.r)})</span></span>) : "Not found yet"}</dd></div>
                    <div><dt>Project stage</dt><dd className={st ? "" : "unk"}>{st || "Not found yet"}</dd></div>
                    <div><dt>Handover</dt><dd className={p.sl.yes ? "sl-txt" : p.expected_completion ? "" : "unk"}>{p.expected_completion || (p.sl.yes ? p.sl.reason : "Not found yet")}</dd></div>
                  </>}
                </dl>
                {!researching && !(dev.length && mc.length && p.expected_completion) ? <div className="pl-note">{p.live_research_note ? <span>{p.live_research_note}</span> : null}<FindDetails projectId={p.id} /></div> : null}
              </div>
              <div className="pl-right"><div className="pl-ven">{(p.ventures as string[]).length ? <Badge tone="outline">{(p.ventures as string[]).map((v) => v.replace(/\s*\(.*\)\s*$/, "")).join(" / ")}</Badge> : <span className="faint small">No venture yet</span>}</div></div>
            </div>
          );
        }) : <Empty title={stock ? "No stock projects here" : Object.keys(keep).length ? "No projects match these filters" : "Nothing being pursued yet"} action={<Link className="btn primary" href="/discoveries">Discover projects</Link>}>
          {stock ? "Projects you save from Discover wait here until you pursue them." : <>Open <b>Stock projects</b> and press Pursue on one, or add a project.</>}
        </Empty>}
      </Card>
      <p className="muted small" style={{ marginTop: 8 }}>{rows.length} project(s)</p>
    </>
  );
}
