import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { isUuid } from "@/lib/normalize";
import { getWonProject } from "@/server/won";
import { addWonItem, addWonLog, addWonMilestone, deleteWonItem, deleteWonLog, deleteWonMilestone, importWonItems, saveWonItemNote, saveWonMilestone, toggleWonMilestone } from "@/server/actions";
import { ITEM_ISSUES, LOG_KINDS, MILESTONE_KINDS, scopeTotals, upcomingItems, type Milestone, type TaskLite } from "@/lib/won";
import { Badge, Card, Empty, Flash, PageHead, Tabs, fmtDate, fmtMoney } from "@/components/ui";

export const metadata = { title: "Live project" };
const TABS = [{ key: "scope", label: "Scope of work" }, { key: "pm", label: "Project mgmt" }, { key: "account", label: "Account mgmt" }] as const;
const today = () => new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10);
const kindLabel = (list: readonly { value: string; label: string }[], v: string) => list.find((o) => o.value === v)?.label ?? v;

export default async function WonProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; if (!isUuid(id)) notFound();
  const sp = await searchParams;
  const w = await getWonProject(id);
  if (!w) notFound();
  const tab = TABS.some((t) => t.key === sp.tab) ? sp.tab! : "scope";
  const tabHref = (k: string) => `/won/${id}?tab=${k}`;
  const tabsItems = TABS.map((t) => ({ href: tabHref(t.key), label: t.label }));
  const activeLabel = TABS.find((t) => t.key === tab)!.label;
  const totals = scopeTotals(w.items);
  const contract = w.contractValue != null ? Number(w.contractValue) : null;
  const now = today();

  const tasks = (await db.execute(sql`select id, title, due_date::text as due_date, status from tasks where opportunity_id = ${w.opportunityId} and status not in ('cancelled')`)).rows as TaskLite[];
  const milestones: Milestone[] = w.milestones.map((m) => ({ id: m.id, kind: m.kind, title: m.title, due_date: m.dueDate, amount: m.amount, done: m.done }));
  const upcoming = upcomingItems(milestones, tasks, now, 5);

  return (<>
    <PageHead title={w.name} crumbs={[{ href: "/won", label: "Live project management" }]}
      sub={<>Won {fmtDate(w.wonAt)}{contract != null ? <> · Contract {fmtMoney(contract, "AED")}</> : null}{w.deal ? <> · <Link className="link" href={`/opportunities/${w.deal.id}`}>Open the deal</Link></> : null}{w.projectId ? <> · <Link className="link" href={`/projects/${w.projectId}`}>Open the project</Link></> : null}</>}
      actions={<>{w.isDemo ? <Badge tone="demo">Demo</Badge> : null}</>} />
    <Flash sp={sp} />
    <Tabs items={tabsItems} active={activeLabel} />

    {tab === "scope" ? <>
      <Card title="Scope of work" sub={<>{totals.count} item{totals.count === 1 ? "" : "s"}{totals.total ? <> · lines total {fmtMoney(totals.total, "AED")}</> : null} · {totals.flagged} with a concern or risk</>}>
        <form action={importWonItems.bind(null, id, tab)} className="stack" style={{ gap: 8, marginBottom: 16 }}>
          <div className="field wide"><label>Paste items from the quotation</label>
            <textarea name="items" rows={4} placeholder={"Copy the rows from the quotation in Excel and paste them here.\nColumns: Item, Qty, Unit, Amount (AED). A reference code in the first column is kept."} /></div>
          <div className="form-foot"><button className="btn primary">Add items</button></div>
        </form>
        {w.items.length ? <div className="table-wrap"><table className="t"><thead><tr><th style={{ width: 70 }}>Image</th><th>Item</th><th>Qty</th><th>Amount</th><th style={{ minWidth: 340 }}>Remarks / risks</th><th></th></tr></thead><tbody>
          {w.items.map((it) => <tr key={it.id} style={it.issue === "risk" ? { background: "rgba(255,95,95,.07)" } : undefined}>
            <td>{it.imageUrl ? <img src={it.imageUrl} alt="" style={{ width: 56, height: 42, objectFit: "cover", borderRadius: 8 }} /> : <span className="faint small">No image</span>}</td>
            <td><b>{it.name}</b>{it.ref ? <div className="small faint">{it.ref}</div> : null}</td>
            <td className="num nowrap">{it.qty ? `${Number(it.qty)}${it.unit ? ` ${it.unit}` : ""}` : "—"}</td>
            <td className="num nowrap">{it.amount ? fmtMoney(it.amount, "AED") : "—"}</td>
            <td>
              <form action={saveWonItemNote.bind(null, it.id, id, tab)} className="row" style={{ gap: 6, alignItems: "flex-start", flexWrap: "nowrap" }}>
                <select name="issue" defaultValue={it.issue} style={{ width: 110 }}>{ITEM_ISSUES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                <textarea name="remark" rows={2} defaultValue={it.remark ?? ""} placeholder="Add a remark, concern or risk…" style={{ flex: 1, minWidth: 200 }} />
                <button className="btn sm">Save</button>
              </form>
            </td>
            <td><form action={deleteWonItem.bind(null, it.id, id, tab)}><button className="btn ghost sm">Remove</button></form></td>
          </tr>)}
        </tbody></table></div> : <Empty title="No items yet" action={null}>Paste the quotation rows above to fill the scope.</Empty>}
      </Card>
      <Card title="Add one item" tight><form action={addWonItem.bind(null, id, tab)} className="fields" style={{ padding: 14 }}>
        <div className="field wide"><label>Item</label><input name="name" required /></div>
        <div className="field"><label>Reference</label><input name="ref" /></div>
        <div className="field"><label>Qty</label><input name="qty" inputMode="decimal" /></div>
        <div className="field"><label>Unit</label><input name="unit" placeholder="pc, sqm, lm" /></div>
        <div className="field"><label>Amount (AED)</label><input name="amount" inputMode="decimal" /></div>
        <div className="field wide"><label>Image link (optional)</label><input name="imageUrl" placeholder="https://…" /></div>
        <div className="form-foot"><button className="btn primary">Add item</button></div>
      </form></Card>
    </> : null}

    {tab === "pm" ? <>
      <Card title="Timeline" sub="Payments, sourcing deadlines, shop drawings, installation and handover. Starts from the quote's payment terms; set the dates here.">
        {(() => {
          const dated = w.milestones.filter((m) => m.dueDate).map((m) => new Date(m.dueDate! + "T00:00:00Z").getTime());
          if (!dated.length) return <p className="small faint">Add a date to a milestone below to see it on the timeline.</p>;
          const min = Math.min(...dated), max = Math.max(...dated), span = Math.max(max - min, 86400000 * 7);
          const pos = (t: number) => `${((t - min) / span) * 100}%`;
          return <div>
            <div className="row" style={{ justifyContent: "space-between", marginLeft: 220 }} aria-hidden><span className="faint small">{fmtDate(new Date(min))}</span><span className="faint small">{fmtDate(new Date(max))}</span></div>
            {w.milestones.map((m) => {
              const t = m.dueDate ? new Date(m.dueDate + "T00:00:00Z").getTime() : null;
              const late = !m.done && m.dueDate && m.dueDate < now;
              return <div key={m.id} className="row" style={{ gap: 12, padding: "6px 0", alignItems: "center" }}>
                <div style={{ width: 208, fontSize: 13 }}><b>{m.title}</b><div className="small faint">{kindLabel(MILESTONE_KINDS, m.kind)}{m.amount ? ` · ${fmtMoney(m.amount, "AED")}` : ""}</div></div>
                <div style={{ position: "relative", flex: 1, height: 18, borderLeft: "1px solid var(--line-2)", borderBottom: "1px solid var(--line)" }}>
                  {t != null ? <span title={fmtDate(m.dueDate) ?? undefined} style={{ position: "absolute", left: pos(t), top: 2, width: 12, height: 12, transform: "translateX(-50%) rotate(45deg)", background: m.done ? "var(--green, #3FA676)" : late ? "var(--red)" : "var(--accent)" }} /> : null}
                </div>
                <div className="small nowrap" style={{ width: 96, textAlign: "right", color: late ? "var(--red)" : undefined }}>{m.dueDate ? fmtDate(m.dueDate) : <span className="faint">No date</span>}</div>
              </div>;
            })}
          </div>;
        })()}
      </Card>
      <Card title="Milestones" tight>
        {w.milestones.length ? <div className="table-wrap"><table className="t"><thead><tr><th>Done</th><th>Milestone</th><th>Due date</th><th>Amount (AED)</th><th>Notes</th><th></th></tr></thead><tbody>
          {w.milestones.map((m) => <tr key={m.id}>
            <td><form action={toggleWonMilestone.bind(null, m.id, id, tab, !m.done)}><button className={m.done ? "btn sm" : "btn ghost sm"}>{m.done ? "✓ Done" : "Mark done"}</button></form></td>
            <td><b>{m.title}</b><div className="small faint">{kindLabel(MILESTONE_KINDS, m.kind)}</div></td>
            <td colSpan={1}><form action={saveWonMilestone.bind(null, m.id, id, tab)} className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
              <input type="date" name="dueDate" defaultValue={m.dueDate ?? ""} style={{ width: 150 }} />
              <input name="amount" inputMode="decimal" defaultValue={m.amount ? Number(m.amount).toFixed(0) : ""} placeholder="AED" style={{ width: 120 }} />
              <input name="notes" defaultValue={m.notes ?? ""} placeholder="Notes" style={{ width: 180 }} />
              <button className="btn sm">Save</button></form></td>
            <td></td>
            <td><form action={deleteWonMilestone.bind(null, m.id, id, tab)}><button className="btn ghost sm">Remove</button></form></td>
          </tr>)}
        </tbody></table></div> : <Empty title="No milestones" action={null}>Add the first one below.</Empty>}
      </Card>
      <Card title="Add a milestone" tight><form action={addWonMilestone.bind(null, id, tab)} className="fields" style={{ padding: 14 }}>
        <div className="field"><label>Type</label><select name="kind" defaultValue="sourcing">{MILESTONE_KINDS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
        <div className="field wide"><label>Title</label><input name="title" required placeholder="e.g. Wall panels sourced" /></div>
        <div className="field"><label>Due date</label><input type="date" name="dueDate" /></div>
        <div className="field"><label>Amount (AED)</label><input name="amount" inputMode="decimal" /></div>
        <div className="form-foot"><button className="btn primary">Add milestone</button></div>
      </form></Card>
    </> : null}

    {tab === "account" ? <div className="stack" style={{ gap: 14 }}>
      <Card title="Account log" sub="Meetings, check-ins, updates and reminders with this client">
        {w.log.length ? <div className="table-wrap"><table className="t"><thead><tr><th>Date</th><th>Type</th><th>Note</th><th></th></tr></thead><tbody>
          {w.log.map((l) => <tr key={l.id}><td className="nowrap small">{l.occurredOn ? fmtDate(l.occurredOn) : fmtDate(l.createdAt)}</td><td><Badge tone={l.kind === "reminder" ? "warn" : "outline"}>{kindLabel(LOG_KINDS, l.kind)}</Badge></td><td>{l.note}</td><td><form action={deleteWonLog.bind(null, l.id, id, tab)}><button className="btn ghost sm">Remove</button></form></td></tr>)}
        </tbody></table></div> : <Empty title="Nothing logged yet" action={null}>Log the first meeting or check-in below.</Empty>}
        <form action={addWonLog.bind(null, id, tab)} className="fields" style={{ marginTop: 16 }}>
          <div className="field"><label>Type</label><select name="kind" defaultValue="check_in">{LOG_KINDS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
          <div className="field"><label>Date</label><input type="date" name="occurredOn" /></div>
          <div className="field wide"><label>Note</label><input name="note" required placeholder="What was discussed, or what to remind the client" /></div>
          <div className="form-foot"><button className="btn primary">Add entry</button></div>
        </form>
      </Card>
      <Card title="Upcoming" sub="Open milestones and tasks for this deal, nearest first">
        {upcoming.length ? <ul className="stack" style={{ gap: 8, listStyle: "none", padding: 0, margin: 0 }}>
          {upcoming.map((u) => <li key={u.kind + u.id} className="row" style={{ justifyContent: "space-between" }}><span>{u.title} <span className="small faint">· {u.kind === "task" ? "task" : "milestone"}</span></span><span className="small nowrap" style={{ color: u.late ? "var(--red)" : undefined }}>{u.due ? fmtDate(u.due) : "No date"}{u.late ? " · overdue" : ""}</span></li>)}
        </ul> : <p className="small faint">Nothing open.</p>}
      </Card>
    </div> : null}
  </>);
}
