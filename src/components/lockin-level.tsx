"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { tickLevel } from "@/server/lockin-actions";
import { buildLevelWeek, buildPlan, LAST, levelStats, type Line } from "@/lib/level";
import { CHANNELS } from "@/lib/level-plan";
import c from "./lockin.module.css";

const cx = (...x: (string | false | null | undefined)[]) => x.filter(Boolean).join(" ");
const url = (n: number, plan?: boolean) => `/lockin/level?w=${n}${plan ? "&view=plan" : ""}`;

export function LockinLevel({ week, now, plan, ticks: saved, today }: { week: number; now: number; plan: boolean; ticks: string[]; today: string }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Record<string, boolean>>({}), [err, setErr] = useState(""), [busy, run] = useTransition();
  useEffect(() => { if (!busy) setDraft({}); }, [saved, busy]);
  useEffect(() => {
    const again = () => { if (document.visibilityState === "visible") router.refresh(); };
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [router]);
  const ticks = useMemo(() => { const s = new Set(saved); for (const [k, v] of Object.entries(draft)) if (v) s.add(k); else s.delete(k); return s; }, [saved, draft]);
  const s = levelStats(ticks), w = buildLevelWeek(week, today, ticks);
  const tick = (key: string, done: boolean) => { setDraft((x) => ({ ...x, [key]: done })); run(async () => {
    setErr("");
    try { const r = await tickLevel(key, done); if (r.ok) { run(() => router.refresh()); return; } setErr(r.error); } catch { setErr("Not saved. Check your connection and try again."); }
    setDraft({});
  }); };
  const line = (l: Line) => (
    <li key={l.key} className={cx(c.task, c.vid, l.done && c.done)} data-level={l.key}>
      <label><input type="checkbox" checked={l.done} onChange={(e) => tick(l.key, e.target.checked)} /><span className={c.txt}><span className={c.t}>{l.text}</span>{l.sub ? <span className={c.ch}>{l.sub}</span> : null}</span></label>
      {l.href ? <a className={c.play} href={l.href} target="_blank" rel="noopener noreferrer" aria-label={`Play ${l.text} on YouTube, ${l.min} minutes`}>{l.min} min<svg width="9" height="10" viewBox="0 0 9 10" aria-hidden="true"><path d="M0 0l9 5-9 5z" fill="currentColor" /></svg></a> : null}
    </li>);
  return (<>
    <header>
      <div className={c.top}><span className={c.eyebrow}>LOCKIN.MODE · 2027</span><nav className={c.nav}><Link href="/lockin" className={c.quiet}>Menu</Link><Link href="/" className={c.quiet}>← PIP</Link></nav></div>
      <div className={c.whead}><h1>{plan ? "January to April" : `Week ${week}`}</h1>{plan ? null : <div className={c.nav}>{week !== now ? <Link className={c.now} href={url(now)}>This week</Link> : null}{week > 1 ? <Link href={url(week - 1)} aria-label="Previous week">‹</Link> : null}{week < LAST ? <Link href={url(week + 1)} aria-label="Next week">›</Link> : null}</div>}</div>
      <div className={c.prog}><div className={c.bar}><i style={{ width: `${(s.seen / s.videos) * 100}%` }} /></div><span>{s.seen} / {s.videos} videos</span><span>{s.results} / {s.weeks} results</span></div>
      <div className={c.row}><span className={c.mnote}>{plan ? "Tap a week to open it" : `${w.dates} · ${w.part}`}</span>
        <div className={c.seg} role="group" aria-label="View"><button type="button" aria-pressed={!plan} onClick={() => { if (plan) router.push(url(week)); }}>Week</button><button type="button" aria-pressed={plan} onClick={() => { if (!plan) router.push(url(week, true)); }}>Plan</button></div></div>
    </header>
    {err ? <p className={cx(c.plannote, c.warn)} role="alert">{err}</p> : null}
    {plan ? <div>
      {buildPlan(ticks).map((p) => <section key={p.name} className={c.block}><div className={c.time}>{p.dates}</div><div><h3 className={c.bhead}>{p.name}</h3><p className={c.mnote}>{p.goal}</p>
        <ul className={c.weeks}>{p.weeks.map((x) => <li key={x.n}><Link href={url(x.n)} className={cx(c.wk, x.done && c.fin, x.n === now && c.cur)}><span className={c.wn}>Week {x.n}</span><span>{x.text}</span><span className={c.wd}>{x.stat}</span></Link></li>)}</ul></div></section>)}
      <section className={c.block}><div className={c.time}>When you need more</div><div><h3 className={c.bhead}>Channels to follow</h3>
        <ul className={c.weeks}>{CHANNELS.map(([goal, ...links]) => <li key={goal} className={c.chan}><span>{goal}</span><span>{links.map(([name, h]) => <a key={h} href={`https://www.youtube.com/@${h}`} target="_blank" rel="noopener noreferrer">{name}</a>)}</span></li>)}</ul></div></section>
    </div> : <div>
      {w.blocks.map((b) => <section key={b.key} className={cx(c.block, b.late && c.fwd)}><div className={c.time}>{b.time}</div><div><h3 className={c.bhead}>{b.title}</h3>{b.lines.length ? <ul className={c.tasks}>{b.lines.map(line)}</ul> : null}{b.note ? <p className={cx(c.mnote, b.lines.length > 0 && c.after)}>{b.note}</p> : null}</div></section>)}
      <section className={c.block}><div className={c.time}>Every weekday</div><div><h3 className={c.bhead}>{w.month} habits</h3><ul className={c.habits}>{["Body", "Tone", "Network"].map((k, i) => <li key={k}><span className={cx(c.tag, c.life)}>{k}</span>{w.habits[i]}</li>)}</ul></div></section>
    </div>}
  </>);
}
