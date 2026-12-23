import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as S from "@/db/schema";

/** Types (sectors with their sub-types) and ventures for the project form. */
export async function projectFormData() {
  const [sectors, ventures] = await Promise.all([db.select().from(S.sectors).orderBy(S.sectors.sortOrder), db.select({ id: S.ventures.id, name: S.ventures.name }).from(S.ventures).where(eq(S.ventures.active, true)).orderBy(S.ventures.sortOrder)]);
  const pick = (s: (typeof sectors)[number]) => ({ id: s.id, slug: s.slug, name: s.name });
  return { ventures, types: sectors.filter((s) => !s.parentId).map((s) => ({ ...pick(s), children: sectors.filter((c) => c.parentId === s.id).map(pick) })) };
}
