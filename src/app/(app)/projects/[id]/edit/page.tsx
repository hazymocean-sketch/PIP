import { isUuid } from "@/lib/normalize";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as S from "@/db/schema";
import { ProjectForm } from "@/components/project-form";
import { Flash, PageHead } from "@/components/ui";
import { projectFormData } from "@/server/project-form-data";

export default async function EditProject({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; if (!isUuid(id)) notFound(); const sp = await searchParams;
  const [p] = await db.select().from(S.projects).where(eq(S.projects.id, id));
  if (!p) notFound();
  const [data, pv, cos] = await Promise.all([projectFormData(), db.select().from(S.projectVentures).where(eq(S.projectVentures.projectId, id)),
    db.select({ role: S.projectCompanies.role, name: S.companies.name }).from(S.projectCompanies).innerJoin(S.companies, eq(S.companies.id, S.projectCompanies.companyId)).where(eq(S.projectCompanies.projectId, id)).orderBy(S.projectCompanies.createdAt)]);
  const names = (r: string) => cos.filter((c) => c.role === r).map((c) => c.name).join(", ");
  const { name, sectorId, subSectorId, city, brand, roomsUnits, size, estimatedValue, developmentStage, expectedCompletion, address, procurementStage, verificationStatus, procurementPackages, description, researchNotes } = p;
  return <><PageHead title={`Edit: ${p.name}`} crumbs={[{ href: "/projects", label: "Projects" }, { href: `/projects/${id}`, label: p.name }]} />
    <Flash sp={sp} /><ProjectForm id={id} {...data} linked={pv.map((x) => x.ventureId)} developer={names("developer")} contractor={names("main_contractor")}
      values={{ name, sectorId, subSectorId, city, brand, roomsUnits, size, estimatedValue, developmentStage, expectedCompletion, address, procurementStage, verificationStatus, procurementPackages, description, researchNotes }} /></>;
}
