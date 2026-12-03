import Link from "next/link";
import { desc, isNotNull, eq } from "drizzle-orm";
import { db } from "@/db";
import { newsItems } from "@/db/schema";
import * as C from "@/lib/constants";
import { todayDubai } from "@/lib/dubai";
import { Badge, Card, fmtDate } from "./ui";
import { Submit } from "./client";
import { pickMorningNewsAction } from "@/server/actions";

/** The day's 3 must-read news items picked by the AI (latest pick day if today's hasn't run yet). */
export async function MorningReads({ compact = false }: { compact?: boolean }) {
  const [latest] = await db.select({ d: newsItems.pickDate }).from(newsItems).where(isNotNull(newsItems.pickDate)).orderBy(desc(newsItems.pickDate)).limit(1);
  const day = latest?.d ?? null;
  const rows = day ? await db.select().from(newsItems).where(eq(newsItems.pickDate, day)).orderBy(desc(newsItems.relevance)) : [];
  const today = todayDubai();
  return (
    <Card title={day === today ? "Today's 3 reads" : "Morning reads"} sub="Picked by the AI every morning from fresh UAE news: urgent projects, exhibitions worth attending this week, and sales launches."
      tight actions={compact ? <Link className="btn ghost sm" href="/news">All news</Link> : day !== today ? <form action={pickMorningNewsAction}><Submit className="btn sm" pendingText="Reading the news…">Pick today's reads now</Submit></form> : null}>
      {rows.length ? <div className="reads">{rows.map((n, i) => (
        <a key={n.id} className="read" href={n.url} target="_blank" rel="noopener noreferrer">
          <span className="read-n">{String(i + 1).padStart(2, "0")}</span>
          <div className="read-b">
            <div className="read-top"><span className={`read-cat ${n.category}`}>{C.label(C.NEWS_CATEGORY, n.category)}</span>{n.eventDate ? <span className="read-date">{n.eventDate}</span> : null}<span className="faint small">{n.sourceName}{n.publishedAt ? ` · ${fmtDate(n.publishedAt)}` : ""}</span></div>
            <div className="read-t">{n.title}</div>
            {n.summary ? <div className="read-s">{n.summary}</div> : null}
            {n.why ? <div className="read-why">→ {n.why}</div> : null}
            {n.ventureNames?.length ? <div className="read-v">{n.ventureNames.map((v) => <Badge key={v} tone="outline">{v}</Badge>)}</div> : null}
          </div>
        </a>))}</div>
        : <div className="card-b"><span className="muted small">{day ? "Nothing worth reading today — nothing was forced to fill the list." : "The first morning reads arrive tomorrow at about 7:00 AM (Dubai)."}</span></div>}
      {day && day !== today ? <div className="card-b" style={{ paddingTop: 0 }}><span className="faint small">From {fmtDate(day)} — today's arrive around 7:00 AM.</span></div> : null}
    </Card>
  );
}
