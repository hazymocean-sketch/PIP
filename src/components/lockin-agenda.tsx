"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { addWork, editWork, removeWork, setMeetingStep, tickRoutine, tickWork } from "@/server/lockin-actions";
import { BIZ, buildDay, clock, MEETING_STEPS, routine, routineStats, workStats, type Block, type Item, type Prayers, type Row } from "@/lib/lockin";
import { label } from "@/lib/dubai";
import { buildHours } from "@/lib/lockin-hours";
import { LockinHours } from "./lockin-hours";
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

type Sheet = { from: number | null; to: number | null; item?: Item };
type Props = { days: string[]; items: Item[]; ticks: string[]; prayers: Record<string, Prayers>; today: string; start: string; message: string | null; projects: { value: string; label: string }[]; eyebrow: string; title: string; prev: string; next: string };

export function LockinAgenda(p: Props) {
  const router = useRouter();
  const [day, setDay] = useState(p.start), [sheet, setSheet] = useState<Sheet | null>(null), [err, setErr] = useState("");
  const [busy, run] = useTransition();
  // What was just pressed, shown at once; dropped when the server's answer arrives
  const [draft, setDraft] = useState<Record<string, boolean>>({});
  useEffect(() => { if (!busy) setDraft({}); }, [p.items, p.ticks, busy]);
  // Same data as PIP: look again when coming back to the app, and every 5 minutes
  useEffect(() => {
    const again = () => { if (document.visibilityState === "visible") router.refresh(); };
    document.addEventListener("visibilitychange", again); const t = setInterval(again, 5 * 60_000);
    return () => { document.removeEventListener("visibilitychange", again); clearInterval(t); };
  }, [router]);

  const items = useMemo(() => p.items.map((i) => { const d = draft[`${i.kind}-${i.id}`]; return d === undefined ? i : { ...i, done: d }; }), [p.items, draft]);
  const ticks = useMemo(() => { const s = new Set(p.ticks); for (const [k, v] of Object.entries(draft)) if (k.startsWith("r|")) { if (v) s.add(k.slice(2)); else s.delete(k.slice(2)); } return s; }, [p.ticks, draft]);
  const blocks = useMemo(() => buildDay(day, items, ticks, p.prayers[day]), [day, items, ticks, p.prayers]);
  const hours = useMemo(() => buildHours(day, items, ticks, p.prayers[day]), [day, items, ticks, p.prayers]);
  const week = p.days.map((d) => workStats(d, items)).reduce((a, s) => ({ done: a.done + s.done, total: a.total + s.total }), { done: 0, total: 0 });
  const rs = routineStats(blocks), note = routine(day).note;

  const act = (fn: () => Promise<{ ok: true } | { ok: false; error: string }>, after?: () => void) => run(async () => {
    setErr("");
    try { const r = await fn(); if (r.ok) { after?.(); run(() => router.refresh()); return; } // always read again: changing the address can make Next drop a save's own update
      setErr(r.error); } catch { setErr("Not saved. Check your connection and try again."); }
    setDraft({});
  });
  const tick = (r: Row, done: boolean) => {
    if (r.kind === "routine") { setDraft((x) => ({ ...x, [`r|${r.day}|${r.id}`]: done })); act(() => tickRoutine(r.day, r.id, done)); }
    else if (r.kind !== "moved") { const kind = r.kind; setDraft((x) => ({ ...x, [`${kind}-${r.id}`]: done })); act(() => tickWork(kind, r.id, done)); }
  };
  const open = (r: Row) => { const item = items.find((i) => i.kind === "task" && i.id === r.id); if (item) setSheet({ from: item.orig < item.day ? null : item.at, to: item.orig < item.day ? null : item.end, item }); };
  const closeSheet = useCallback(() => setSheet(null), []);
  const pick = (d: string) => { if (d === day) return; setDay(d); window.history.replaceState(null, "", url(d)); };

  const line = (r: Row) => r.kind === "moved" ? (
    <li key={r.key} className={cx(c.task, c.moved)}><label><span className={c.arrow}>→</span><span className={c.txt}><span className={c.t}>{r.proj ? <><span className={c.proj}>{r.proj}</span> · </> : null}{r.text}</span> <span className={c.from}>{r.sub}</span></span></label></li>
  ) : (
    <li key={r.key} data-item={r.text} className={cx(c.task, r.done && c.done, r.kind === "task" && c.x)}>
      <label><input type="checkbox" checked={r.done} onChange={(e) => tick(r, e.target.checked)} /><span className={c.txt}>
        {r.from ? <span className={cx(c.tag, c.fwdtag)}>↪ From {r.from}</span> : null}
        {r.label ? <span className={cx(c.tag, r.tag === "learn" ? c.life : r.tag ? c[r.tag] : c.all)}>{r.label}</span> : null}
        {r.top ? <span className={cx(c.tag, c.flag)}>Top</span> : null}
        <span className={c.t}>{r.proj ? <><span className={c.proj}>{r.proj}</span> · </> : null}{r.text}</span>{r.sub ? <span className={c.sub}>{r.kind === "meeting" ? `Meeting, ${r.sub}` : r.sub}</span> : null}
        {r.meet ? <span className={c.mrow}><span className={c.mlbl}>Meeting</span><select className={c.mst} data-v={r.step} aria-label={`Meeting status: ${r.text}`} value={r.step ?? ""} onClick={(e) => e.preventDefault()} onChange={(e) => { const v = e.target.value; act(() => setMeetingStep(r.id, v)); }}>{MEETING_STEPS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></span> : null}
      </span></label>
      {r.kind === "task" ? <span className={c.acts2}>{!r.done ? <button type="button" className={c.set} aria-label={`Set a time for ${r.text}`} onClick={() => open(r)}>Set time</button> : null}
        {r.own ? <button type="button" className={c.del} aria-label={`Remove ${r.text}`} onClick={() => act(() => removeWork(r.id))}>×</button> : null}</span> : null}
    </li>
  );
  const block = (b: Block) => (
    <section key={b.key} className={cx(c.block, b.cls === "slim" && c.slim, b.cls === "fwd" && c.fwd)}>
      <div className={c.time}>{b.time}</div>
      <div style={{ minWidth: 0 }}>{b.title ? <h3 className={c.bhead}>{b.title}</h3> : null}<ul className={c.tasks}>{b.rows.map(line)}</ul>
      </div>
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
    <main>
      {hours.lists.map(block)}
      {hours.early.map((r) => <section key={r.key} className={cx(c.block, c.slim)}><div className={c.time}>{r.sub}</div><ul className={c.tasks}>{line({ ...r, sub: undefined })}</ul></section>)}
      <LockinHours key={day} day={day} today={p.today} h={hours} tick={tick} open={open} add={(from, to) => setSheet({ from, to })} />
    </main>
    <button type="button" className={c.fab} aria-label="Add a task" onClick={() => setSheet({ from: null, to: null })}>+</button>
    {sheet ? <WorkSheet p={p} day={day} busy={busy} sheet={sheet.item ? { ...sheet, item: items.find((i) => i.id === sheet.item!.id) ?? sheet.item } : sheet} close={closeSheet} error={err} step={(v) => act(() => setMeetingStep(sheet.item!.id, v), closeSheet)} remove={() => act(() => removeWork(sheet.item!.id), closeSheet)}
      save={(v) => act(() => (sheet.item ? editWork(sheet.item.id, v) : addWork(v)), () => { setSheet(null); if (p.days.includes(v.day)) pick(v.day); })} /> : null}
  </>);
}

const TIMES = Array.from({ length: 97 }, (_, i) => i * 15);

/** Add a task, or open one to change its day, start and end. */
function WorkSheet({ p, day, busy, sheet, close, save, step, remove, error }: { p: Props; day: string; busy: boolean; sheet: Sheet; close: () => void; save: (v: Parameters<typeof addWork>[0]) => void; step: (v: string) => void; remove: () => void; error: string }) {
  const i = sheet.item;
  const [from, setFrom] = useState(sheet.from), [to, setTo] = useState(sheet.to);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") close(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [close]);
  const start = (v: string) => { // the end follows, keeping the length (one hour to begin with)
    if (v === "") { setFrom(null); setTo(null); return; }
    const n = Number(v); setTo(Math.min(1440, n + (from !== null && to !== null ? to - from : 60))); setFrom(n);
  };
  const times = [...new Set([...TIMES, from ?? 0, to ?? 0])].sort((a, b) => a - b), bad = from !== null && to !== null && to <= from;
  return (
    <div className={c.sheet} role="dialog" aria-modal="true" aria-label={i ? "Change task" : "Add a task"} onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <form onSubmit={(e) => { e.preventDefault(); if (bad) return; const f = new FormData(e.currentTarget);
        save({ day: String(f.get("day")), from, to, biz: String(f.get("biz")), projectId: String(f.get("project")), text: String(f.get("text")), top: f.has("top"), meet: f.has("meet") }); }}>
        <h2>{i ? "Change task" : "Add a task"}</h2>
        <label className={c.f}>Task<input type="text" name="text" placeholder="What needs doing?" autoComplete="off" maxLength={300} required autoFocus={!i} defaultValue={i?.text} /></label>
        <div className={c.three}>
          <label className={c.f}>Day<select name="day" defaultValue={day}>{p.days.map((x) => <option key={x} value={x}>{label(x, { weekday: "short", day: "numeric", month: "short" }).replace(",", "")}</option>)}</select></label>
          <label className={c.f}>Starts<select name="from" value={from ?? ""} onChange={(e) => start(e.target.value)}><option value="">Any time</option>{times.filter((t) => t < 1440).map((t) => <option key={t} value={t}>{clock(t)}</option>)}</select></label>
          <label className={c.f}>Ends<select name="to" value={to ?? ""} disabled={from === null} onChange={(e) => setTo(e.target.value === "" ? null : Number(e.target.value))}><option value="">–</option>{times.filter((t) => t > (from ?? 0)).map((t) => <option key={t} value={t}>{clock(t)}</option>)}</select></label>
        </div>
        <div className={c.two}>
          <label className={c.f}>Business<select name="biz" defaultValue={i ? (i.own ? i.biz ?? "" : "") : "moog"}>{i && !i.own ? <option value="">From the project</option> : null}{Object.entries(BIZ).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
          <label className={c.f}>Project (optional)<select name="project" defaultValue={i?.projectId ?? ""}><option value="">No project</option>{p.projects.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select></label>
        </div>
        <div className={c.two}><label className={c.chk}><input type="checkbox" name="top" defaultChecked={i?.top} /> Top priority</label><label className={c.chk}><input type="checkbox" name="meet" defaultChecked={i?.meet} /> Meeting</label></div>
        {i?.meet ? <label className={c.f}>Meeting status<select value={i.step} disabled={busy} onChange={(e) => step(e.target.value)}>{MEETING_STEPS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label> : null}
        {error ? <p className={cx(c.plannote, c.warn)} role="alert">{error}</p> : null}
        <div className={c.acts}>{i?.own ? <button type="button" className={c.gone} onClick={remove} disabled={busy}>Remove</button> : null}<button type="button" onClick={close}>Cancel</button><button type="submit" className={c.go} disabled={busy}>{busy ? "Saving…" : i ? "Save" : "Add"}</button></div>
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
