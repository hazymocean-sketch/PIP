import { isUuid } from "@/lib/normalize";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { meetings } from "@/db/schema";
import { deleteEntity } from "@/server/actions";
import { refOptions } from "@/server/entities";
import { dayOf, timeOf } from "@/lib/dubai";
import { AgendaForm } from "@/components/agenda-form";
import { Card, DeleteForm, Flash, PageHead } from "@/components/ui";

export const metadata = { title: "Meeting" };
export default async function Edit({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; if (!isUuid(id)) notFound(); const sp = await searchParams;
  const [row] = await db.select().from(meetings).where(eq(meetings.id, id));
  if (!row) notFound();
  const back = sp.back && /^\/($|\?|(agenda|tasks|projects|opportunities|pipeline|won)(\/|\?|$))/.test(sp.back) ? sp.back : `/agenda?view=day&d=${dayOf(row.startsAt)}`;
  const end = row.endsAt ? timeOf(row.endsAt) : null;
  return <><PageHead title={row.title} crumbs={[{ href: "/agenda", label: "Agenda" }]} /><Flash sp={sp} />
    <div className="stack ag-page"><div className="card"><AgendaForm kind="meeting" id={id} projects={await refOptions("projects")} back={back}
      values={{ title: row.title, projectId: row.projectId, notes: row.notes, date: dayOf(row.startsAt), from: row.startsAt ? timeOf(row.startsAt) : null, to: end === "00:00" ? "24:00" : end }} /></div>
    <Card title="Delete"><DeleteForm action={deleteEntity.bind(null, "meetings", id)} back={back} /></Card></div></>;
}
