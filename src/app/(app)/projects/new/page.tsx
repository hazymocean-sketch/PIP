import { ProjectForm } from "@/components/project-form";
import { Flash, PageHead } from "@/components/ui";
import { projectFormData } from "@/server/project-form-data";

export const metadata = { title: "New project" };
export default async function NewProject({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  return <><PageHead title="New project" crumbs={[{ href: "/projects", label: "Projects" }]} sub="Record only what you know. Blank facts can be looked up later." />
    <Flash sp={sp} /><ProjectForm {...await projectFormData()} /></>;
}
