import { describe, expect, it } from "vitest";
import { cleanNumber, parseQuoteRows, scopeTotals, termAmount, upcomingItems } from "@/lib/won";

describe("won project helpers", () => {
  it("parses tab-separated quote rows with a ref column and a header", () => {
    const text = "Item\tQty\tUnit\tAmount\nBar stool, oak\t12\tpc\t38,400\nDV-BQ-01\tBanquette, velvet\t6\tlm\t96,000\n\n";
    const { items, skipped } = parseQuoteRows(text);
    expect(skipped).toEqual([]);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ name: "Bar stool, oak", qty: "12", unit: "pc", amount: "38400", ref: null });
    expect(items[1]).toMatchObject({ name: "Banquette, velvet", ref: "DV-BQ-01", amount: "96000" });
  });

  it("returns lines it cannot read as skipped instead of dropping them", () => {
    const { items, skipped } = parseQuoteRows("12\t34\t56");
    expect(items).toHaveLength(0);
    expect(skipped).toEqual(["12\t34\t56"]);
  });

  it("cleans spreadsheet numbers", () => {
    expect(cleanNumber("AED 1,234.50")).toBe("1234.50");
    expect(cleanNumber("abc")).toBeNull();
    expect(cleanNumber("")).toBeNull();
  });

  it("works out payment amounts from the contract and percentage", () => {
    expect(termAmount(1200000, 30)).toBe("360000.00");
    expect(termAmount(null, 30)).toBeNull();
  });

  it("lists overdue items first, then nearest dates, open only", () => {
    const today = "2026-12-13";
    const out = upcomingItems(
      [
        { id: "m1", kind: "payment", title: "Deposit", due_date: "2026-12-01", amount: null, done: true },
        { id: "m2", kind: "payment", title: "Payment 2", due_date: "2026-12-10", amount: null, done: false },
        { id: "m3", kind: "sourcing", title: "Wall panels", due_date: "2026-12-22", amount: null, done: false },
      ],
      [
        { id: "t1", title: "Bar stools delivery", due_date: "2026-12-14", status: "open" },
        { id: "t2", title: "Old task", due_date: "2026-12-05", status: "done" },
      ],
      today,
      3,
    );
    expect(out.map((x) => x.title)).toEqual(["Payment 2", "Bar stools delivery", "Wall panels"]);
    expect(out[0].late).toBe(true);
    expect(out[1].late).toBe(false);
  });

  it("totals scope lines and flags", () => {
    expect(scopeTotals([{ amount: "100", issue: "none" }, { amount: "50", issue: "risk" }, { amount: null, issue: "concern" }]))
      .toEqual({ count: 3, total: 150, flagged: 2, risks: 1 });
  });
});
