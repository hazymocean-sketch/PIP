/** Won-project helpers. Pure functions only (no database), so they can be unit-tested. */

export const ITEM_ISSUES = [
  { value: "none", label: "No issue" },
  { value: "concern", label: "Concern" },
  { value: "risk", label: "Risk" },
] as const;

export const MILESTONE_KINDS = [
  { value: "payment", label: "Payment" },
  { value: "sourcing", label: "Sourcing deadline" },
  { value: "shop_drawing", label: "Shop drawings" },
  { value: "installation", label: "Installation" },
  { value: "handover", label: "Handover" },
  { value: "other", label: "Other" },
] as const;

export const LOG_KINDS = [
  { value: "meeting", label: "Meeting" },
  { value: "check_in", label: "Check-in" },
  { value: "update", label: "Update" },
  { value: "reminder", label: "Reminder" },
] as const;

export type ParsedItem = { name: string; ref: string | null; qty: string | null; unit: string | null; amount: string | null };

/** Turn a number typed or pasted from a spreadsheet ("1,234.50", "AED 1 234") into a plain decimal string, or null. */
export function cleanNumber(v: string | undefined | null): string | null {
  if (v == null) return null;
  const s = String(v).replace(/AED|aed|\s/g, "").replace(/,/g, "");
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  return s;
}

const HEADER = /^(item|description|desc|name|scope|ref|no\.?|#|sr\.?)$/i;

/**
 * Parse rows copied from the quotation (Excel/Sheets copy gives tab-separated cells).
 * Columns, in order: Item, Qty, Unit, Amount (AED). A leading Ref column is detected when the
 * first cell looks like a code (e.g. "DV-BS-02") and there is a name in the next cell.
 * Lines that do not parse are returned as `skipped` so nothing is dropped silently.
 */
export function parseQuoteRows(text: string): { items: ParsedItem[]; skipped: string[] } {
  const items: ParsedItem[] = [];
  const skipped: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const cells = line.includes("\t") ? line.split("\t").map((c) => c.trim()) : line.split(/\s{2,}|\|/).map((c) => c.trim());
    const clean = cells.filter((c, i) => c !== "" || i < cells.length - 1);
    if (!clean.length || HEADER.test(clean[0]) || (clean.length > 1 && clean.every((c) => HEADER.test(c)))) continue;
    let ref: string | null = null;
    let rest = clean;
    if (clean.length >= 3 && /^[A-Za-z0-9][A-Za-z0-9-_/.]*\d[A-Za-z0-9-_/.]*$/.test(clean[0]) && !cleanNumber(clean[0])) {
      ref = clean[0]; rest = clean.slice(1);
    }
    const [name, qtyS, unitS, amountS] = rest;
    if (!name || cleanNumber(name) !== null) { skipped.push(line); continue; }
    const amount = cleanNumber(amountS ?? null);
    const qty = cleanNumber(qtyS ?? null);
    const unit = unitS && cleanNumber(unitS) === null ? unitS : null;
    items.push({ name, ref, qty, unit, amount: amount ?? (cleanNumber(unitS ?? null)) });
  }
  return { items, skipped };
}

/** Default payment terms used as the starting timeline. Percentages are editable; dates are entered by hand. */
export const DEFAULT_TERMS = [
  { kind: "payment", title: "Deposit (30%)", pct: 30 },
  { kind: "payment", title: "Payment on delivery (50%)", pct: 50 },
  { kind: "payment", title: "Payment on handover (20%)", pct: 20 },
  { kind: "handover", title: "Handover to client", pct: null },
] as const;

export function termAmount(contract: number | null, pct: number | null): string | null {
  if (contract == null || pct == null) return null;
  return ((contract * pct) / 100).toFixed(2);
}

export type Milestone = { id: string; kind: string; title: string; due_date: string | null; amount: string | null; done: boolean };
export type TaskLite = { id: string; title: string; due_date: string | null; status: string };
export type UpcomingItem = { id: string; kind: "milestone" | "task"; title: string; due: string | null; late: boolean };

/** Open milestones and open tasks for a deal, nearest first, overdue first. `today` is YYYY-MM-DD in Dubai time. */
export function upcomingItems(milestones: Milestone[], tasks: TaskLite[], today: string, limit = 3): UpcomingItem[] {
  const open: UpcomingItem[] = [
    ...milestones.filter((m) => !m.done).map((m) => ({ id: m.id, kind: "milestone" as const, title: m.title, due: m.due_date, late: !!m.due_date && m.due_date < today })),
    ...tasks.filter((t) => !["done", "cancelled"].includes(t.status)).map((t) => ({ id: t.id, kind: "task" as const, title: t.title, due: t.due_date, late: !!t.due_date && t.due_date < today })),
  ];
  const key = (u: UpcomingItem) => (u.due ?? "9999-12-31");
  return open.sort((a, b) => (a.late === b.late ? key(a).localeCompare(key(b)) : a.late ? -1 : 1)).slice(0, limit);
}

/** Scope totals: item count, contract total from the lines, and how many lines carry a concern or risk. */
export function scopeTotals(items: { amount: string | null; issue: string }[]) {
  const total = items.reduce((s, i) => s + (i.amount ? Number(i.amount) : 0), 0);
  return {
    count: items.length,
    total,
    flagged: items.filter((i) => i.issue !== "none").length,
    risks: items.filter((i) => i.issue === "risk").length,
  };
}
