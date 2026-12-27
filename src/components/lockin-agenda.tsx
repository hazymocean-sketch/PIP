"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { addWork, removeWork, setMeetingStep, tickRoutine, tickWork } from "@/server/lockin-actions";
import { BIZ, buildDay, MEETING_STEPS, routine, routineStats, workSlots, workStats, type Block, type Item, type Prayers, type Row } from "@/lib/lockin";
import { label } from "@/lib/dubai";
import c from "./lockin.module.css";

const cx = (...x: (string | false | null | undefined)[]) => x.filter(Boolean).join(" ");
const url = (d: string, view?: string) => `/lockin/agenda?d=${d}${view ? `&view=${view}` : ""}`;
type Stats = { done: number; total: number };

export function LockinHead({ view, day, eyebrow, title, prev, next, now, stats, routineLine }: { view: "week" | "month"; day: string; eyebrow: string; title: string; prev: string; next: string; now: string | null; stats: Stats; routineLine?: string }) {
  const v = view === "month" ? "month" : undefined;
  return (
    <header>
      <div className={c.top}><span className={c.eyebrow}>LOCKIN.MODE · Mohamed · {eyebrow}</span><nav className={c.nav}><Link href="/lockin" className={c.quiet}>Menu</Link><Link href="/" className={c.quiet}>← PIP</Link></nav></div>
      <div className={c.whead}><h1>{title}</h1><div className={c.nav}>{now ? <Link className={c.now} href={url(now, v)}>{view === "month" ? "This month" : "This week"}</Link> : null}<Link href={url(prev, v)} aria-label={`Previous ${view}`}>‹</Link><Link href={url(next, v)} aria-label={`Next ${view}`}>›</Link></div></div>
      <div className={c.prog}><div className={c.bar}><i style={{ width: `${stats.total ? (stats.done / stats.total) * 100 : 0}%` }} /></div><span>{stats.done} / {stats.total} done</span>{routineLine ? <span>{routineLine}</span> : null}</div>
      <div className={c.row}>
        <div className={c.legend}><span className={cx(c.tag, c.moog)}>MOOG</span><span className={cx(c.tag, c.calibro)}>Calibro</span><span className={cx(c.tag, c.all)}>Both</span><span className={cx(c.tag, c.flag)}>Top priority</span><span className={cx(c.tag, c.life)}>Personal</span><span className={cx(c.tag, c.pray)}>Prayer</span></div>
        <div className={c.seg} role="group" aria-label="View"><SegLink on={view === "week"} href={url(day)}>Week</SegLink><SegLink on={view === "month"} href={url(day, "month")}>Month</SegLink></div>
      </div>
    </header>
  );
}
function SegLink({ on, href, children }: { on: boolean; href: string; children: string }) {
  const router = useRouter();
  return <button type="button" aria-pressed={on} onClick={() => { if (!on) router.push(href); }}>{children}</button>;
}

type Props = { days: string[]; items: Item[]; ticks: string[]; prayers: Record<string, Prayers>; today: string; start: string; message: string | null; projects: { value: string; label: string }[]; eyebrow: string; title: string; prev: string; next: string };

export function LockinAgenda(p: Props) {
  const router = useRouter();
  const [day, setDay] = useState(p.start), [sheet, setSheet] = useState(false), [err, setErr] = useState("");
  const [busy, run] = useTransition();
  // What was just pressed, shown at once; dropped when the server's answer arrives
  const [draft, setDraft] = useState<Record<string, boolean>>({});
  useEffect(() => { setDraft({}); }, [p.items, p.ticks]);
  // Same data as PIP: look again when coming back to the app, and every 5 minutes
  useEffect(() => {
    const again = () => { if (document.visibilityState === "visible") router.refresh(); };
    document.addEventListener("visibilitychange", again); const t = setInterval(again, 5 * 60_000);
    return () => { document.removeEventListener("visibilitychange", again); clearInterval(t); };
  }, [router]);

  const items = useMemo(() => p.items.map((i) => { const d = draft[`${i.kind}-${i.id}`]; return d === undefined ? i : { ...i, done: d }; }), [p.items, draft]);
  const ticks = useMemo(() => { const s = new Set(p.ticks); for (const [k, v] of Object.entries(draft)) if (k.startsWith("r|")) { if (v) s.add(k.slice(2)); else s.delete(k.slice(2)); } return s; }, [p.ticks, draft]);
  const blocks = useMemo(() => buildDay(day, items, ticks, p.prayers[day]), [day, items, ticks, p.prayers]);
  const week = p.days.map((d) => workStats(d, items)).reduce((a, s) => ({ done: a.done + s.done, total: a.total + s.total }), { done: 0, total: 0 });
  const rs = routineStats(blocks), note = routine(day).note;

  const act = (fn: () => Promise<{ ok: true } | { ok: false; error: string }>, after?: () => void) => run(async () => {
    setErr("");
    try { const r = await fn(); if (r.ok) { after?.(); return; } setErr(r.error); } catch { setErr("Not saved. Check your connection and try again."); }
    setDraft({});
  });
  const tick = (r: Row, done: boolean) => {
    if (r.kind === "routine") { setDraft((x) => ({ ...x, [`r|${r.day}|${r.id}`]: done })); act(() => tickRoutine(r.day, r.id, done)); }
    else if (r.kind !== "moved") { const kind = r.kind; setDraft((x) => ({ ...x, [`${kind}-${r.id}`]: done })); act(() => tickWork(kind, r.id, done)); }
  };
  const pick = (d: string) => { setDay(d); window.history.replaceState(null, "", url(d)); };

  const line = (r: Row) => r.kind === "moved" ? (
    <li key={r.key} className={cx(c.task, c.moved)}><label><span className={c.arrow}>→</span><span className={c.txt}><span className={c.t}>{r.proj ? <><span className={c.proj}>{r.proj}</span> · </> : null}{r.text}</span> <span className={c.from}>{r.sub}</span></span></label></li>
  ) : (
    <li key={r.key} className={cx(c.task, r.done && c.done, r.own && c.x)}>
      <label><input type="checkbox" checked={r.done} onChange={(e) => tick(r, e.target.checked)} /><span className={c.txt}>
        {r.from ? <span className={cx(c.tag, c.fwdtag)}>↪ From {r.from}</span> : null}
        {r.label ? <span className={cx(c.tag, r.tag === "learn" ? c.life : r.tag ? c[r.tag] : c.all)}>{r.label}</span> : null}
        {r.top ? <span className={cx(c.tag, c.flag)}>Top</span> : null}
        <span className={c.t}>{r.proj ? <><span className={c.proj}>{r.proj}</span> · </> : null}{r.text}</span>{r.sub ? <span className={c.sub}>{r.kind === "meeting" ? `Meeting, ${r.sub}` : r.sub}</span> : null}
        {r.meet ? <span className={c.mrow}><span className={c.mlbl}>Meeting</span><select className={c.mst} data-v={r.step} aria-label={`Meeting status: ${r.text}`} value={r.step ?? ""} onClick={(e) => e.preventDefault()} onChange={(e) => { const v = e.target.value; act(() => setMeetingStep(r.id, v)); }}>{MEETING_STEPS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></span> : null}
      </span></label>
      {r.own ? <button type="button" className={c.del} aria-label={`Remove ${r.text}`} onClick={() => act(() => removeWork(r.id))}>×</button> : null}
    </li>
  );
  const block = (b: Block) => (
    <section key={b.key} className={cx(c.block, b.cls === "slim" && c.slim, b.cls === "fwd" && c.fwd)}>
      <div className={c.time}>{b.time}</div>
      <div style={{ minWidth: 0 }}>{b.title ? <h3 className={c.bhead}>{b.title}</h3> : null}<ul className={c.tasks}>{b.rows.map(line)}</ul>
        {b.learn ? <Link className={c.open} href="/lockin/level">Open LEVEL.MODE</Link> : null}{b.empty ? <p className={c.mnote}>Nothing planned. Tap + to add a task.</p> : null}</div>
    </section>
  );

  return (<>
    <LockinHead view="week" day={day} eyebrow={p.eyebrow} title={p.title} prev={p.prev} next={p.next} now={p.days.includes(p.today) ? null : p.today} stats={week} routineLine={`Routine ${rs.done} / ${rs.total}`} />
    <div className={c.tabs} role="tablist" aria-label="Days">{p.days.map((d) => { const s = workStats(d, items); return (
      <button key={d} type="button" role="tab" aria-selected={d === day} className={cx(c.tab, d === p.today && c.today)} onClick={() => pick(d)}>{label(d, { weekday: "short" })}<small>{Number(d.slice(8))}<br />{s.done}/{s.total}</small></button>); })}</div>
    {err ? <p className={cx(c.plannote, c.warn)} role="alert">{err}</p> : null}
    {p.message && day === p.today ? <p className={c.plannote}>{p.message}</p> : null}
    {note ? <p className={c.daynote} style={{ margin: 0 }}>{note}</p> : null}
    {!p.prayers[day] ? <p className={c.mnote}>Prayer times could not be read right now. They come back by themselves.</p> : null}
    <main>{blocks.map(block)}</main>
    <button type="button" className={c.fab} aria-label="Add a task" onClick={() => setSheet(true)}>+</button>
    {sheet ? <AddSheet p={p} day={day} busy={busy} close={() => setSheet(false)} save={(v) => act(() => addWork(v), () => { setSheet(false); pick(v.day); })} /> : null}
  </>);
}

function AddSheet({ p, day, busy, close, save }: { p: Props; day: string; busy: boolean; close: () => void; save: (v: Parameters<typeof addWork>[0]) => void }) {
  const [d, setD] = useState(day);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") close(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [close]);
  return (
    <div className={c.sheet} role="dialog" aria-modal="true" aria-label="Add a task" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <form onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget), at = String(f.get("at"));
        save({ day: d, at: at === "" ? null : Number(at), biz: String(f.get("biz")), projectId: String(f.get("project")), text: String(f.get("text")), top: f.has("top"), meet: f.has("meet") }); }}>
        <h2>Add a task</h2>
        <div className={c.two}>
          <label className={c.f}>Day<select value={d} onChange={(e) => setD(e.target.value)}>{p.days.map((x) => <option key={x} value={x}>{label(x, { weekday: "short", day: "numeric", month: "short" }).replace(",", "")}</option>)}</select></label>
          <label className={c.f}>Time<select name="at" key={d}><option value="">Any time</option>{workSlots(d).map((s) => <option key={s.a} value={s.a}>{s.label}</option>)}</select></label>
        </div>
        <div className={c.two}>
          <label className={c.f}>Business<select name="biz">{Object.entries(BIZ).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
          <label className={c.f}>Project (optional)<select name="project"><option value="">No project</option>{p.projects.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select></label>
        </div>
        <label className={c.f}>Task<input type="text" name="text" placeholder="What needs doing?" autoComplete="off" maxLength={300} required autoFocus /></label>
        <div className={c.two}><label className={c.chk}><input type="checkbox" name="top" /> Top priority</label><label className={c.chk}><input type="checkbox" name="meet" /> Meeting</label></div>
        <div className={c.acts}><button type="button" onClick={close}>Cancel</button><button type="submit" className={c.go} disabled={busy}>{busy ? "Adding…" : "Add"}</button></div>
      </form>
    </div>
  );
}

export function LockinMonth({ first, last, days, today }: { first: string; last: string; days: Record<string, { done: number; total: number; biz: string[]; flag: boolean }>; today: string }) {
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7, n = Number(last.slice(8));
  return (<>
    <div className={c.grid}>
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((x) => <div key={x} className={c.dow}>{x}</div>)}
      {Array.from({ length: lead }, (_, i) => <div key={`b${i}`} className={cx(c.cell, c.blank)} />)}
      {Array.from({ length: n }, (_, i) => { const d = `${first.slice(0, 8)}${String(i + 1).padStart(2, "0")}`, s = days[d]; return (
        <Link key={d} href={url(d)} className={cx(c.cell, (lead + i) % 7 === 6 && c.sun, d === today && c.today)} aria-label={`${label(d, { day: "numeric", month: "long" })}: ${s ? `${s.done} of ${s.total} tasks done` : "no tasks"}`}>{i + 1}
          {s ? <><span className={c.dots}>{s.flag ? <i className={cx(c.dot, c.flag)} /> : null}{s.biz.map((b) => <i key={b} className={cx(c.dot, c[b])} />)}</span><span className={c.cnt}>{s.done}/{s.total}</span><span className={c.mini}><i style={{ width: `${(s.done / s.total) * 100}%` }} /></span></> : null}
        </Link>); })}
    </div>
    <p className={c.mnote}>Tap a day to open it.</p>
  </>);
}
