import { AgendaForm } from "@/components/agenda-form";
import { refOptions } from "@/server/entities";
import { Flash, PageHead } from "@/components/ui";

export const metadata = { title: "New task" };
export default async function New({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const safe = sp.back && /^\/(agenda|tasks|projects|opportunities|pipeline|won)(\/|\?|$)/.test(sp.back) ? sp.back : undefined;
  const back = safe ?? (sp.projectId ? `/projects/${sp.projectId}` : sp.opportunityId ? `/opportunities/${sp.opportunityId}` : sp.companyId ? `/companies/${sp.companyId}` : sp.contactId ? `/contacts/${sp.contactId}` : "/agenda");
  const date = /^\d{4}-\d\d-\d\d$/.test(sp.date ?? "") ? sp.date : undefined;
  return <><PageHead title="New task" crumbs={[{ href: "/agenda", label: "Agenda" }]} /><Flash sp={sp} />
    <div className="card ag-page"><AgendaForm kind="task" projects={await refOptions("projects")} back={back} values={{ title: sp.title, projectId: sp.projectId, date }}
      hidden={{ opportunityId: sp.opportunityId, companyId: sp.companyId, contactId: sp.contactId, stage: sp.stage }} /></div></>;
}
