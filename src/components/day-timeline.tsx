"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { completeTask } from "@/server/actions";
import { hhmm } from "@/lib/dubai";
import { layoutDay, type TimedItem } from "@/lib/day-layout";
import { openAdd } from "./agenda-form";

const HOUR = 56; // px
const DAY_START = 7, DAY_END = 24;

/** 07:00 – 24:00. Items are drawn to scale; drag over empty hours to add something there (on touch: press, hold, drag). */
export function DayTimeline({ date, items, back, now }: { date: string; items: TimedItem[]; back: string; now: number | null }) {
  const first = Math.min(DAY_START, ...items.map((i) => Math.floor(i.from / 60)));
  const top = (min: number) => ((min - first * 60) / 60) * HOUR;
  const hours = Array.from({ length: DAY_END - first }, (_, i) => first + i);
  const blocks = useMemo(() => layoutDay(items), [items]);
  const area = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<{ a: number; b: number } | null>(null);
  const drag = useRef<{ start: number; b: number; active: boolean; timer?: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);

  const slotAt = (y: number) => { const r = area.current!.getBoundingClientRect(); return Math.max(first * 60, Math.min(DAY_END * 60 - 30, first * 60 + Math.floor(((y - r.top) / HOUR) * 2) * 30)); };
  const range = (s: number, e: number) => (e >= s ? { a: s, b: e + 30 } : { a: e, b: s + 30 });

  // While a touch drag is active the page must not scroll
  useEffect(() => {
    const el = area.current; if (!el) return;
    const stop = (e: TouchEvent) => { if (drag.current?.active) e.preventDefault(); };
    el.addEventListener("touchmove", stop, { passive: false });
    return () => el.removeEventListener("touchmove", stop);
  }, []);

  const begin = (s: number) => { if (drag.current) drag.current.active = true; setSel(range(s, s)); };
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".tl-block")) return;
    const start = slotAt(e.clientY);
    drag.current = { start, b: start, active: false, x: e.clientX, y: e.clientY };
    if (e.pointerType === "touch") drag.current.timer = setTimeout(() => begin(start), 350);
    else { e.currentTarget.setPointerCapture(e.pointerId); begin(start); }
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    if (!d.active) { if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) cancel(); return; }
    d.b = slotAt(e.clientY); setSel(range(d.start, d.b));
  };
  const cancel = () => { clearTimeout(drag.current?.timer); drag.current = null; setSel(null); };
  const up = () => {
    const d = drag.current; if (!d) return;
    clearTimeout(d.timer);
    let { a, b } = range(d.start, d.b);
    if (d.b === d.start) { a = Math.floor(a / 60) * 60; b = a + 60; } // a tap or click = that hour
    drag.current = null; setSel(null);
    openAdd({ kind: "task", date, from: hhmm(a), to: hhmm(b) });
  };

  return (
    <div className="tl">
      <div className="tl-hours" aria-hidden>{hours.map((h) => <span key={h} style={{ height: HOUR }}>{String(h).padStart(2, "0")}:00</span>)}<span className="end">24:00</span></div>
      <div ref={area} className="tl-area" style={{ height: hours.length * HOUR, backgroundSize: `100% ${HOUR}px` }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onContextMenu={(e) => { if (drag.current) e.preventDefault(); }}>
        {now !== null && now >= first * 60 ? <div className="tl-now" style={{ top: top(now) }} /> : null}
        {blocks.map((b) => (
          <div key={b.items[0].id} className={`tl-block ${b.kind}${b.items[0].cancelled ? " cancelled" : ""}`} data-from={hhmm(b.from)} data-to={hhmm(b.to)}
            style={{ top: top(b.from), height: Math.max(22, top(b.to) - top(b.from) - 2), left: `calc(${(b.col / b.cols) * 100}% + 4px)`, width: `calc(${100 / b.cols}% - 8px)` }}>
            <span className="tl-t">{hhmm(b.from)} – {hhmm(b.to)}</span>
            {b.items.map((i) => (
              <div key={i.id} className="tl-i">
                {i.kind === "task" ? <form action={completeTask.bind(null, i.id, back)}><button type="submit" className="cal-tick" title="Mark done" aria-label={`Mark “${i.title}” done`} /></form> : null}
                <Link href={i.href} title={[i.title, i.meta].filter(Boolean).join(" — ")}><b>{i.title}</b>{i.meta ? <span> · {i.meta}</span> : null}</Link>
              </div>))}
          </div>))}
        {sel ? <div className="tl-sel" style={{ top: top(sel.a), height: top(sel.b) - top(sel.a) }}>{hhmm(sel.a)} – {hhmm(sel.b)}</div> : null}
      </div>
    </div>
  );
}
