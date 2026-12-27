"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { clock, span, type Row } from "@/lib/lockin";
import { HOUR, type Card, type Hours } from "@/lib/lockin-hours";
import c from "./lockin.module.css";

const cx = (...x: (string | false | null | undefined)[]) => x.filter(Boolean).join(" ");
const nowDubai = () => { const d = new Date(Date.now() + 4 * 3600_000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const hour = (h: number) => (h % 24 === 0 ? "12 AM" : h === 12 ? "12 PM" : h > 12 ? `${h - 12} PM` : `${h} AM`);

/** The day hour by hour. Everything is drawn from its start to its end; press an empty hour, or drag over several, to add a task there. */
export function LockinHours({ day, today, h, tick, open, add }: { day: string; today: string; h: Hours; tick: (r: Row, done: boolean) => void; open: (r: Row) => void; add: (from: number, to: number) => void }) {
  const y = (m: number) => ((m - h.first * 60) / 60) * HOUR;
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { if (day !== today) return; const f = () => setNow(nowDubai()); f(); const t = setInterval(f, 60_000); return () => clearInterval(t); }, [day, today]);

  // Press or drag to add (on touch: press, hold, then drag, so the page still scrolls)
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{ start: number; b: number; active: boolean; timer?: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const [sel, setSel] = useState<{ a: number; b: number } | null>(null);
  const slotAt = (py: number) => { const r = area.current!.getBoundingClientRect(); return Math.max(h.first * 60, Math.min(1410, h.first * 60 + Math.floor(((py - r.top) / HOUR) * 2) * 30)); };
  const range = (s: number, e: number) => (e >= s ? { a: s, b: e + 30 } : { a: e, b: s + 30 });
  useEffect(() => { const el = area.current; if (!el) return; const stop = (e: TouchEvent) => { if (drag.current?.active) e.preventDefault(); }; el.addEventListener("touchmove", stop, { passive: false }); return () => { el.removeEventListener("touchmove", stop); clearTimeout(drag.current?.timer); }; }, []);
  const begin = (s: number) => { if (drag.current) drag.current.active = true; setSel(range(s, s)); };
  const cancel = () => { clearTimeout(drag.current?.timer); drag.current = null; setSel(null); };
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("[data-card]")) return;
    const start = slotAt(e.clientY); drag.current = { start, b: start, active: false, x: e.clientX, y: e.clientY };
    if (e.pointerType === "touch") drag.current.timer = setTimeout(() => begin(start), 350); else { e.currentTarget.setPointerCapture(e.pointerId); begin(start); }
  };
  const move = (e: React.PointerEvent) => { const d = drag.current; if (!d) return; if (!d.active) { if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) cancel(); return; } d.b = slotAt(e.clientY); setSel(range(d.start, d.b)); };
  const up = () => { const d = drag.current; if (!d) return; let { a, b } = range(d.start, d.b); if (d.b === d.start) { a = Math.floor(a / 60) * 60; b = a + 60; } cancel(); add(a, b); };

  const card = (k: Card) => {
    const px = y(k.end) - y(k.from) - 2, tight = px < 46, many = k.rows.length > 1, tone = k.tone === "work" || k.tone === "meeting" ? (k.rows[0].tag === "life" ? "life" : k.rows[0].tag && !many ? k.rows[0].tag : many && k.rows.every((r) => r.tag === k.rows[0].tag) && k.rows[0].tag ? k.rows[0].tag : "all") : k.tone === "pray" ? "pray" : "life";
    return (
      <div key={k.key} data-card data-from={k.from} data-to={k.to} className={cx(c.card, c[tone], tight && c.tight, k.cols > 1 && c.half, tight && !many && px >= 34 && c.two2)} style={{ top: y(k.from) + 1, height: px, left: `calc(${(k.col / k.cols) * 100}% + ${k.col ? 2 : 0}px)`, width: `calc(${100 / k.cols}% - ${k.cols > 1 ? 2 : 0}px)` }}>
        {!tight && !(k.cols > 1 && px < 90 && k.tone === "life") ? <span className={c.when}>{k.time}</span> : null}
        {k.rows.map((r) => { const words = <>{tight && k.tone !== "life" && k.tone !== "learn" ? <span className={c.when}>{k.time}</span> : null}{r.top ? <span className={c.topmark}>Top</span> : null}<span className={r.done ? c.gone2 : undefined}>{r.proj ? `${r.proj} · ` : ""}{r.text}{r.sub ? ` · ${r.sub}` : ""}</span></>, one = tight || many ? c.one : undefined, title = `${k.time} ${r.proj ? `${r.proj}: ` : ""}${r.text}`; return (
          <div key={r.key} className={c.it} data-item={r.text}><input type="checkbox" checked={r.done} aria-label={`Done: ${r.text}`} onChange={(e) => tick(r, e.target.checked)} />
            {r.kind === "task" ? <button type="button" className={one} title={title} onClick={() => open(r)}>{words}</button> : r.kind === "meeting" ? <Link className={one} title={title} href={`/meetings/${r.id}/edit`}>{words}</Link> : k.tone === "learn" ? <Link className={one} title={title} href="/lockin/level">{words}</Link> : <span className={one} title={title}>{words}</span>}
          </div>); })}
      </div>);
  };

  const height = y(h.last), grid = { height, backgroundSize: `100% ${HOUR}px` };
  return (
    <section className={c.hours} aria-label="Hour by hour">
      <div className={c.lanes}>
        <div /><div className={c.lane}>Work</div><div className={c.lane}>Personal and prayer</div>
        <div className={c.scale} style={{ height }} aria-hidden>{Array.from({ length: 25 - h.first }, (_, i) => <span key={i} style={{ top: i * HOUR }}>{hour(h.first + i)}</span>)}</div>
        <div ref={area} className={cx(c.area, c.pickable)} data-lane="work" style={grid} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onContextMenu={(e) => { if (drag.current) e.preventDefault(); }}>
          {h.bands.map((b) => <div key={b.from} className={c.band} style={{ top: y(b.from), height: y(b.to) - y(b.from) }}>{b.empty ? <p>Tap to add a task</p> : null}</div>)}
          {h.pauses.map((b) => <div key={b.from} className={c.pause} style={{ top: y(b.from), height: y(b.to) - y(b.from) }} title={`Work pauses until ${clock(b.to)}`} />)}
          {h.work.map(card)}
          {sel ? <div className={c.sel} style={{ top: y(sel.a), height: y(sel.b) - y(sel.a) }}>{span(sel.a, sel.b)}</div> : null}
          {now !== null && now >= h.first * 60 ? <div className={c.now2} style={{ top: y(now) }} /> : null}
        </div>
        <div className={c.area} data-lane="life" style={grid}>{h.life.map(card)}{now !== null && now >= h.first * 60 ? <div className={c.now2} style={{ top: y(now) }} /> : null}</div>
      </div>
    </section>
  );
}
