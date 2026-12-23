import { AgendaForm } from "@/components/agenda-form";
import { refOptions } from "@/server/entities";
import { Flash, PageHead } from "@/components/ui";
import { isTime } from "@/lib/dubai";

export const metadata = { title: "New meeting" };
export default async function New({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const date = /^\d{4}-\d\d-\d\d$/.test(sp.date ?? "") ? sp.date : undefined;
  const back = sp.back && /^\/(agenda|projects|opportunities|pipeline|won)/.test(sp.back) ? sp.back : "/agenda";
  return <><PageHead title="New meeting" crumbs={[{ href: "/agenda", label: "Agenda" }]} /><Flash sp={sp} />
    <div className="card ag-page"><AgendaForm kind="meeting" projects={await refOptions("projects")} back={back} values={{ title: sp.title, projectId: sp.projectId, date, from: isTime(sp.time) ? sp.time : undefined }}
      hidden={{ opportunityId: sp.opportunityId, companyId: sp.companyId, contactId: sp.contactId }} /></div></>;
}
