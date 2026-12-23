"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { saveAgendaItem } from "@/server/actions";
import { hhmm, minutes } from "@/lib/dubai";
import { useFormStatus } from "react-dom";
import { Submit } from "./client";
import { TimeSelect } from "./time-select";

/** Tells the popup to close once saving has finished. */
function OnSaved({ done }: { done: () => void }) {
  const { pending } = useFormStatus(); const was = useRef(false);
  useEffect(() => { if (was.current && !pending) done(); was.current = pending; }, [pending, done]);
  return null;
}

type Opt = { value: string; label: string };
export type AgendaValues = { title?: string; projectId?: string | null; date?: string | null; from?: string | null; to?: string | null; notes?: string | null };

/** The short form: what, project, date (and time), notes. Used in the popup and on the edit pages. */
export function AgendaForm({ kind: k0, id, values = {}, projects, back, hidden = {}, onCancel, cancelHref, pickKind }: {
  kind: "task" | "meeting"; id?: string; values?: AgendaValues; projects: Opt[]; back: string; hidden?: Record<string, string | undefined>; onCancel?: () => void; cancelHref?: string; pickKind?: boolean;
}) {
  const [kind, setKind] = useState(k0);
  const [from, setFrom] = useState(values.from ?? (k0 === "meeting" && !id ? "10:00" : ""));
  const [to, setTo] = useState(values.to ?? (k0 === "meeting" && !id && !values.from ? "11:00" : ""));
  const changeFrom = (v: string) => { // keep the length when the start moves
    if (v && from && to) setTo(hhmm(Math.min(1440, minutes(v) + minutes(to) - minutes(from))));
    else if (v && !to) setTo(hhmm(Math.min(1440, minutes(v) + 60)));
    if (!v) setTo("");
    setFrom(v);
  };
  const task = kind === "task";
  const bad = !!from && !!to && minutes(to) <= minutes(from);
  return (
    <form action={saveAgendaItem.bind(null, kind, id ?? null)} className="ag-form">
      <input type="hidden" name="_back" value={back} />
      {Object.entries(hidden).map(([n, v]) => (v ? <input key={n} type="hidden" name={n} value={v} /> : null))}
      {pickKind ? <div className="seg ag-kind" role="group" aria-label="Type">
        <button type="button" className={task ? "on" : ""} aria-pressed={task} onClick={() => setKind("task")}>Task</button>
        <button type="button" className={!task ? "on" : ""} aria-pressed={!task} onClick={() => { setKind("meeting"); if (!from) { setFrom("10:00"); setTo("11:00"); } }}>Meeting</button>
      </div> : null}
      <div className="field"><label htmlFor="ag-title">{task ? "Task" : "Meeting"}</label>
        {task && !id ? <textarea id="ag-title" name="title" rows={2} required autoFocus defaultValue={values.title} placeholder="What needs doing? One per line adds several." />
          : <input id="ag-title" name="title" required autoFocus defaultValue={values.title} key={kind} placeholder={task ? "" : "Who or what is it about?"} />}</div>
      <div className="field"><label htmlFor="ag-project">Project</label>
        <select id="ag-project" name="projectId" defaultValue={values.projectId ?? ""}><option value="">No project</option>{projects.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select></div>
      <div className="ag-when">
        <div className="field"><label htmlFor="ag-date">{task ? "Due date" : "Date"}</label><input id="ag-date" name="date" type="date" min="2000-01-01" max="9999-12-31" required={!task || !!from} defaultValue={values.date ?? ""} /></div>
        <div className="field"><label htmlFor="ag-from">From</label><TimeSelect id="ag-from" name="from" label="From" value={from} onChange={changeFrom} controlled blank={task ? "Any time" : "–"} /></div>
        <div className="field"><label htmlFor="ag-to">To</label><TimeSelect id="ag-to" name="to" label="To" value={to} onChange={setTo} controlled max={1440} /></div>
      </div>
      <div className="field"><label htmlFor="ag-notes">Notes</label><textarea id="ag-notes" name="notes" rows={2} defaultValue={values.notes ?? ""} /></div>
      {bad ? <p className="ag-err" role="alert">The end time must be after the start time.</p> : null}
      <div className="form-foot">
        {onCancel ? <OnSaved done={onCancel} /> : null}
        {onCancel ? <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button> : <a className="btn ghost" href={cancelHref ?? back}>Cancel</a>}
        <Submit disabled={bad}>{id ? "Save" : task ? "Add task" : "Add meeting"}</Submit>
      </div>
    </form>
  );
}

type AddDetail = { kind: "task" | "meeting"; date: string; from?: string; to?: string };
const EVT = "pip:add";
export const openAdd = (d: AddDetail) => window.dispatchEvent(new CustomEvent(EVT, { detail: d }));

/** Any button that opens the popup. */
export function AddButton({ children, className = "btn", title, label, ...d }: AddDetail & { children: React.ReactNode; className?: string; title?: string; label?: string }) {
  return <button type="button" className={className} title={title} aria-label={label} onClick={() => openAdd(d)}>{children}</button>;
}

/** The popup itself: put one on the page. */
export function AgendaDialog({ projects, back }: { projects: Opt[]; back: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [d, setD] = useState<(AddDetail & { n: number }) | null>(null);
  useEffect(() => {
    let n = 0;
    const on = (e: Event) => { setD({ ...(e as CustomEvent<AddDetail>).detail, n: ++n }); ref.current?.showModal(); };
    window.addEventListener(EVT, on);
    return () => window.removeEventListener(EVT, on);
  }, []);
  const close = useCallback(() => { ref.current?.close(); setD(null); }, []);
  return (
    <dialog ref={ref} className="ag-dialog" aria-label="Add to agenda" onClose={() => setD(null)} onClick={(e) => { if (e.target === ref.current) close(); }}>
      {d ? <AgendaForm key={d.n} pickKind kind={d.kind} projects={projects} back={back} values={{ date: d.date, from: d.from, to: d.to }} onCancel={close} /> : null}
    </dialog>
  );
}
