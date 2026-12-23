"use client";
import { useState } from "react";
import { saveProject } from "@/server/actions";
import * as C from "@/lib/constants";
import { profileFor } from "@/lib/project-type";
import { Hint, Submit } from "./client";

export type TypeOpt = { id: string; slug: string; name: string; children: { id: string; slug: string; name: string }[] };
type V = Record<string, string | number | null | undefined>;

/** One "type" box; the fields after it follow that choice. Only what the type needs is shown, the rest sits under "More details". */
export function ProjectForm({ id, values = {}, types, ventures, linked = [], developer = "", contractor = "" }: {
  id?: string; values?: V; types: TypeOpt[]; ventures: { id: string; name: string }[]; linked?: string[]; developer?: string; contractor?: string;
}) {
  const [kind, setKind] = useState(values.sectorId ? `${values.sectorId}${values.subSectorId ? `:${values.subSectorId}` : ""}` : "");
  const [state, setState] = useState("stock");
  const [sid, cid] = kind.split(":");
  const t = types.find((x) => x.id === sid), sub = t?.children.find((x) => x.id === cid);
  const pf = profileFor(t?.slug, sub?.slug);
  const val = (k: string) => (values[k] ?? "") as string | number;
  const text = (name: string, label: string, o: { ph?: string; wide?: boolean; list?: string; hint?: string; mode?: "decimal" | "numeric"; req?: boolean; dv?: string } = {}) => (
    <div className={`field${o.wide ? " wide" : ""}`}><label htmlFor={`f-${name}`}>{label}{o.req ? <span className="req">*</span> : null}{o.hint ? <Hint text={o.hint} /> : null}</label>
      <input id={`f-${name}`} name={name} defaultValue={o.dv ?? val(name)} placeholder={o.ph} list={o.list} inputMode={o.mode} required={o.req} /></div>);
  const sel = (name: string, label: string, opts: C.Option[]) => (
    <div className="field"><label htmlFor={`f-${name}`}>{label}</label><select id={`f-${name}`} name={name} defaultValue={val(name) || opts[0].value}>{opts.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select></div>);
  const area = (name: string, label: string, ph?: string) => (
    <div className="field wide"><label htmlFor={`f-${name}`}>{label}</label><textarea id={`f-${name}`} name={name} defaultValue={val(name)} placeholder={ph} rows={2} /></div>);

  return (
    <form action={saveProject.bind(null, id ?? null)} className="card pf"><div className="card-b">
      <div className="fields">
        {text("name", "Project name", { req: true, wide: true })}
        <div className="field"><label htmlFor="f-kind">Project type</label>
          <select id="f-kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">Choose a type…</option>
            {types.map((x) => x.children.length ? <optgroup key={x.id} label={x.name}><option value={x.id}>{x.name} (general)</option>{x.children.map((c) => <option key={c.id} value={`${x.id}:${c.id}`}>{c.name}</option>)}</optgroup> : <option key={x.id} value={x.id}>{x.name}</option>)}
          </select></div>
        {text("city", "Location", { list: "pf-loc", ph: "Dubai" })}<datalist id="pf-loc">{C.LOCATIONS.map((l) => <option key={l} value={l} />)}</datalist>
        {text("developer", "Client / developer", { dv: developer, ph: "Company name" })}
        {text("contractor", "Main contractor", { dv: contractor, ph: "Company name" })}
        {pf.operator ? text("brand", "Operator / brand") : null}
        {pf.units ? text("roomsUnits", pf.units, { mode: "numeric" }) : null}
        {text("size", pf.size, { ph: "e.g. 4,500 sqm" })}
        {text("estimatedValue", "Expected value (AED)", { mode: "decimal", dv: values.estimatedValue != null ? String(Number(values.estimatedValue)) : "", hint: "One value for the project. It shows everywhere: Projects, CRM and Dashboard." })}
        {sel("developmentStage", "Project stage", C.DEVELOPMENT_STAGE)}
        {text("expectedCompletion", "Handover", { ph: "e.g. Q4 2027", hint: "Used to group your Stock projects by year." })}
      </div>
      <div className="pf-ven"><span className="lbl-s">Ventures</span><input type="hidden" name="_ventures" value="1" />
        <div className="chips">{ventures.map((v) => <label key={v.id} className="chip-check"><input type="checkbox" name="ventureId" value={v.id} defaultChecked={linked.includes(v.id)} /><span>{v.name.replace(/\s*\(.*\)\s*$/, "")}</span></label>)}</div></div>
      {!id ? <div className="pf-ven"><span className="lbl-s">Where it stands</span>
        <div className="chips">{([["stock", "Stock", "Keep for later"], ["pursue", "Pursue", "I'm chasing it"], ["live", "Live", "Already won"]] as const).map(([v, l, d]) =>
          <label key={v} className={`chip-check st-${v}`}><input type="radio" name="state" value={v} checked={state === v} onChange={() => setState(v)} /><span>{l}<small>{d}</small></span></label>)}</div></div> : null}
      <details className="pf-more"><summary>More details</summary>
        <div className="fields">
          {text("address", "Address / area", { wide: true })}
          {sel("procurementStage", "Procurement stage", C.PROCUREMENT_STAGE)}
          {sel("verificationStatus", "Verification", C.VERIFICATION)}
          {area("procurementPackages", "Possible packages", "FF&E, feature finishes, signage…")}
          {area("description", "Description")}
          {area("researchNotes", "Notes")}
        </div>
      </details>
      <div className="form-foot"><a className="btn ghost" href={id ? `/projects/${id}` : "/projects"}>Cancel</a><Submit>{id ? "Save changes" : "Create project"}</Submit></div>
    </div></form>
  );
}
