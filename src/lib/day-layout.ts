/** Day view layout: tasks in the same slot share one block; overlapping blocks sit side by side. Times are minutes from 00:00. */
export type TimedItem = { id: string; kind: "task" | "meeting"; title: string; meta?: string | null; href: string; from: number; to: number; cancelled?: boolean };
export type DayBlock = { kind: "task" | "meeting"; from: number; to: number; items: TimedItem[]; col: number; cols: number };

export function layoutDay(items: TimedItem[]): DayBlock[] {
  const blocks: DayBlock[] = [];
  for (const i of [...items].sort((a, b) => a.from - b.from || b.to - a.to)) {
    const same = i.kind === "task" ? blocks.find((b) => b.kind === "task" && b.from === i.from && b.to === i.to) : null;
    if (same) same.items.push(i); else blocks.push({ kind: i.kind, from: i.from, to: i.to, items: [i], col: 0, cols: 1 });
  }
  let group: DayBlock[] = [], end = -1;
  const close = () => { const n = Math.max(1, ...group.map((b) => b.col + 1)); for (const b of group) b.cols = n; group = []; };
  for (const b of blocks) {
    if (b.from >= end) { close(); end = -1; }
    const used = new Set(group.filter((g) => g.to > b.from).map((g) => g.col));
    while (used.has(b.col)) b.col++;
    group.push(b); end = Math.max(end, b.to);
  }
  close();
  return blocks;
}
