"use server";
/**
 * Server actions. Every action starts with requireAdmin() — authorization is
 * enforced here on the server, not by hiding UI.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import * as S from "@/db/schema";
import * as form from "@/lib/form";
import * as C from "@/lib/constants";
import { computeScore } from "@/lib/scoring";
import { isUuid, normalizeName, slugify } from "@/lib/normalize";
import { atDubai, isTime, minutes } from "@/lib/dubai";
import { SOURCE_FIELDS } from "@/lib/fields";
import { requireAdmin, SESSION_COOKIE } from "./auth";
import { authCore } from "./auth-core";
import { ENTITIES, createRecord, deleteRecord, parseFields, updateRecord, type EntityKey } from "./entities";
import { emitEvent, safeDelete } from "./core";
import { syncCalendar } from "./gcal";
import { linkDiscoveryToProject, saveDiscoveryAsProject } from "./research";
import { decideApproval, routeCommand, startAgentRun } from "./agents/runner";
import { executeRun, nextScheduledRun, startWorkflowRun, tick } from "./workflows/engine";
import { TOOLS } from "./agents/tools";

const msg = (e: unknown) => (e instanceof form.ValidationError ? e.message : "Something went wrong");
const withFlash = (path: string, k: "ok" | "error", m: string) => {
  const [base, hash] = path.split("#");
  return `${base}${base.includes("?") ? "&" : "?"}${k}=${encodeURIComponent(m)}${hash ? `#${hash}` : ""}`;
};

async function guarded<T>(fn: () => Promise<T>, errorPath: string): Promise<T> {
  try { return await fn(); } catch (e) {
    if (!(e instanceof form.ValidationError)) console.error(e);
    redirect(withFlash(errorPath, "error", msg(e)));
  }
}

/* ───────────── Generic entity CRUD ───────────── */

export async function saveEntity(key: EntityKey, id: string | null, fd: FormData) {
  await requireAdmin();
  const e = ENTITIES[key];
  const back = (fd.get("_back") as string) || (id ? e.path(id) : e.listPath);
  const errorPath = id ? `${e.path(id)}${e.path(id) === e.listPath ? "" : "/edit"}` : `${e.listPath}/new`;
  const row = await guarded(async () => {
    const values = parseFields(fd, e.fields);
    return id ? updateRecord(key, id, values) : createRecord(key, values);
  }, (fd.get("_errorBack") as string) || errorPath);
  revalidatePath(e.listPath);
  const dest = fd.get("_back") ? back : e.path(row.id);
  redirect(withFlash(dest, "ok", `${e.label} saved`));
}

export async function deleteEntity(key: EntityKey, id: string, fd: FormData) {
  await requireAdmin();
  const e = ENTITIES[key];
  const back = (fd.get("_back") as string) || e.listPath;
  if (!form.bool(fd, "confirm")) redirect(withFlash((fd.get("_errorBack") as string) || e.path(id), "error", "Tick the confirmation box to delete"));
  await deleteRecord(key, id);
  revalidatePath(e.listPath);
  redirect(withFlash(back, "ok", `${e.label} deleted (snapshot kept in audit log)`));
}

/* ───────────── Projects: one short form, shaped by the type ───────────── */

/** Set the company in a role from a typed name. Unchanged text changes nothing; empty text unlinks. */
async function setRoleCompany(projectId: string, role: "developer" | "main_contractor", name: string | null) {
  const cur = await db.select({ id: S.companies.id, name: S.companies.name }).from(S.projectCompanies).innerJoin(S.companies, eq(S.companies.id, S.projectCompanies.companyId))
    .where(and(eq(S.projectCompanies.projectId, projectId), eq(S.projectCompanies.role, role))).orderBy(S.projectCompanies.createdAt);
  if ((name ?? "") === cur.map((c) => c.name).join(", ")) return;
  await db.delete(S.projectCompanies).where(and(eq(S.projectCompanies.projectId, projectId), eq(S.projectCompanies.role, role)));
  if (!name) return;
  let [c] = await db.select({ id: S.companies.id }).from(S.companies).where(eq(S.companies.normalizedName, normalizeName(name)));
  if (!c) c = await createRecord("companies", { name, category: role, verificationStatus: "unverified" });
  await db.insert(S.projectCompanies).values({ projectId, companyId: c.id, role }).onConflictDoNothing();
}

export async function saveProject(id: string | null, fd: FormData) {
  await requireAdmin();
  const row = await guarded(async () => {
    // Fields the form hid (e.g. operator on an office) are left as they are
    const values = parseFields(fd, ENTITIES.projects.fields.filter((f) => fd.has(f.name)));
    if (fd.has("kind")) {
      const [sector, sub] = String(fd.get("kind")).split(":");
      values.sectorId = isUuid(sector) ? sector : null; values.subSectorId = sub && isUuid(sub) ? sub : null;
    }
    const p = id ? await updateRecord("projects", id, values) : await createRecord("projects", values);
    if (fd.has("developer")) await setRoleCompany(p.id, "developer", form.str(fd, "developer", { max: 200 }));
    if (fd.has("contractor")) await setRoleCompany(p.id, "main_contractor", form.str(fd, "contractor", { max: 200 }));
    if (fd.has("_ventures")) {
      const want = form.uuids(fd, "ventureId");
      const have = (await db.select({ v: S.projectVentures.ventureId }).from(S.projectVentures).where(eq(S.projectVentures.projectId, p.id))).map((x) => x.v);
      const drop = have.filter((v) => !want.includes(v));
      if (drop.length) await db.delete(S.projectVentures).where(and(eq(S.projectVentures.projectId, p.id), inArray(S.projectVentures.ventureId, drop)));
      for (const v of want) if (!have.includes(v)) await db.insert(S.projectVentures).values({ projectId: p.id, ventureId: v }).onConflictDoNothing();
    }
    const live = await import("./live");
    await live.rehomeDeals(p.id);
    const state = id ? null : fd.get("state");
    if (state === "pursue" || state === "live") {
      await live.goLive(p.id);
      if (state === "live") { const [d] = await db.select().from(S.opportunities).where(eq(S.opportunities.projectId, p.id)); if (d) await live.closeDeal(d.id, "won"); }
    }
    return p;
  }, id ? `/projects/${id}/edit` : "/projects/new");
  for (const x of ["/projects", "/opportunities", "/pipeline", "/won"]) revalidatePath(x);
  redirect(withFlash(`/projects/${row.id}`, "ok", "Project saved"));
}

/* ───────────── Agenda: one short form for tasks and meetings ───────────── */

const agendaBack = (fd: FormData) => { const b = fd.get("_back"); return typeof b === "string" && /^\/($|\?|(agenda|tasks|projects|opportunities|pipeline|won|companies|contacts)(\/|\?|$))/.test(b) ? b : "/agenda"; };

export async function saveAgendaItem(kind: "task" | "meeting", id: string | null, fd: FormData) {
  await requireAdmin();
  const back = agendaBack(fd);
  const n = await guarded(async () => {
    const day = form.dateStr(fd, "date"), from = form.str(fd, "from"), to = form.str(fd, "to");
    for (const t of [from, to]) if (t && !isTime(t)) throw new form.ValidationError("Times must look like 14:30");
    if (from && to && minutes(to) <= minutes(from)) throw new form.ValidationError("The end time must be after the start time");
    if ((kind === "meeting" || from) && !day) throw new form.ValidationError("Pick a date");
    if (kind === "meeting" && !from) throw new form.ValidationError("Pick a start time");
    const slot = { startsAt: day && from ? atDubai(day, from) : null, endsAt: day && from && to ? atDubai(day, to) : null };
    const base: Record<string, unknown> = { projectId: form.uuidOrNull(fd, "projectId"), notes: form.str(fd, "notes", { max: 5000 }), ...slot };
    for (const k of ["opportunityId", "companyId", "contactId"]) if (!id && fd.has(k)) base[k] = form.uuidOrNull(fd, k);
    if (kind === "meeting") {
      const v = { ...base, title: form.reqStr(fd, "title", 300) };
      if (id) await updateRecord("meetings", id, v); else await createRecord("meetings", v);
      return 1;
    }
    // Several tasks at once: one per line
    const titles = (form.str(fd, "title", { required: true, max: 5000 }) ?? "").split(/\r?\n/).map((t) => t.trim().slice(0, 300)).filter(Boolean);
    if (id) await updateRecord("tasks", id, { ...base, title: titles.join(" "), dueDate: day });
    else for (const title of titles) await createRecord("tasks", { ...base, title, dueDate: day, pipelineStage: form.str(fd, "stage", { max: 80 }) });
    return titles.length;
  }, back);
  for (const x of ["/agenda", "/tasks", "/"]) revalidatePath(x);
  redirect(withFlash(back, "ok", kind === "meeting" ? "Meeting saved" : n > 1 ? `${n} tasks saved` : "Task saved"));
}

/* ───────────── Project relations ───────────── */

export async function setProjectVentures(projectId: string, fd: FormData) {
  await requireAdmin();
  const ids = form.uuids(fd, "ventureId");
  await db.delete(S.projectVentures).where(eq(S.projectVentures.projectId, projectId));
  for (const v of ids) {
    const relevance = form.str(fd, `relevance_${v}`, { max: 2000 });
    await db.insert(S.projectVentures).values({ projectId, ventureId: v, relevance });
  }
  await db.update(S.projects).set({ updatedAt: new Date() }).where(eq(S.projects.id, projectId));
  const msg = "Ventures updated";
  const { rehomeDeals } = await import("./live"); await rehomeDeals(projectId);
  revalidatePath("/opportunities"); revalidatePath("/pipeline");
  redirect(withFlash(`/projects/${projectId}`, "ok", msg));
}

export async function mergeProjectAction(keepId: string, dropId: string) {
  await requireAdmin();
  if (!isUuid(keepId) || !isUuid(dropId)) redirect(withFlash("/projects", "error", "Unknown project"));
  const { mergeProjects } = await import("./merge");
  try { await mergeProjects(keepId, dropId); }
  catch (e) { redirect(withFlash(`/projects/${keepId}`, "error", (e as Error).message)); }
  revalidatePath("/projects"); revalidatePath("/opportunities"); revalidatePath("/pipeline");
  redirect(withFlash(`/projects/${keepId}`, "ok", "Merged — one project now, with everything from the duplicate"));
}

export async function addProjectCompany(projectId: string, fd: FormData) {
  await requireAdmin();
  await guarded(async () => {
    let companyId = form.uuidOrNull(fd, "companyId");
    const role = form.oneOf(fd, "role", C.PROJECT_ROLES);
    const newName = form.str(fd, "newCompanyName", { max: 300 });
    if (!companyId && newName) {
      const c = await createRecord("companies", { name: newName, category: role, verificationStatus: "unverified" });
      companyId = c.id;
    }
    if (!companyId) throw new form.ValidationError("Choose a company or enter a new company name");
    await db.insert(S.projectCompanies).values({ projectId, companyId, role, notes: form.str(fd, "notes", { max: 1000 }) }).onConflictDoNothing();
  }, `/projects/${projectId}`);
  redirect(withFlash(`/projects/${projectId}`, "ok", "Company linked"));
}

export async function removeProjectCompany(projectId: string, companyId: string, role: string) {
  await requireAdmin();
  await db.delete(S.projectCompanies).where(and(eq(S.projectCompanies.projectId, projectId), eq(S.projectCompanies.companyId, companyId), eq(S.projectCompanies.role, role)));
  redirect(withFlash(`/projects/${projectId}`, "ok", "Company unlinked"));
}

export async function addProjectContact(projectId: string, fd: FormData) {
  await requireAdmin();
  await guarded(async () => {
    const contactId = form.uuidOrNull(fd, "contactId");
    if (!contactId) throw new form.ValidationError("Choose a contact");
    await db.insert(S.projectContacts).values({ projectId, contactId, role: form.str(fd, "role", { max: 200 }) }).onConflictDoNothing();
  }, `/projects/${projectId}`);
  redirect(withFlash(`/projects/${projectId}`, "ok", "Contact linked"));
}

export async function removeProjectContact(projectId: string, contactId: string) {
  await requireAdmin();
  await db.delete(S.projectContacts).where(and(eq(S.projectContacts.projectId, projectId), eq(S.projectContacts.contactId, contactId)));
  redirect(withFlash(`/projects/${projectId}`, "ok", "Contact unlinked"));
}

export async function saveScore(projectId: string, fd: FormData) {
  await requireAdmin();
  const factors = await db.select().from(S.scoringFactors).orderBy(S.scoringFactors.sortOrder);
  const ratings: Record<string, number> = {};
  for (const f of factors) {
    const v = form.str(fd, `f_${f.key}`);
    if (v !== null) { const n = Number(v); if (Number.isInteger(n) && n >= 0 && n <= 5) ratings[f.key] = n; }
  }
  const { score } = computeScore(factors, ratings);
  await db.update(S.projects).set({ scoreBreakdown: ratings, opportunityScore: Object.keys(ratings).length ? score : null, scoreNotes: form.str(fd, "scoreNotes"), updatedAt: new Date() }).where(eq(S.projects.id, projectId));
  redirect(withFlash(`/projects/${projectId}#score`, "ok", `Score saved: ${score}/100`));
}

export async function addOpportunityContact(opportunityId: string, fd: FormData) {
  await requireAdmin();
  const contactId = form.uuids(fd, "contactId")[0];
  if (contactId) await db.insert(S.opportunityContacts).values({ opportunityId, contactId }).onConflictDoNothing();
  redirect(withFlash(`/opportunities/${opportunityId}`, "ok", "Decision-maker linked"));
}

export async function removeOpportunityContact(opportunityId: string, contactId: string) {
  await requireAdmin();
  await db.delete(S.opportunityContacts).where(and(eq(S.opportunityContacts.opportunityId, opportunityId), eq(S.opportunityContacts.contactId, contactId)));
  redirect(withFlash(`/opportunities/${opportunityId}`, "ok", "Decision-maker unlinked"));
}

/* ───────────── Sources / evidence ───────────── */

const SOURCE_TARGETS = ["projectId", "companyId", "contactId", "opportunityId", "discoveryId", "researchSessionId"] as const;

export async function addSource(fd: FormData) {
  await requireAdmin();
  const back = (fd.get("_back") as string) || "/";
  await guarded(async () => {
    const v = parseFields(fd, SOURCE_FIELDS);
    if (!v.url && !v.extractedInfo) throw new form.ValidationError("Add a URL or the extracted information");
    const target: Record<string, string | null> = {};
    for (const t of SOURCE_TARGETS) target[t] = form.uuidOrNull(fd, t);
    if (!Object.values(target).some(Boolean)) throw new form.ValidationError("Source must be linked to a record");
    await createRecord("sources", { ...v, accessedAt: v.accessedAt ?? undefined, ...target });
    if (target.projectId) await db.update(S.projects).set({ updatedAt: new Date() }).where(eq(S.projects.id, target.projectId));
  }, back);
  redirect(withFlash(back, "ok", "Source added"));
}

export async function deleteSource(id: string, back: string) {
  await requireAdmin();
  await safeDelete(S.sources, "sources", id);
  redirect(withFlash(back, "ok", "Source removed"));
}

/* ───────────── Tasks quick actions ───────────── */

export async function completeTask(id: string, back: string) {
  await requireAdmin();
  await db.update(S.tasks).set({ status: "done", completedAt: new Date(), updatedAt: new Date() }).where(eq(S.tasks.id, id));
  for (const x of ["/tasks", "/agenda", "/"]) revalidatePath(x);
  redirect(withFlash(back, "ok", "Task completed"));
}

export async function syncCalendarAction() {
  await requireAdmin();
  const r = await syncCalendar();
  revalidatePath("/tasks");
  if (!r) redirect(withFlash("/tasks", "error", "Calendar sync is not set up: add GCAL_ICS_URL in Vercel"));
  if (r.error) redirect(withFlash("/tasks", "error", `Calendar sync failed: ${r.error}`));
  redirect(withFlash("/tasks", "ok", r.created ? `${r.created} new task${r.created === 1 ? "" : "s"} from Google Calendar` : "Calendar synced: nothing new"));
}

export async function reopenTask(id: string, back: string) {
  await requireAdmin();
  await db.update(S.tasks).set({ status: "open", completedAt: null, updatedAt: new Date() }).where(eq(S.tasks.id, id));
  revalidatePath("/tasks");
  redirect(withFlash(back, "ok", "Task reopened"));
}

/* ───────────── Discoveries ───────────── */

export async function addDiscovery(fd: FormData) {
  await requireAdmin();
  const back = (fd.get("_back") as string) || "/discoveries";
  const row = await guarded(async () => {
    const v = parseFields(fd, ENTITIES.discoveries.fields);
    return createRecord("discoveries", v, { researchSessionId: form.uuidOrNull(fd, "researchSessionId") });
  }, back);
  redirect(withFlash(`/discoveries/${row.id}`, "ok", "Discovery added — review duplicates below"));
}

export async function setDiscoveryStatus(id: string, status: "new" | "needs_verification" | "rejected", fd: FormData) {
  await requireAdmin();
  await db.update(S.discoveries).set({ status, rejectionReason: status === "rejected" ? form.str(fd, "reason", { max: 1000 }) : null, updatedAt: new Date() }).where(eq(S.discoveries.id, id));
  redirect(withFlash(discBack(fd, `/discoveries/${id}`), "ok", status === "rejected" ? "Discovery rejected" : status === "needs_verification" ? "Flagged for verification" : "Reopened"));
}

export async function promoteDiscovery(id: string, fd: FormData) {
  await requireAdmin();
  const p = await guarded(async () => saveDiscoveryAsProject(id, { name: form.reqStr(fd, "name", 300), ventureIds: form.uuids(fd, "ventureId") }), `/discoveries/${id}`);
  redirect(withFlash(`/projects/${p.id}`, "ok", p.mergedInto
    ? `Already in your pipeline as “${p.name}” — linked this find to it${p.addedVentures ? ` and added ${p.addedVentures} venture${p.addedVentures === 1 ? "" : "s"}` : ""}. No duplicate created.`
    : "Saved as project — source and discovery linked"));
}

export async function linkDiscovery(id: string, fd: FormData) {
  await requireAdmin();
  const projectId = form.uuids(fd, "projectId")[0];
  if (!projectId) redirect(withFlash(`/discoveries/${id}`, "error", "Choose a project"));
  await linkDiscoveryToProject(id, projectId);
  redirect(withFlash(`/projects/${projectId}`, "ok", "Discovery linked as evidence to existing project"));
}

/** Only allow returning to Discover pages. */
function discBack(fd: FormData, fallback = "/discoveries") {
  const b = fd.get("_back");
  return typeof b === "string" && /^\/discoveries(\/|\?|$)/.test(b) ? b : fallback;
}

export async function deleteDiscoveriesAction(fd: FormData) {
  await requireAdmin();
  const back = discBack(fd);
  const ids = form.uuids(fd, "id");
  if (!ids.length) redirect(withFlash(back, "error", "Tick at least one discovery first"));
  const { deleteDiscoveriesWhere } = await import("./discovery-list");
  const n = await deleteDiscoveriesWhere(sql`d.id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
  revalidatePath("/discoveries");
  redirect(withFlash(back, "ok", `${n} discover${n === 1 ? "y" : "ies"} deleted${n < ids.length ? " (saved ones are kept)" : ""}`));
}

export async function deleteSearchRunAction(sessionId: string, fd: FormData) {
  await requireAdmin();
  if (!isUuid(sessionId)) redirect(withFlash("/discoveries", "error", "Unknown search"));
  const { deleteDiscoveriesWhere } = await import("./discovery-list");
  const n = await deleteDiscoveriesWhere(sql`d.research_session_id = ${sessionId}`);
  revalidatePath("/discoveries");
  redirect(withFlash("/discoveries", "ok", `Deleted ${n} discover${n === 1 ? "y" : "ies"} from that search (saved ones are kept)`));
}

/** Move the weak AI finds that are still waiting for review to Rejected (they can be reopened there). */
export async function rejectWeakAction(fd: FormData) {
  await requireAdmin();
  const { weakSql } = await import("./weak");
  const r = await db.execute(sql`update discoveries d set status = 'rejected', rejection_reason = 'Weak find: no clear scope, timing or reason to pursue', updated_at = now() where ${weakSql} returning d.id`);
  revalidatePath("/discoveries");
  redirect(withFlash(discBack(fd), "ok", `${r.rows.length} weak find${r.rows.length === 1 ? "" : "s"} moved to Rejected`));
}

/** Look one find up by name to fill in developer, contractor and handover date. */
/** Repeat only the AI step of a failed search, on the results it kept. PIP starts it as soon as the page is open. */
export async function retryRunAction(id: string) {
  await requireAdmin();
  const { retrySession } = await import("./curate");
  const ok = await retrySession(id);
  revalidatePath("/discoveries");
  redirect(withFlash("/discoveries", ok ? "ok" : "error", ok ? "Trying again. Keep PIP open; the results will appear here." : "Nothing to retry"));
}

export async function fillDiscoveryAction(id: string, fd: FormData) {
  await requireAdmin();
  const back = discBack(fd, `/discoveries/${id}`);
  const [d] = await db.select().from(S.discoveries).where(eq(S.discoveries.id, id));
  if (!d?.brief) redirect(withFlash(back, "error", "Nothing to look up"));
  const { recheckDiscovery } = await import("./curate");
  const r = await recheckDiscovery(d).catch(() => ({ changed: 0, reason: "The look-up failed. Try again in a minute." }));
  redirect(withFlash(back, r.reason ? "error" : "ok", r.reason ?? (r.changed ? `${r.changed} fact${r.changed === 1 ? "" : "s"} added or corrected` : "Checked — nothing new to add")));
}

/** Delete one discovery from its page and move straight on to the next one. */
export async function deleteDiscoveryAndNext(id: string, fd: FormData) {
  await requireAdmin();
  await safeDelete(S.discoveries, "discoveries", id);
  revalidatePath("/discoveries");
  redirect(withFlash(discBack(fd), "ok", "Discovery deleted"));
}

/* ───────────── CRM: close / reopen deals ───────────── */
function crmBack(fd: FormData) {
  const b = fd.get("_back");
  return typeof b === "string" && /^\/(opportunities|projects|pipeline)(\/|\?|#|$)/.test(b) ? b : "/opportunities";
}
export async function closeDealAction(id: string, outcome: "won" | "lost", fd: FormData) {
  await requireAdmin();
  const back = crmBack(fd);
  const { closeDeal, LOST_REASONS } = await import("./live");
  let reason: string | null = null;
  if (outcome === "lost") {
    const pick = form.str(fd, "reason", { max: 80 });
    if (!pick || !LOST_REASONS.includes(pick)) redirect(withFlash(back, "error", "Pick a reason for losing the deal"));
    const more = form.str(fd, "reasonNote", { max: 300 });
    reason = more ? `${pick} — ${more}` : pick;
  }
  await closeDeal(id, outcome, reason);
  revalidatePath("/opportunities"); revalidatePath("/projects");
  redirect(withFlash(back, "ok", outcome === "won" ? "Deal marked as won 🎉" : "Deal marked as lost"));
}
export async function moveDealAction(id: string, target: string, fd: FormData) {
  await requireAdmin();
  const back = crmBack(fd);
  const { moveDeal, LOST_REASONS } = await import("./live");
  let reason: string | null = null;
  const losing = target === "status:lost" || (target.startsWith("stage:") && fd.get("_lost") === "1");
  if (losing) {
    const pick = form.str(fd, "reason", { max: 80 });
    if (!pick || !LOST_REASONS.includes(pick)) redirect(withFlash(back, "error", "Pick a reason for losing the deal"));
    const more = form.str(fd, "reasonNote", { max: 300 });
    reason = more ? `${pick} — ${more}` : pick;
  }
  try { await moveDeal(id, target, reason); }
  catch (e) { redirect(withFlash(back, "error", (e as Error).message)); }
  revalidatePath("/pipeline"); revalidatePath("/opportunities"); revalidatePath("/projects");
  redirect(withFlash(back, "ok", "Deal moved"));
}

export async function reopenDealAction(id: string, fd: FormData) {
  await requireAdmin();
  const { reopenDeal } = await import("./live");
  await reopenDeal(id);
  revalidatePath("/opportunities"); revalidatePath("/projects");
  redirect(withFlash(crmBack(fd), "ok", "Deal re-opened"));
}

export async function pickMorningNewsAction() {
  await requireAdmin();
  const { runMorningNews } = await import("./news-brief");
  const r = await runMorningNews();
  revalidatePath("/news"); revalidatePath("/");
  redirect(withFlash("/news", r.picked ? "ok" : "error", r.picked ? `${r.picked} morning read${r.picked === 1 ? "" : "s"} picked` : `Nothing picked: ${r.skipped ?? "no strong items today"}`));
}

/* ───────────── Agents & Command Centre ───────────── */

export async function runAgentAction(fd: FormData) {
  await requireAdmin();
  const back = (fd.get("_back") as string) || "/command";
  const res = await guarded(async () => startAgentRun({
    agentId: form.uuidOrNull(fd, "agentId") ?? undefined, agentKey: form.str(fd, "agentKey") ?? undefined,
    instruction: form.str(fd, "instruction", { max: 4000 }) ?? "", ventureId: form.uuidOrNull(fd, "ventureId"),
    targetType: form.str(fd, "targetType"), targetId: form.uuidOrNull(fd, "targetId"), triggeredBy: "user",
  }), back);
  redirect(withFlash(`/agents/runs/${res.runId}`, res.status === "failed" ? "error" : "ok", res.summary ?? res.status));
}

export async function sendCommand(fd: FormData) {
  await requireAdmin();
  const text = form.str(fd, "message", { max: 4000 });
  if (!text) redirect("/command");
  const pickedAgent = form.uuidOrNull(fd, "agentId");
  await db.insert(S.commandMessages).values({ role: "user", content: text });
  const route = await routeCommand(text);
  const [agent] = pickedAgent ? await db.select().from(S.agents).where(eq(S.agents.id, pickedAgent)) : await db.select().from(S.agents).where(eq(S.agents.key, route.agentKey));
  if (!agent) redirect(withFlash("/command", "error", "No agent available"));
  const ventureId = form.uuidOrNull(fd, "ventureId") ?? route.ventureId;
  const res = await startAgentRun({ agentId: agent.id, instruction: text, ventureId, targetType: route.project ? "project" : null, targetId: route.project?.id ?? null, triggeredBy: "command" });
  await db.insert(S.commandMessages).values({ role: "agent", agentId: agent.id, agentRunId: res.runId,
    content: `${pickedAgent ? "" : `Routed to ${agent.name}${route.project ? ` · target: ${route.project.name}` : ""}. `}${res.summary ?? res.status}` });
  redirect("/command");
}

export async function decideApprovalAction(id: string, decision: "approved" | "rejected", fd: FormData) {
  await requireAdmin();
  await decideApproval(id, decision, form.str(fd, "note", { max: 1000 }));
  await emitEvent("approval.decided", null, id, { decision });
  redirect(withFlash((fd.get("_back") as string) || "/command?tab=approvals", "ok", decision === "approved" ? "Approved and executed" : "Rejected"));
}

export async function updateAgent(id: string, fd: FormData) {
  await requireAdmin();
  await guarded(async () => {
    const tools = fd.getAll("tools").filter((t): t is string => typeof t === "string" && t in TOOLS);
    await db.update(S.agents).set({
      name: form.reqStr(fd, "name", 200), responsibility: form.reqStr(fd, "responsibility", 2000), instructions: form.str(fd, "instructions"),
      operatingRules: form.str(fd, "operatingRules"), autonomyMode: form.oneOf(fd, "autonomyMode", C.AUTONOMY_MODES),
      autonomyLimit: form.int(fd, "autonomyLimit", 0, 50) ?? 0, enabled: form.bool(fd, "enabled"), tools, updatedAt: new Date(),
    }).where(eq(S.agents.id, id));
    const ventureIds = form.uuids(fd, "ventureId");
    await db.delete(S.agentVentures).where(eq(S.agentVentures.agentId, id));
    for (const v of ventureIds) await db.insert(S.agentVentures).values({ agentId: id, ventureId: v });
  }, `/agents/${id}`);
  redirect(withFlash(`/agents/${id}`, "ok", "Agent configuration saved"));
}

/* ───────────── Workflows ───────────── */

function parseSteps(raw: string | null): S.WorkflowStep[] {
  if (!raw) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new form.ValidationError("Steps must be valid JSON"); }
  const allowed = ["condition", "create_task", "notify", "escalate", "request_approval", "run_agent", "update_field", "schedule_follow_up", "run_discovery", "run_news"];
  if (!Array.isArray(parsed)) throw new form.ValidationError("Steps must be a JSON array");
  for (const s of parsed) {
    if (!s || typeof s !== "object" || !allowed.includes((s as any).type)) throw new form.ValidationError(`Invalid step type: ${(s as any)?.type}`);
    if (typeof (s as any).config !== "object") throw new form.ValidationError("Each step needs a config object");
  }
  return parsed as S.WorkflowStep[];
}

export async function saveWorkflow(id: string | null, fd: FormData) {
  await requireAdmin();
  const row = await guarded(async () => {
    const triggerType = form.oneOf(fd, "triggerType", [{ value: "manual", label: "" }, { value: "event", label: "" }, { value: "schedule", label: "" }]);
    const every = form.str(fd, "every") as "hour" | "day" | "week" | null;
    const schedule = triggerType === "schedule" ? { every: every ?? "day", at: form.str(fd, "at") ?? "08:00", weekday: form.int(fd, "weekday", 0, 6) ?? 1 } : null;
    let conditions: any[] = [];
    const rawCond = form.str(fd, "conditions");
    if (rawCond) { try { conditions = JSON.parse(rawCond); if (!Array.isArray(conditions)) throw 0; } catch { throw new form.ValidationError("Conditions must be a JSON array"); } }
    const values = {
      name: form.reqStr(fd, "name", 200), description: form.str(fd, "description"), ventureId: form.uuidOrNull(fd, "ventureId"), triggerType,
      eventType: triggerType === "event" ? form.oneOf(fd, "eventType", C.EVENT_TYPES) : null, schedule,
      nextRunAt: schedule ? nextScheduledRun(schedule) : null, conditions, steps: parseSteps(form.str(fd, "steps", { max: 50000 })),
      mode: form.oneOf(fd, "mode", C.AUTONOMY_MODES), maxRetries: form.int(fd, "maxRetries", 0, 10) ?? 2, enabled: form.bool(fd, "enabled"), updatedAt: new Date(),
    };
    if (id) return (await db.update(S.workflows).set(values).where(eq(S.workflows.id, id)).returning())[0];
    return (await db.insert(S.workflows).values(values).returning())[0];
  }, id ? `/automations/${id}` : "/automations/new");
  redirect(withFlash(`/automations/${row.id}`, "ok", "Workflow saved"));
}

export async function toggleWorkflow(id: string, enabled: boolean) {
  await requireAdmin();
  const [wf] = await db.select().from(S.workflows).where(eq(S.workflows.id, id));
  await db.update(S.workflows).set({ enabled, nextRunAt: wf?.schedule ? nextScheduledRun(wf.schedule) : null, updatedAt: new Date() }).where(eq(S.workflows.id, id));
  redirect(withFlash(`/automations/${id}`, "ok", enabled ? "Workflow enabled" : "Workflow disabled"));
}

export async function runWorkflowNow(id: string, fd: FormData) {
  await requireAdmin();
  const entityType = form.str(fd, "entityType"); const entityId = form.uuidOrNull(fd, "entityId");
  const r = await startWorkflowRun(id, { source: "manual", entityType, entityId });
  redirect(withFlash(`/automations/runs/${r.id}`, "ok", `Run ${r.status}`));
}

export async function retryWorkflowRun(runId: string) {
  await requireAdmin();
  await db.update(S.workflowRuns).set({ status: "running", nextAttemptAt: null }).where(eq(S.workflowRuns.id, runId));
  await executeRun(runId);
  redirect(withFlash(`/automations/runs/${runId}`, "ok", "Retried"));
}

export async function deleteWorkflow(id: string, fd: FormData) {
  await requireAdmin();
  if (!form.bool(fd, "confirm")) redirect(withFlash(`/automations/${id}`, "error", "Tick the confirmation box to delete"));
  await safeDelete(S.workflows, "workflows", id);
  redirect(withFlash("/automations", "ok", "Workflow deleted"));
}

export async function tickNow() {
  await requireAdmin();
  const r = await tick(new Date(), "manual");
  redirect(withFlash("/automations", "ok", `Tick: ${r.events} event runs, ${r.scheduled} scheduled, ${r.retried} retries, ${r.overdueEvents} overdue events`));
}

/* ───────────── Notifications ───────────── */

export async function markAllRead() {
  await requireAdmin();
  await db.update(S.notifications).set({ readAt: new Date() }).where(sql`${S.notifications.readAt} is null`);
  redirect("/command?tab=notifications");
}

/* ───────────── Settings ───────────── */

export async function saveVenture(id: string | null, fd: FormData) {
  await requireAdmin();
  await guarded(async () => {
    const name = form.reqStr(fd, "name", 200);
    const values = {
      name, description: form.str(fd, "description"), services: form.str(fd, "services"), targetClients: form.str(fd, "targetClients"),
      acquisitionStrategy: form.str(fd, "acquisitionStrategy"), qualificationCriteria: form.str(fd, "qualificationCriteria"),
      agentInstructions: form.str(fd, "agentInstructions"), servicesConfirmed: form.bool(fd, "servicesConfirmed"), active: form.bool(fd, "active"),
      monthlyTarget: form.money(fd, "monthlyTarget"), updatedAt: new Date(),
    };
    if (id) await db.update(S.ventures).set(values).where(eq(S.ventures.id, id));
    else {
      const [v] = await db.insert(S.ventures).values({ ...values, slug: slugify(name) }).returning();
      const stages = ["Identified", "Qualified", "Contacted", "Proposal / quotation", "Negotiation", "Won", "Lost"];
      await db.insert(S.pipelineStages).values(stages.map((s, i) => ({ ventureId: v.id, name: s, sortOrder: i, isClosed: i >= 5, isWon: s === "Won" })));
    }
  }, "/settings/ventures");
  redirect(withFlash("/settings/ventures", "ok", "Venture saved"));
}

export async function saveStages(ventureId: string, fd: FormData) {
  await requireAdmin();
  const names = (form.str(fd, "stages") ?? "").split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 20);
  if (!names.length) redirect(withFlash("/settings/ventures", "error", "Add at least one stage"));
  const existing = await db.select().from(S.pipelineStages).where(eq(S.pipelineStages.ventureId, ventureId));
  const keep = existing.filter((s) => names.includes(s.name));
  const drop = existing.filter((s) => !names.includes(s.name)).map((s) => s.id);
  if (drop.length) await db.delete(S.pipelineStages).where(inArray(S.pipelineStages.id, drop));
  for (const [i, n] of names.entries()) {
    const ex = keep.find((k) => k.name === n);
    const closed = /^(won|lost)$/i.test(n);
    if (ex) await db.update(S.pipelineStages).set({ sortOrder: i, isClosed: closed, isWon: /^won$/i.test(n) }).where(eq(S.pipelineStages.id, ex.id));
    else await db.insert(S.pipelineStages).values({ ventureId, name: n, sortOrder: i, isClosed: closed, isWon: /^won$/i.test(n) });
  }
  redirect(withFlash("/settings/ventures", "ok", "Pipeline stages saved"));
}

export async function saveScoringWeights(fd: FormData) {
  await requireAdmin();
  const factors = await db.select().from(S.scoringFactors);
  for (const f of factors) {
    const w = form.int(fd, `w_${f.key}`, 0, 10);
    const d = form.str(fd, `d_${f.key}`, { max: 500 });
    await db.update(S.scoringFactors).set({ weight: w ?? f.weight, description: d ?? f.description }).where(eq(S.scoringFactors.id, f.id));
  }
  redirect(withFlash("/settings/research", "ok", "Scoring methodology saved. Existing scores recompute on next save."));
}

export async function saveSectors(fd: FormData) {
  await requireAdmin();
  const enabled = new Set(form.uuids(fd, "researchEnabled"));
  const all = await db.select().from(S.sectors);
  for (const s of all) await db.update(S.sectors).set({ researchEnabled: enabled.has(s.id) }).where(eq(S.sectors.id, s.id));
  const newName = form.str(fd, "newSector", { max: 100 });
  if (newName) await db.insert(S.sectors).values({ name: newName, slug: slugify(newName), parentId: form.uuidOrNull(fd, "newSectorParent") }).onConflictDoNothing();
  redirect(withFlash("/settings/research", "ok", "Sectors saved"));
}

export async function changePassword(fd: FormData) {
  const user = await requireAdmin();
  const err = await authCore.changePassword(user.id, form.str(fd, "current") ?? "", form.str(fd, "next") ?? "");
  if (err) redirect(withFlash("/settings", "error", err));
  (await cookies()).delete(SESSION_COOKIE);
  redirect(withFlash("/login", "ok", "Password changed — please sign in again"));
}

export async function logoutEverywhere() {
  const user = await requireAdmin();
  await authCore.logoutAll(user.id);
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}

export async function purgeDemoData(fd: FormData) {
  await requireAdmin();
  if (form.str(fd, "confirmText") !== "DELETE DEMO") redirect(withFlash("/settings/data", "error", "Type DELETE DEMO to confirm"));
  const { purgeDemo } = await import("./demo");
  const n = await purgeDemo();
  redirect(withFlash("/settings/data", "ok", `Removed ${n} demo records`));
}

export async function loadDemoData() {
  await requireAdmin();
  const { seedDemo } = await import("./demo");
  await seedDemo();
  redirect(withFlash("/settings/data", "ok", "Demo data loaded (clearly marked DEMO)"));
}


/* ───────────── Lusha decision-makers ───────────── */

/** Lusha panel lives on projects (pipeline) and opportunities (execution); return to whichever page it was used on. */
async function lushaBack(projectId: string, fd: FormData) {
  const opp = fd.get("_opportunityId");
  if (typeof opp === "string" && isUuid(opp)) {
    const [o] = await db.select({ id: S.opportunities.id, projectId: S.opportunities.projectId }).from(S.opportunities).where(eq(S.opportunities.id, opp));
    if (o && o.projectId === projectId) return { back: `/opportunities/${o.id}#decision-makers`, opportunityId: o.id };
  }
  return { back: `/projects/${projectId}#decision-makers`, opportunityId: undefined };
}

export async function findDecisionMakersAction(projectId: string, fd: FormData) {
  await requireAdmin();
  const { findDecisionMakers } = await import("./lusha");
  const { back } = await lushaBack(projectId, fd);
  let msg: string; let ok = true;
  try {
    const r = await findDecisionMakers(projectId, { companyIds: form.uuids(fd, "companyId") });
    ok = r.added > 0 || (!r.errors.length && r.found > 0);
    msg = r.searched === 0 ? r.errors[0]
      : `Searched ${r.searched} compan${r.searched === 1 ? "y" : "ies"}: ${r.added} new decision-maker(s) found${r.found > r.added ? `, ${r.found - r.added} already listed` : ""}${r.credits ? ` · ${r.credits} Lusha credits used` : ""}${r.lowBalance ? " · Lusha balance is low" : ""}${r.errors.length ? ` · ${r.errors.length} issue(s): ${r.errors[0]}` : ""}`;
    if (!r.found && !r.errors.length) msg = `No people found in Lusha for the linked companies. Check the company names or add their websites (exact domains match best).`;
  } catch (e) { ok = false; msg = (e as Error).message; }
  redirect(withFlash(back, ok ? "ok" : "error", msg));
}

export async function revealContactsAction(projectId: string, fd: FormData) {
  await requireAdmin();
  const ids = form.uuids(fd, "candidateId");
  const { back, opportunityId } = await lushaBack(projectId, fd);
  if (!ids.length) redirect(withFlash(back, "error", "Tick at least one person to reveal"));
  const { dismissCandidates, revealCandidates } = await import("./lusha");
  if (fd.get("intent") === "dismiss") { await dismissCandidates(projectId, ids); redirect(withFlash(back, "ok", `${ids.length} removed from suggestions`)); }
  let msg: string; let ok = true;
  try {
    const r = await revealCandidates(projectId, ids, { opportunityId });
    msg = `${r.revealed} contact(s) saved${opportunityId ? " to the project and this opportunity" : " to the project"} · ${r.withPhone} with phone · ${r.withEmail} with email${r.credits ? ` · ${r.credits} Lusha credits used` : ""}${r.lowBalance ? " · Lusha balance is low" : ""}${r.errors.length ? ` · ${r.errors.length} not found` : ""}`;
    ok = r.revealed > 0;
  } catch (e) { ok = false; msg = (e as Error).message; }
  redirect(withFlash(back, ok ? "ok" : "error", msg));
}

/* ───────────── Won projects: scope of work, timeline, account log ───────────── */
import { ITEM_ISSUES, LOG_KINDS, MILESTONE_KINDS, cleanNumber, parseQuoteRows } from "@/lib/won";

const wonPath = (wonId: string) => `/won/${wonId}`;
const wonDone = (wonId: string, tab: string, flash?: { k: "ok" | "error"; m: string }) => {
  const base = `${wonPath(wonId)}?tab=${tab}`;
  return flash ? withFlash(base, flash.k, flash.m) : base;
};
function revalidateWon(wonId: string) {
  revalidatePath(wonPath(wonId)); revalidatePath("/pipeline"); revalidatePath("/opportunities");
}

/** Paste item rows from the quotation. Unreadable lines are reported, not dropped. */
export async function importWonItems(wonId: string, tab: string, fd: FormData) {
  await requireAdmin();
  const text = String(fd.get("items") ?? "");
  const { items, skipped } = parseQuoteRows(text);
  if (!items.length) redirect(wonDone(wonId, tab, { k: "error", m: "No item rows found. Copy the rows from the quotation and paste them here." }));
  const [{ max }] = await db.select({ max: sql<number>`coalesce(max(sort_order), 0)::int` }).from(S.wonItems).where(eq(S.wonItems.wonProjectId, wonId));
  await db.insert(S.wonItems).values(items.map((it, i) => ({
    wonProjectId: wonId, sortOrder: max + i + 1, name: it.name.slice(0, 300), ref: it.ref, qty: it.qty, unit: it.unit?.slice(0, 20) ?? null, amount: it.amount,
  })));
  revalidateWon(wonId);
  const note = skipped.length ? ` ${skipped.length} line${skipped.length === 1 ? "" : "s"} could not be read and were skipped.` : "";
  redirect(wonDone(wonId, tab, { k: skipped.length ? "error" : "ok", m: `Added ${items.length} item${items.length === 1 ? "" : "s"}.${note}` }));
}

export async function addWonItem(wonId: string, tab: string, fd: FormData) {
  await requireAdmin();
  const name = form.str(fd, "name", { required: true, max: 300 });
  if (!name) redirect(wonDone(wonId, tab, { k: "error", m: "Enter the item name" }));
  const [{ max }] = await db.select({ max: sql<number>`coalesce(max(sort_order), 0)::int` }).from(S.wonItems).where(eq(S.wonItems.wonProjectId, wonId));
  await db.insert(S.wonItems).values({
    wonProjectId: wonId, sortOrder: max + 1, name, ref: form.str(fd, "ref", { max: 80 }),
    qty: cleanNumber(form.str(fd, "qty", { max: 20 })), unit: form.str(fd, "unit", { max: 20 }),
    amount: cleanNumber(form.str(fd, "amount", { max: 30 })), imageUrl: form.url(fd, "imageUrl"),
  });
  revalidateWon(wonId);
  redirect(wonDone(wonId, tab, { k: "ok", m: "Item added" }));
}

/** Save remark and issue level on one scope line. */
export async function saveWonItemNote(itemId: string, wonId: string, tab: string, fd: FormData) {
  await requireAdmin();
  const issue = ITEM_ISSUES.some((o) => o.value === fd.get("issue")) ? String(fd.get("issue")) : "none";
  const remark = form.str(fd, "remark", { max: 2000 });
  await db.update(S.wonItems).set({ remark, issue, updatedAt: new Date() }).where(and(eq(S.wonItems.id, itemId), eq(S.wonItems.wonProjectId, wonId)));
  revalidateWon(wonId);
  redirect(wonDone(wonId, tab, { k: "ok", m: "Saved" }));
}

export async function deleteWonItem(itemId: string, wonId: string, tab: string) {
  await requireAdmin();
  await db.delete(S.wonItems).where(and(eq(S.wonItems.id, itemId), eq(S.wonItems.wonProjectId, wonId)));
  revalidateWon(wonId);
  redirect(wonDone(wonId, tab, { k: "ok", m: "Item removed" }));
}

export async function addWonMilestone(wonId: string, tab: string, fd: FormData) {
  await requireAdmin();
  const title = form.str(fd, "title", { required: true, max: 200 });
  if (!title) redirect(wonDone(wonId, tab, { k: "error", m: "Enter a title for the milestone" }));
  const kind = MILESTONE_KINDS.some((o) => o.value === fd.get("kind")) ? String(fd.get("kind")) : "other";
  const [{ max }] = await db.select({ max: sql<number>`coalesce(max(sort_order), 0)::int` }).from(S.wonMilestones).where(eq(S.wonMilestones.wonProjectId, wonId));
  await db.insert(S.wonMilestones).values({
    wonProjectId: wonId, kind, title, dueDate: form.dateStr(fd, "dueDate"), amount: cleanNumber(form.str(fd, "amount", { max: 30 })), sortOrder: max + 1,
  });
  revalidateWon(wonId);
  redirect(wonDone(wonId, tab, { k: "ok", m: "Milestone added" }));
}

/** Set the date and amount on a timeline milestone (dates are entered by hand). */
export async function saveWonMilestone(id: string, wonId: string, tab: string, fd: FormData) {
  await requireAdmin();
  await db.update(S.wonMilestones).set({
    dueDate: form.dateStr(fd, "dueDate"), amount: cleanNumber(form.str(fd, "amount", { max: 30 })), notes: form.str(fd, "notes", { max: 500 }), updatedAt: new Date(),
  }).where(and(eq(S.wonMilestones.id, id), eq(S.wonMilestones.wonProjectId, wonId)));
  revalidateWon(wonId);
  redirect(wonDone(wonId, tab, { k: "ok", m: "Saved" }));
}

export async function toggleWonMilestone(id: string, wonId: string, tab: string, done: boolean) {
  await requireAdmin();
  await db.update(S.wonMilestones).set({ done, doneAt: done ? new Date() : null, updatedAt: new Date() })
    .where(and(eq(S.wonMilestones.id, id), eq(S.wonMilestones.wonProjectId, wonId)));
  revalidateWon(wonId);
  redirect(wonDone(wonId, tab));
}

export async function deleteWonMilestone(id: string, wonId: string, tab: string) {
  await requireAdmin();
  await db.delete(S.wonMilestones).where(and(eq(S.wonMilestones.id, id), eq(S.wonMilestones.wonProjectId, wonId)));
  revalidateWon(wonId);
  redirect(wonDone(wonId, tab, { k: "ok", m: "Milestone removed" }));
}

export async function addWonLog(wonId: string, tab: string, fd: FormData) {
  await requireAdmin();
  const note = form.str(fd, "note", { required: true, max: 2000 });
  if (!note) redirect(wonDone(wonId, tab, { k: "error", m: "Write a short note" }));
  const kind = LOG_KINDS.some((o) => o.value === fd.get("kind")) ? String(fd.get("kind")) : "update";
  await db.insert(S.wonLog).values({ wonProjectId: wonId, kind, note, occurredOn: form.dateStr(fd, "occurredOn") });
  revalidateWon(wonId);
  redirect(wonDone(wonId, tab, { k: "ok", m: "Logged" }));
}

export async function deleteWonLog(id: string, wonId: string, tab: string) {
  await requireAdmin();
  await db.delete(S.wonLog).where(and(eq(S.wonLog.id, id), eq(S.wonLog.wonProjectId, wonId)));
  revalidateWon(wonId);
  redirect(wonDone(wonId, tab, { k: "ok", m: "Entry removed" }));
}

/* ───────────── Research by name ───────────── */
export async function deleteLookupAction(id: string) {
  await requireAdmin();
  const { deleteLookup } = await import("./lookup"); await deleteLookup(id);
  redirect(withFlash("/research", "ok", "Name removed. Projects you saved are kept."));
}
