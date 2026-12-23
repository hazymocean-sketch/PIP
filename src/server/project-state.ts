import { sql } from "drizzle-orm";
import { todayDubai } from "@/lib/dubai";

/** live = won · pursue = being chased · lost · stock = saved for later (no label). `p` is the projects alias. */
export type ProjectState = "live" | "pursue" | "stock" | "lost";
export const stateSql = sql`case
  when p.status = 'won' or exists (select 1 from opportunities wo where wo.project_id = p.id and wo.commercial_status = 'won') then 'live'
  when p.is_live then 'pursue' when p.status in ('lost','cancelled') then 'lost' else 'stock' end`;

/** An open task that is past due counts as today's, every day until it is ticked. `t` is the tasks alias. */
export const taskDaySql = () => { const d = todayDubai(); return sql`(case when t.due_date < ${d}::date then ${d}::date else t.due_date end)`; };
