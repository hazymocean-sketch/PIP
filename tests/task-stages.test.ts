import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as S from "@/db/schema";
import { createRecord, parseFields, updateRecord } from "@/server/entities";
import { goLive, moveDeal } from "@/server/live";
import { columnsFor, tasksByColumn } from "@/lib/pipeline";
import { TASK_FIELDS } from "@/lib/fields";

describe("Tasks in pipeline phases", () => {
  it("links a task to the project's deal, fills the current stage, and places it under that phase", async () => {
    const { seedBase } = await import("@/server/seed"); await seedBase();
    const p = await createRecord("projects", { name: "Task Stage Restaurant" });
    const [v] = await db.select().from(S.ventures).orderBy(S.ventures.sortOrder).limit(1);
    await db.insert(S.projectVentures).values({ projectId: p.id, ventureId: v.id });
    await goLive(p.id);
    const [o] = await db.select().from(S.opportunities).where(eq(S.opportunities.projectId, p.id));
    const stages = (await db.select().from(S.pipelineStages).where(eq(S.pipelineStages.ventureId, v.id))).sort((a, b) => a.sortOrder - b.sortOrder);
    const meeting = stages.find((s) => s.name === "Meeting / brief")!;
    await moveDeal(o.id, `stage:${meeting.id}`);

    // Form has no status or contact; "Auto" stage = deal's current stage; deal found from the project
    expect(TASK_FIELDS.map((f) => f.name)).not.toContain("status");
    expect(TASK_FIELDS.map((f) => f.name)).not.toContain("contactId");
    const fd = new FormData(); fd.set("title", "Send moodboard"); fd.set("projectId", p.id); fd.set("pipelineStage", ""); fd.set("priority", "medium");
    const t1 = await createRecord("tasks", parseFields(fd, TASK_FIELDS));
    expect(t1.opportunityId).toBe(o.id); expect(t1.pipelineStage).toBe("Meeting / brief"); expect(t1.status).toBe("open");

    const fd2 = new FormData(); fd2.set("title", "Intro call done"); fd2.set("opportunityId", o.id); fd2.set("pipelineStage", "Contacted");
    const t2 = await createRecord("tasks", { ...parseFields(fd2, TASK_FIELDS), opportunityId: fd2.get("opportunityId"), pipelineStage: fd2.get("pipelineStage") });
    expect(t2.projectId).toBe(p.id); expect(t2.pipelineStage).toBe("Contacted");

    // Ticked in the Agenda → done; editing the task later keeps it done and keeps its stage
    await db.update(S.tasks).set({ status: "done", completedAt: new Date() }).where(eq(S.tasks.id, t2.id));
    const fd3 = new FormData(); fd3.set("title", "Intro call done (edited)"); fd3.set("projectId", p.id);
    const t2b = await updateRecord("tasks", t2.id, parseFields(fd3, TASK_FIELDS));
    expect(t2b.status).toBe("done"); expect(t2b.completedAt).not.toBeNull(); expect(t2b.pipelineStage).toBe("Contacted");

    const [cur] = await db.select().from(S.opportunities).where(eq(S.opportunities.id, o.id));
    const { cols, current } = columnsFor({ id: cur.id, title: cur.title, venture_id: cur.ventureId, stage_id: cur.stageId, commercial_status: cur.commercialStatus }, stages as any);
    const by = tasksByColumn(cols, current, [
      { id: "a", title: "x", status: "open", due_date: null, completed_at: null, pipeline_stage: "Meeting / brief", opportunity_id: o.id },
      { id: "b", title: "y", status: "done", due_date: null, completed_at: null, pipeline_stage: "contacted", opportunity_id: o.id },
      { id: "c", title: "z", status: "open", due_date: null, completed_at: null, pipeline_stage: null, opportunity_id: o.id },
    ]);
    expect(by[cols.findIndex((c) => c.label === "Contacted")].map((t) => t.id)).toEqual(["b"]);
    expect(by[current].map((t) => t.id).sort()).toEqual(["a", "c"]);
  });
});
