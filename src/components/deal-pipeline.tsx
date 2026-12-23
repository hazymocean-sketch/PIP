import type React from "react";
import Link from "next/link";
import * as C from "@/lib/constants";
import { Badge, fmtDate } from "./ui";
import { completeTask, moveDealAction, reopenTask } from "@/server/actions";
import { LOST_REASONS } from "@/server/live";

import { columnsFor, tasksByColumn, type Deal, type PTask, type Stage } from "@/lib/pipeline";
import type { UpcomingItem } from "@/lib/won";

export type WonInfo = { id: string; name: string; upcoming: UpcomingItem[] };
export type { Deal, PTask, Stage };

const money = (v?: string | null) => { if (!v) return null; const n = Number(v); return n >= 1e6 ? `AED ${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `AED ${Math.round(n / 1e3)}K` : `AED ${Math.round(n)}`; };

/** One deal: its pipeline as columns from first stage to Won / Lost. Click a column to move the deal there. */
export function DealPipeline({ deal, stages, back, showProject = false, tasks, showTasks = false, won }: { deal: Deal; stages: Stage[]; back: string; showProject?: boolean; tasks?: PTask[]; showTasks?: boolean; won?: WonInfo }) {
  const { cols, current } = columnsFor(deal, stages);
  const byCol = tasksByColumn(cols, current, tasks ?? []);
  const isLost = cols[current]?.lost, isWon = cols[current]?.won;
  const today = new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10);
  const all = tasks ?? [];
  const doneN = all.filter((t) => t.status === "done").length;
  const lateN = all.filter((t) => t.status !== "done" && t.status !== "cancelled" && t.due_date && t.due_date < today).length;
  const addHref = (stage?: string) => `/tasks/new?opportunityId=${deal.id}${deal.project_id ? `&projectId=${deal.project_id}` : ""}${stage ? `&stage=${encodeURIComponent(stage)}` : ""}&back=${encodeURIComponent(back)}`;
  return (
    <div className="deal">
      <div className="deal-h">
        <div>
          <Link className="deal-title" href={`/opportunities/${deal.id}`}>{showProject && deal.project ? deal.project : deal.title}</Link>
          <div className="deal-meta">
            {deal.ventures || deal.venture ? <Badge tone="outline">{deal.ventures ?? deal.venture}</Badge> : <span className="faint">No venture</span>}
            {money(deal.estimated_value) ? <span className="num">{money(deal.estimated_value)}</span> : <span className="faint">No value yet</span>}
            {deal.next_action ? <span>Next: {deal.next_action}{deal.follow_up_date ? <span style={deal.follow_up_date < today && !isWon && !isLost ? { color: "var(--bad)" } : undefined}> · {fmtDate(deal.follow_up_date)}</span> : null}</span> : null}
            {showProject && deal.project_id ? <Link className="link" href={`/pipeline?project=${deal.project_id}`}>Tasks by stage</Link> : null}
            {all.length ? <span>{all.length} task{all.length === 1 ? "" : "s"} · {doneN} done{lateN ? <span style={{ color: "var(--bad)" }}> · {lateN} overdue</span> : null}</span> : null}
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}><Link className="btn sm" href={addHref(cols[current] && !cols[current].lost ? cols[current].label : undefined)}>+ Task</Link><Link className="btn sm" href={`/meetings/new?opportunityId=${deal.id}${deal.project_id ? `&projectId=${deal.project_id}` : ""}&title=${encodeURIComponent(`Meeting — ${deal.project ?? deal.title}`)}&back=${encodeURIComponent(back)}`}>Plan meeting</Link></div>
      </div>
      <div className="strip" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}>
        {cols.map((c, i) => {
          const list = byCol[i];
          const col = (el: React.ReactNode) => (
            <div key={c.key} className={`stg-col${i === current ? " cur" : ""}`}>
              {el}
              {showTasks ? <div className="stg-tasks">
                {list.map((t) => {
                  const done = t.status === "done" || t.status === "cancelled";
                  const late = !done && t.due_date && t.due_date < today;
                  return <div key={t.id} className={`stg-task${done ? " done" : ""}`}>
                    <form action={(done ? reopenTask : completeTask).bind(null, t.id, back)}><button type="submit" className="stg-tick" title={done ? "Reopen task" : "Mark done"} aria-label={done ? `Reopen “${t.title}”` : `Mark “${t.title}” done`} /></form>
                    <Link href={`/tasks/${t.id}/edit?back=${encodeURIComponent(back)}`} className="stg-task-b"><span className="x">{t.title}</span>
                      <span className={`d${late ? " late" : ""}`}>{done ? (t.completed_at ? `Done ${fmtDate(t.completed_at)}` : "Done") : t.due_date ? `${late ? "Overdue · " : "Due "}${fmtDate(t.due_date)}` : "No due date"}</span></Link>
                  </div>;
                })}
                {!list.length && !c.lost ? <div className="stg-empty">No tasks</div> : null}
                {!c.lost ? <Link className="stg-add" href={addHref(c.label)}>{i === current ? "+ Add task here" : "+ Add"}</Link> : null}
              </div> : list.length ? <div className="stg-count">{list.filter((t) => t.status !== "done").length ? `${list.filter((t) => t.status !== "done").length} open task${list.filter((t) => t.status !== "done").length === 1 ? "" : "s"}` : `${list.length} done`}</div> : null}
            </div>);
          const state = i === current ? "current" : !isLost && i < current && !c.lost ? "done" : "todo";
          const cls = `stg ${state}${c.won ? " won" : ""}${c.lost ? " lost" : ""}`;
          const body = <><span className="n">{c.won ? "✓" : c.lost ? "✕" : String(i + 1).padStart(2, "0")}</span><span className="l">{c.label}</span>{i === current ? <span className="here">{c.lost && deal.lost_reason ? deal.lost_reason : "Here"}</span> : null}</>;
          if (i === current) return col(<div className={cls}>{body}</div>);
          if (c.lost) return col(
            <details className={cls}><summary>{body}</summary>
              <form action={moveDealAction.bind(null, deal.id, c.target)} className="stg-pop">
                <input type="hidden" name="_back" value={back} /><input type="hidden" name="_lost" value="1" />
                <select name="reason" required defaultValue=""><option value="" disabled>Why was it lost?</option>{LOST_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}</select>
                <input name="reasonNote" placeholder="Detail (optional)" />
                <button className="btn danger sm" type="submit">Mark as lost</button>
              </form></details>);
          return col(<form action={moveDealAction.bind(null, deal.id, c.target)} className="stg-form"><input type="hidden" name="_back" value={back} /><button type="submit" className={cls} title={`Move to ${c.label}`}>{body}</button></form>);
        })}
      </div>
      {won ? <WonCard won={won} /> : null}
    </div>
  );
}

/** Won deal: the project card. Shows its next dates and opens the project page. */
function WonCard({ won }: { won: WonInfo }) {
  return (
    <Link href={`/won/${won.id}`} className="won-card">
      <div className="won-main">
        <div className="won-h">Live project</div>
        <div className="won-up">{won.upcoming.length ? won.upcoming.map((u) => <span key={u.kind + u.id} className={u.late ? "late" : undefined}><b>{u.due ? fmtDate(u.due) : "No date"}</b>{u.title}</span>) : <span className="faint">Nothing open</span>}</div>
      </div>
      <span className="won-go">Open Live project →</span>
    </Link>
  );
}

export const STATUS_LABEL = (v: string) => C.label(C.COMMERCIAL_STATUS, v);
