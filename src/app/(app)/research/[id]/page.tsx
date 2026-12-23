import { redirect } from "next/navigation";
/** Old links to a search open its results in Discover. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) { redirect(`/discoveries?status=all&run=${(await params).id}`); }
