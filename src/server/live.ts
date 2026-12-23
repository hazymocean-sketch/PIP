import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { db } from "@/db";
import * as S from "@/db/schema";
import * as C from "@/lib/constants";
import { normalizeName, normalizeUrl, sourceFromUrl, toIsoDate } from "@/lib/normalize";
import { getSearchProvider } from "./ai/providers";
import { findFacts, isReal, parseFacts, type Facts } from "./facts";
export { parseFacts };
import { emitEvent, notify } from "./core";
import { ensureWonProject } from "./won";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const stageKey = (n: string) => n.toLowerCase().replace(/[^a-z]/g, "");
const linkedVentures = (projectId: string) => db.select({ id: S.ventures.id, name: S.ventures.name }).from(S.projectVentures)
  .innerJoin(S.ventures, eq(S.ventures.id, S.projectVentures.ventureId)).where(eq(S.projectVentures.projectId, projectId)).orderBy(S.ventures.sortOrder);
const stagesOf = (ventureId: string) => db.select().from(S.pipelineStages).where(eq(S.pipelineStages.ventureId, ventureId)).orderBy(S.pipelineStages.sortOrder);

/**
 * "Pursue": you are now chasing this project. One project = one deal = one stage, whatever the number of ventures.
 * The ventures are labels on the project (see `rehomeDeals`). A lost or paused deal is resumed instead of duplicated.
 */
export async function goLive(projectId: string) {
  const [p] = await db.select().from(S.projects).where(eq(S.projects.id, projectId));
  if (!p) throw new Error("Project not found");
  const deals = await db.select().from(S.opportunities).where(eq(S.opportunities.projectId, projectId)).orderBy(S.opportunities.createdAt);
  const open = deals.filter((d) => !["won", "lost"].includes(d.commercialStatus));
  if (!open.length && deals.some((d) => d.commercialStatus === "won")) return { created: 0 }; // already won (Live)

  await db.update(S.projects).set({ isLive: true, liveSince: p.liveSince ?? new Date(), status: "active_opportunity", updatedAt: new Date() }).where(eq(S.projects.id, projectId));
  await db.update(S.opportunities).set({ commercialStatus: "open", updatedAt: new Date() }).where(and(eq(S.opportunities.projectId, projectId), eq(S.opportunities.commercialStatus, "on_hold")));
  if (open.length) { await rehomeDeals(projectId); return { created: 0 }; }

  const [v] = await linkedVentures(projectId);
  const [first] = v ? await stagesOf(v.id) : [];
  const lost = deals.at(-1);
  if (lost) { // chase it again: same deal, back to the first stage
    await reopenDeal(lost.id);
    await db.update(S.opportunities).set({ ventureId: v?.id ?? null, stageId: first?.id ?? null }).where(eq(S.opportunities.id, lost.id));
    return { created: 0 };
  }
  const [o] = await db.insert(S.opportunities).values({
    title: p.name, projectId, ventureId: v?.id ?? null, stageId: first?.id ?? null, estimatedValue: p.estimatedValue,
    qualificationStatus: "qualified", commercialStatus: "open", nextAction: "Find decision-makers", isDemo: p.isDemo,
  }).returning();
  await emitEvent("opportunity.created", "opportunity", o.id, { fromGoLive: projectId });
  return { created: 1 };
}

/** After the ventures on a project change: make sure its deal hangs on one of them, at the same stage. */
export async function rehomeDeals(projectId: string) {
  const vs = await linkedVentures(projectId);
  if (!vs.length) return;
  for (const d of await db.select().from(S.opportunities).where(eq(S.opportunities.projectId, projectId))) {
    if (d.ventureId && vs.some((v) => v.id === d.ventureId)) continue;
    const [cur] = d.stageId ? await db.select().from(S.pipelineStages).where(eq(S.pipelineStages.id, d.stageId)) : [];
    const next = await stagesOf(vs[0].id);
    const same = cur && (next.find((s) => stageKey(s.name) === stageKey(cur.name)) ?? next.find((s) => s.isClosed === cur.isClosed && s.isWon === cur.isWon && s.sortOrder >= cur.sortOrder));
    const target = same ?? (d.commercialStatus === "won" ? next.find((s) => s.isWon) : d.commercialStatus === "lost" ? next.find((s) => s.isClosed && !s.isWon) : next.find((s) => !s.isClosed));
    await db.update(S.opportunities).set({ ventureId: vs[0].id, stageId: target?.id ?? null, updatedAt: new Date() }).where(eq(S.opportunities.id, d.id));
  }
}

/** One expected value per project: saving it on the project or on its deal updates both. */
export async function syncValue(projectId: string, value: string | null) {
  if (value === null) return;
  await db.update(S.projects).set({ estimatedValue: value }).where(eq(S.projects.id, projectId));
  await db.update(S.opportunities).set({ estimatedValue: value }).where(and(eq(S.opportunities.projectId, projectId), sql`${S.opportunities.commercialStatus} <> 'lost'`));
}

/**
 * Join a project's per-venture deals into one. Kept: the won deal, else the open one furthest along.
 * Tasks, meetings, contacts, sources and history move across; what differed is written into the notes and a
 * full copy of each joined deal goes to the audit log. Two deals that each have a Live project page are left alone.
 */
export async function mergeProjectDeals(projectId: string) {
  const rows = (await db.execute(sql`select o.id, o.commercial_status as st, coalesce(s.sort_order, -1) as pos, exists (select 1 from won_projects w where w.opportunity_id = o.id) as has_won
    from opportunities o left join pipeline_stages s on s.id = o.stage_id where o.project_id = ${projectId} order by o.created_at`)).rows as { id: string; st: string; pos: number; has_won: boolean }[];
  if (rows.length < 2) return 0;
  const rank = (r: (typeof rows)[number]) => (r.st === "won" ? 3000 : r.st === "lost" ? 0 : r.st === "on_hold" ? 1000 : 2000) + Number(r.pos);
  const [keepRow, ...drops] = [...rows].sort((a, b) => rank(b) - rank(a));
  const refs = (await db.execute(sql`select c.conrelid::regclass::text as tbl, a.attname as col from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey) where c.confrelid = 'opportunities'::regclass and c.contype = 'f'`)).rows as { tbl: string; col: string }[];
  let keepHasWon = keepRow.has_won, merged = 0;
  for (const d of drops) {
    if (d.st === "won" || (d.has_won && keepHasWon)) continue;
    await db.transaction(async (tx: Tx) => {
      const [keep] = await tx.select().from(S.opportunities).where(eq(S.opportunities.id, keepRow.id));
      const [drop] = await tx.select().from(S.opportunities).where(eq(S.opportunities.id, d.id));
      const [v] = drop.ventureId ? await tx.select().from(S.ventures).where(eq(S.ventures.id, drop.ventureId)) : [];
      const [st] = drop.stageId ? await tx.select().from(S.pipelineStages).where(eq(S.pipelineStages.id, drop.stageId)) : [];
      for (const { tbl, col } of refs) {
        const t = sql.raw(`"${tbl.replace(/"/g, "")}"`), c = sql.raw(`"${col.replace(/"/g, "")}"`);
        if (tbl.replace(/"/g, "") === "opportunity_contacts") await tx.execute(sql`delete from opportunity_contacts x where x.opportunity_id = ${drop.id} and exists (select 1 from opportunity_contacts k where k.opportunity_id = ${keep.id} and k.contact_id = x.contact_id)`);
        await tx.execute(sql`update ${t} set ${c} = ${keep.id} where ${c} = ${drop.id}`);
      }
      await tx.execute(sql`update agent_runs set target_id = ${keep.id} where target_type = 'opportunity' and target_id = ${drop.id}`);
      for (const ven of [keep.ventureId, drop.ventureId]) if (ven) await tx.insert(S.projectVentures).values({ projectId, ventureId: ven }).onConflictDoNothing();
      const fill: Record<string, unknown> = {};
      for (const k of ["estimatedValue", "opportunityType", "scope", "decisionMakers", "nextAction", "followUpDate"] as const) if (keep[k] === null && drop[k] !== null) fill[k] = drop[k];
      const was = [`Joined with the ${v?.name ?? "other"} deal on ${new Date().toISOString().slice(0, 10)}`, st ? `stage ${st.name}` : drop.commercialStatus, drop.estimatedValue ? `value AED ${Number(drop.estimatedValue).toLocaleString("en-US")}` : null,
        drop.nextAction ? `next: ${drop.nextAction}` : null, drop.lostReason ? `lost: ${drop.lostReason}` : null].filter(Boolean).join(" · ");
      await tx.update(S.opportunities).set({ ...fill, notes: [keep.notes, was, drop.notes].filter(Boolean).join("\n"), updatedAt: new Date() }).where(eq(S.opportunities.id, keep.id));
      await tx.insert(S.auditLog).values({ action: "merge", entityType: "opportunities", entityId: drop.id, summary: `Joined “${drop.title}” into “${keep.title}”`, snapshot: drop as unknown as object });
      await tx.delete(S.opportunities).where(eq(S.opportunities.id, drop.id));
    });
    keepHasWon ||= d.has_won; merged++;
  }
  if (merged) {
    const [p] = await db.select().from(S.projects).where(eq(S.projects.id, projectId));
    await db.update(S.opportunities).set({ title: p.name }).where(eq(S.opportunities.id, keepRow.id));
    if (keepRow.st === "won") await db.update(S.projects).set({ isLive: false, status: "won" }).where(eq(S.projects.id, projectId));
  }
  return merged;
}

/** At-deploy upgrade: one deal per project everywhere, and copy a value across where only one side has it. */
export async function upgradeDeals() {
  const multi = (await db.execute(sql`select project_id as id from opportunities where project_id is not null group by 1 having count(*) > 1`)).rows as { id: string }[];
  let merged = 0;
  for (const m of multi) merged += await mergeProjectDeals(m.id);
  await db.execute(sql`update opportunities o set estimated_value = p.estimated_value from projects p where p.id = o.project_id and o.estimated_value is null and p.estimated_value is not null and o.commercial_status <> 'lost'`);
  await db.execute(sql`update projects p set estimated_value = o.estimated_value from opportunities o where o.project_id = p.id and p.estimated_value is null and o.estimated_value is not null and o.commercial_status <> 'lost'`);
  return merged;
}

/** Switch "on air" off. Deals stay in the CRM (mark them won/lost there). */
export async function stopLive(projectId: string) {
  await db.update(S.projects).set({ isLive: false, updatedAt: new Date() }).where(eq(S.projects.id, projectId));
  // Keep CRM in step: open deals go on hold (Go live resumes them)
  await db.update(S.opportunities).set({ commercialStatus: "on_hold", updatedAt: new Date() })
    .where(and(eq(S.opportunities.projectId, projectId), notInArray(S.opportunities.commercialStatus, ["won", "lost", "on_hold"])));
}

/** Rule: a project with an open deal is being pursued. Repairs any project that has open deals but isn't marked live. */
export async function syncLiveFlags() {
  const r = await db.execute(sql`update projects p set is_live = true, live_since = coalesce(p.live_since, now()),
      status = case when p.status in ('won','lost','cancelled') then p.status else 'active_opportunity' end, updated_at = now()
    where not p.is_live and exists (select 1 from opportunities o where o.project_id = p.id and o.commercial_status not in ('won','lost','on_hold'))`);
  return r.rowCount ?? 0;
}

const ROLE_VALUES = new Set(C.PROJECT_ROLES.map((r) => r.value));
const DEV = new Set(C.DEVELOPMENT_STAGE.map((r) => r.value));
const PROC = new Set(C.PROCUREMENT_STAGE.map((r) => r.value));

/**
 * Look up one project on the web: sources are attached as evidence.
 * With an AI model connected, it also reads the results and fills in only the facts that are still empty
 * (developer, main contractor, consultants & others, stage, expected completion). Everything stays "reported" until you verify it.
 */
export async function deepResearch(projectId: string) {
  const [p] = await db.select().from(S.projects).where(eq(S.projects.id, projectId));
  if (!p) throw new Error("Project not found");
  const search = getSearchProvider();
  if (p.isDemo) return finish(projectId, "failed", "Demo projects are not researched.");
  if (!search) return finish(projectId, "failed", "No search provider connected (Settings → Integrations).");
  await db.update(S.projects).set({ liveResearchStatus: "running", liveResearchAt: new Date() }).where(eq(S.projects.id, projectId));

  try {
    const where = [p.city, p.country].filter(Boolean).join(" ");
    const { results, facts, error, ai } = await findFacts({ name: p.name, where, deep: true });

    // Attach as evidence (skip URLs already on the project)
    const existing = new Set((await db.select({ u: S.sources.normalizedUrl }).from(S.sources).where(eq(S.sources.projectId, projectId))).map((x) => x.u));
    let added = 0;
    for (const r of results.slice(0, 10)) {
      const nu = normalizeUrl(r.url);
      if (nu && existing.has(nu)) continue;
      await db.insert(S.sources).values({
        url: r.url, normalizedUrl: nu, sourceName: r.sourceName ?? sourceFromUrl(r.url), title: r.title?.slice(0, 300) ?? null,
        publishedAt: toIsoDate(r.publishedAt), extractedInfo: r.snippet?.slice(0, 1200) ?? null, supportsField: "Project details", infoStatus: "reported", projectId,
      });
      added++;
    }

    // Fill only the facts that are still empty
    let filled = 0;
    if (facts) filled = await applyFacts(p, facts);
    const aiNote = !ai ? "AI not connected — open the sources and fill in the facts." : facts ? `AI filled ${filled} fact${filled === 1 ? "" : "s"} — marked reported until you verify.`
      : results.length ? `AI unavailable (${error ?? "no reply"}) — open the sources and fill in the facts.` : "";
    const note = `${added} new source${added === 1 ? "" : "s"} attached from ${results.length} result${results.length === 1 ? "" : "s"}. ${aiNote}`;
    await notify(`Details checked: ${p.name}`, note, "success", `/projects/${projectId}`);
    return finish(projectId, "done", note, { added, filled });
  } catch (e) {
    return finish(projectId, "failed", `Research failed: ${String((e as Error).message).slice(0, 160)}`);
  }
}

async function finish(projectId: string, status: "done" | "failed", note: string, extra: { added?: number; filled?: number } = {}) {
  await db.update(S.projects).set({ liveResearchStatus: status, liveResearchAt: new Date(), liveResearchNote: note }).where(eq(S.projects.id, projectId));
  return { status, note, added: extra.added ?? 0, filled: extra.filled ?? 0 };
}

async function linkCompany(projectId: string, name: string, role: string) {
  const n = name.trim().slice(0, 200);
  let [c] = await db.select().from(S.companies).where(eq(S.companies.normalizedName, normalizeName(n)));
  if (!c) [c] = await db.insert(S.companies).values({ name: n, normalizedName: normalizeName(n), category: role, verificationStatus: "unverified", notes: "Found by PIP on the web — verify." }).returning();
  const r = await db.insert(S.projectCompanies).values({ projectId, companyId: c.id, role, notes: "reported · found by PIP" }).onConflictDoNothing().returning();
  return r.length;
}

/** Free-text role ("Interior designer", "hotel operator", "PMC") → one of PIP's company roles. */
export function roleFrom(text: string) {
  const t = text.toLowerCase().replace(/[^a-z ]/g, " ");
  if (ROLE_VALUES.has(t.trim().replace(/\s+/g, "_"))) return t.trim().replace(/\s+/g, "_");
  if (/interior|\bid\b/.test(t)) return "interior_designer";
  if (/fit ?out/.test(t)) return "fitout_contractor";
  if (/operator|brand|hotel group/.test(t)) return "operator";
  if (/architect/.test(t)) return "architect";
  if (/project manag|\bpmc?\b/.test(t)) return "project_manager";
  if (/procure|purchas/.test(t)) return "procurement";
  if (/main contractor|general contractor|contractor/.test(t)) return "main_contractor";
  if (/consult|engineer|mep|cost|qs|quantity/.test(t)) return "consultant";
  if (/owner|client/.test(t)) return "owner";
  if (/develop/.test(t)) return "developer";
  return "other";
}

/** Fill only empty facts; never overwrite what you entered. */
export async function applyFacts(p: typeof S.projects.$inferSelect, f: Facts) {
  let n = 0;
  const roles = new Set((await db.select({ role: S.projectCompanies.role }).from(S.projectCompanies).where(eq(S.projectCompanies.projectId, p.id))).map((r) => r.role));
  if (isReal(f.developer) && !roles.has("developer") && !roles.has("owner")) n += await linkCompany(p.id, f.developer, "developer");
  if (isReal(f.main_contractor) && !roles.has("main_contractor")) n += await linkCompany(p.id, f.main_contractor, "main_contractor");
  for (const o of (f.others ?? []).slice(0, 6)) {
    if (!o || !isReal(o.name) || typeof o.role !== "string") continue;
    const role = ROLE_VALUES.has(o.role) ? o.role : roleFrom(o.role);
    if (!["developer", "owner", "main_contractor"].includes(role)) n += await linkCompany(p.id, o.name, role);
  }
  const set: Partial<typeof S.projects.$inferInsert> = {};
  if (p.developmentStage === "unknown" && f.development_stage && DEV.has(f.development_stage) && f.development_stage !== "unknown") { set.developmentStage = f.development_stage; n++; }
  if (p.procurementStage === "unknown" && f.procurement_stage && PROC.has(f.procurement_stage) && f.procurement_stage !== "unknown") { set.procurementStage = f.procurement_stage; n++; }
  if (!p.expectedCompletion && isReal(f.expected_completion)) { set.expectedCompletion = f.expected_completion.slice(0, 120); n++; }
  if (Object.keys(set).length) await db.update(S.projects).set({ ...set, updatedAt: new Date() }).where(eq(S.projects.id, p.id));
  return n;
}

/** Mark a deal won or lost (lost needs a reason). Keeps the project in sync when every deal on it is closed. */
export async function closeDeal(opportunityId: string, outcome: "won" | "lost", reason?: string | null) {
  const [cur] = await db.select().from(S.opportunities).where(eq(S.opportunities.id, opportunityId));
  if (!cur) throw new Error("Deal not found");
  // Move it to the venture's Won / Lost pipeline stage too, if it has one
  const stages = cur.ventureId ? await db.select().from(S.pipelineStages).where(eq(S.pipelineStages.ventureId, cur.ventureId)) : [];
  const stage = outcome === "won" ? stages.find((s) => s.isWon) : stages.find((s) => s.isClosed && !s.isWon);
  const [o] = await db.update(S.opportunities).set({ ...(stage ? { stageId: stage.id } : {}), commercialStatus: outcome, lostReason: outcome === "lost" ? (reason ?? null) : null, closedAt: new Date(), updatedAt: new Date() })
    .where(eq(S.opportunities.id, opportunityId)).returning();
  if (!o) throw new Error("Deal not found");
  if (outcome === "won") await ensureWonProject(o.id);
  await emitEvent("opportunity.status_changed", "opportunity", o.id, { field: "commercialStatus", to: outcome, reason });
  if (o.projectId) {
    const rest = await db.select({ s: S.opportunities.commercialStatus }).from(S.opportunities).where(eq(S.opportunities.projectId, o.projectId));
    const anyOpen = rest.some((r) => !["won", "lost"].includes(r.s));
    if (!anyOpen) {
      const anyWon = rest.some((r) => r.s === "won");
      await db.update(S.projects).set({ isLive: false, status: anyWon ? "won" : "lost", updatedAt: new Date() }).where(eq(S.projects.id, o.projectId));
    }
  }
  return o;
}

/** Re-open a closed deal (in case of a mistake). */
export async function reopenDeal(opportunityId: string) {
  const [o] = await db.update(S.opportunities).set({ commercialStatus: "open", lostReason: null, closedAt: null, updatedAt: new Date() }).where(eq(S.opportunities.id, opportunityId)).returning();
  if (o?.projectId) await db.update(S.projects).set({ isLive: true, status: "active_opportunity", updatedAt: new Date() }).where(and(eq(S.projects.id, o.projectId), inArray(S.projects.status, ["won", "lost"])));
  return o;
}

export const LOST_REASONS = ["Price", "Timing / project delayed", "Went to a competitor", "Spec / product mismatch", "No response", "Project cancelled", "Other"];

/**
 * Move a deal to another column of its pipeline. Won/Lost columns close the deal (Lost needs a reason);
 * moving a closed deal back to an open stage re-opens it.
 */
export async function moveDeal(opportunityId: string, target: string, reason?: string | null) {
  const [o] = await db.select().from(S.opportunities).where(eq(S.opportunities.id, opportunityId));
  if (!o) throw new Error("Deal not found");
  const closed = ["won", "lost"].includes(o.commercialStatus);
  if (target.startsWith("stage:")) {
    const [st] = await db.select().from(S.pipelineStages).where(eq(S.pipelineStages.id, target.slice(6)));
    if (!st || st.ventureId !== o.ventureId) throw new Error("That stage belongs to another venture");
    if (st.isWon) return closeDeal(o.id, "won");
    if (st.isClosed) { if (!reason) throw new Error("Pick a reason for losing the deal"); return closeDeal(o.id, "lost", reason); }
    if (closed) await reopenDeal(o.id);
    const [u] = await db.update(S.opportunities).set({ stageId: st.id, commercialStatus: closed ? "open" : o.commercialStatus, updatedAt: new Date() }).where(eq(S.opportunities.id, o.id)).returning();
    await emitEvent("opportunity.status_changed", "opportunity", o.id, { field: "stageId", from: o.stageId, to: st.id });
    return u;
  }
  const v = target.slice(7);
  if (!C.COMMERCIAL_STATUS.some((s) => s.value === v)) throw new Error("Unknown status");
  if (v === "lost" && !reason) throw new Error("Pick a reason for losing the deal");
  if (v === "won" || v === "lost") return closeDeal(o.id, v, reason);
  if (closed) await reopenDeal(o.id);
  const [u] = await db.update(S.opportunities).set({ commercialStatus: v, updatedAt: new Date() }).where(eq(S.opportunities.id, o.id)).returning();
  await emitEvent("opportunity.status_changed", "opportunity", o.id, { field: "commercialStatus", from: o.commercialStatus, to: v });
  return u;
}

/**
 * Keep CRM and Projects in sync: every deal belongs to a project. A deal saved without one gets attached to the
 * project of the same name (or a new project), with its venture linked; an open deal makes that project live.
 */
export async function ensureDealProject(opportunityId: string) {
  const [o] = await db.select().from(S.opportunities).where(eq(S.opportunities.id, opportunityId));
  if (!o) return null;
  const open = !["won", "lost"].includes(o.commercialStatus);
  let projectId = o.projectId;
  if (!projectId) {
    const { existingProjectFor } = await import("./research");
    let venture: string | null = null;
    if (o.ventureId) [{ name: venture }] = await db.select({ name: S.ventures.name }).from(S.ventures).where(eq(S.ventures.id, o.ventureId));
    // "Holm One — MOOG" → "Holm One"
    let name = o.title.trim();
    if (venture) for (const v of [venture, venture.replace(/\s*\(.*\)\s*$/, "")]) name = name.replace(new RegExp(`\\s*[—–-]\\s*${v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i"), "");
    name = name || o.title;
    const hit = await existingProjectFor(name);
    if (hit) projectId = hit.id;
    else {
      const [p] = await db.insert(S.projects).values({
        name, normalizedName: normalizeName(name), status: open ? "active_opportunity" : o.commercialStatus === "won" ? "won" : "lost",
        isLive: open, liveSince: open ? new Date() : null, isDemo: o.isDemo, researchNotes: `Created from CRM deal “${o.title}”.`,
      }).returning();
      projectId = p.id;
    }
    await db.update(S.opportunities).set({ projectId, updatedAt: new Date() }).where(eq(S.opportunities.id, o.id));
  }
  if (o.ventureId) await db.insert(S.projectVentures).values({ projectId: projectId!, ventureId: o.ventureId }).onConflictDoNothing();
  if (open && o.commercialStatus !== "on_hold") await db.update(S.projects).set({ isLive: true, liveSince: new Date(), updatedAt: new Date() }).where(and(eq(S.projects.id, projectId!), eq(S.projects.isLive, false)));
  return projectId;
}

/** One-off/at-deploy repair: attach every deal that has no project. Returns how many were fixed. */
export async function syncOrphanDeals() {
  const orphans = await db.select({ id: S.opportunities.id }).from(S.opportunities).where(sql`${S.opportunities.projectId} is null`);
  for (const o of orphans) await ensureDealProject(o.id);
  return orphans.length;
}
