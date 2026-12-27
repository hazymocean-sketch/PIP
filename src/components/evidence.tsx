import * as C from "@/lib/constants";
import type { DiscoveryBrief, FactEvidence, SourceLabel } from "@/db/schema";
import { fmtDate } from "@/components/ui";

const LABEL: Record<SourceLabel, [string, string]> = {
  verified: ["Verified", "One official source, or two independent ones"],
  partly_verified: ["Partly verified", "One independent source"],
  unverified: ["Unverified lead", "Found on social media only"],
};
export function SourceBadge({ value, n }: { value?: SourceLabel | null; n?: number }) {
  if (!value || !LABEL[value]) return null;
  return <span className={`src-lb ${value}`} title={LABEL[value][1]}><i />{LABEL[value][0]}{n ? ` · ${n} source${n === 1 ? "" : "s"}` : ""}</span>;
}

/** "as of 1 Sep 2025, over 6 months old" */
export function StageAsOf({ b }: { b: DiscoveryBrief }) {
  if (!b.checkedAt || !b.stage) return null;
  return <em className={`as-of${b.stale ? " old" : ""}`}>{b.stageAsOf ? `as of ${fmtDate(b.stageAsOf)}` : "source date unknown"}{b.stale ? ", over 6 months old" : ""}</em>;
}

const word = (f: string, v: string) => (f === "stage" ? C.label(C.DEVELOPMENT_STAGE, v, v) : f === "construction_pct" ? `${v.replace(/%$/, "")}%` : v);
const ROWS: [string, string][] = [["type", "Type"], ["location", "Location"], ["developer", "Client / developer"], ["main_contractor", "Main contractor"], ["fitout_contractor", "Fit-out contractor"], ["interior_designer", "Interior designer"],
  ["operator", "Operator"], ["architect", "Architect"], ["consultant", "Consultant"], ["stage", "Stage"], ["construction_pct", "Built"], ["opening", "Opening / handover"], ["value", "Value"]];
const ALWAYS = new Set(["developer", "main_contractor", "stage", "opening", "value"]);
const Src = ({ e }: { e: { url: string; source: string; date: string | null } }) => <><a className="link" href={e.url} target="_blank" rel="noopener noreferrer">{e.source}</a> · {fmtDate(e.date) ?? "date unknown"}</>;

/** Every fact with the exact words and the page they come from. Anything not proved says so. */
export function FactList({ b }: { b: DiscoveryBrief }) {
  const facts = b.facts ?? {};
  return <div className="facts">{ROWS.filter(([k]) => facts[k]?.length || ALWAYS.has(k)).map(([k, name]) => <div key={k} className="fact"><div className="k">{name}</div><div>
    {facts[k]?.length ? facts[k].map((e: FactEvidence, i) => <div key={i} className="one">
      <div className="v">{word(k, e.value)} {k === "stage" ? <StageAsOf b={b} /> : null}</div>
      <div className="q">“{e.quote}” · <Src e={e} />{e.official ? " · official" : ""}</div>
      {e.conflicts?.map((c, j) => <div key={j} className="cf">Sources disagree: {word(k, c.value)} · <Src e={c} /></div>)}
    </div>) : <span className="nc">Not confirmed</span>}
  </div></div>)}</div>;
}

export function Updates({ b }: { b: DiscoveryBrief }) {
  if (!b.updates?.length) return null;
  return <div className="upd">{b.updates.slice(-3).reverse().map((u, i) => <div key={i}><b>Update:</b> {u.field === "stage" ? "stage" : "opening"} {u.from ? `${word(u.field, u.from)} → ` : ""}{word(u.field, u.to)} · {u.source} · {fmtDate(u.date) ?? "date unknown"}</div>)}</div>;
}
