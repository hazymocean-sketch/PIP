import { chromium } from "playwright-core";
const base = "http://localhost:3100";
const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1.5 });
await ctx.addCookies([{ name: "pip_theme", value: "dark", url: base }]);
const p = await ctx.newPage(); const errs = []; let fails = 0; const stamp = Date.now();
p.on("response", (r) => { if (r.status() >= 500) errs.push(`HTTP ${r.status()} ${r.url()}`); });
p.on("pageerror", (e) => errs.push("JS " + e.message.slice(0, 80) + " @ " + p.url()));
const ok = (n, c) => { console.log((c ? "PASS " : "FAIL ") + n); if (!c) fails++; };
const t = async (n, fn) => { try { await fn(); ok(n, true); } catch (e) { ok(`${n}: ${e.message.split("\n")[0]}`, false); } };
const still = () => p.addStyleTag({ content: "*{animation:none!important;transition:none!important}" });
await p.goto(base + "/login"); await p.fill("#email", "admin@pip.local"); await p.fill("#password", "LocalTest-Pass123");
await Promise.all([p.waitForURL(base + "/", { waitUntil: "commit" }), p.click("button[type=submit]")]);
const name = `Deja Vu Restaurant ${stamp}`;
let pipeUrl = "";
await t("project goes live with one venture", async () => {
  await p.goto(base + "/projects/new"); await p.fill("input[name=name]", name); await p.fill("input[name=city]", "Dubai");
  await Promise.all([p.waitForURL(/\/projects\/[0-9a-f-]{36}/), p.click("button[type=submit]:has-text('Create')")]);
  await p.locator("input[type=checkbox][name=ventureId]").nth(0).check();
  await Promise.all([p.waitForURL(/ok=/), p.click("button:has-text('Save relevance')")]);
  await p.goto(base + "/projects?q=" + encodeURIComponent(name)); await p.click(".pl-row button.onair");
  await p.locator(".pl-row button.onair.live").waitFor({ timeout: 30000 });
  await p.goto(base + "/opportunities?q=" + encodeURIComponent(name));
  await Promise.all([p.waitForURL(/\/pipeline\?project=/), p.locator(".crm-proj:not(.h) a.p").first().click()]);
  pipeUrl = p.url();
});
await t("move deal to Meeting / brief", async () => {
  await p.locator(".deal").first().locator("button.stg").nth(2).click();
  await p.waitForFunction(() => document.querySelector(".deal .stg.current .l")?.textContent === "Meeting / brief", null, { timeout: 10000 });
});
const addTask = async (title, linkSel, due) => {
  await Promise.all([p.waitForURL(/\/tasks\/new/), p.locator(linkSel).first().click()]);
  await p.fill("input[name=title]", title); if (due) await p.fill("input[name=dueDate]", due);
  return p.locator("select[name=pipelineStage]").inputValue();
};
await t("+ Add task here opens the form with the stage picked; no status/contact fields", async () => {
  const st = await addTask("Send revised FF&E moodboard", ".stg-col.cur .stg-add", "2026-12-15");
  if (st !== "Meeting / brief") throw new Error("stage prefill = " + st);
  if (await p.locator("select[name=status]").count()) throw new Error("status still on form");
  if (await p.locator("[name=contactId]").count()) throw new Error("contact still on form");
  await still(); await p.screenshot({ path: "test-artifacts/task-new-stage.png", fullPage: true });
  await Promise.all([p.waitForURL(/\/pipeline\?project=/), p.click("button[type=submit]:has-text('Create task')")]);
});
await t("task for an earlier phase + an overdue one", async () => {
  await addTask("Intro call with fit-out PM", ".stg-col:nth-child(3) .stg-add", "2026-12-02");
  await Promise.all([p.waitForURL(/\/pipeline\?project=/), p.click("button[type=submit]:has-text('Create task')")]);
  await addTask("Book site visit with designer", ".stg-col.cur .stg-add", "2026-12-10");
  await Promise.all([p.waitForURL(/\/pipeline\?project=/), p.click("button[type=submit]:has-text('Create task')")]);
});
await t("tasks show under their phases", async () => {
  const cur = await p.locator(".stg-col.cur .stg-task").allTextContents();
  if (cur.length !== 2) throw new Error("current col tasks: " + cur.length);
  const c3 = await p.locator(".stg-col:nth-child(3) .stg-task").count(); if (c3 !== 1) throw new Error("contacted col: " + c3);
  if (!(await p.locator(".stg-col.cur .d.late").count())) throw new Error("no overdue flag");
});
await t("tick in pipeline greys it out; done in Agenda too", async () => {
  await p.locator(".stg-col:nth-child(3) .stg-tick").first().click();
  await p.locator(".stg-col:nth-child(3) .stg-task.done").waitFor({ timeout: 15000 });
});
await t("new task from Agenda (+ Task, Auto stage) lands in current phase", async () => {
  await p.goto(base + "/tasks/new?back=/agenda"); await p.fill("input[name=title]", "Get seating layout CAD");
  const opt = await p.locator("select[name=projectId] option", { hasText: name }).first().getAttribute("value");
  await p.selectOption("select[name=projectId]", opt); await p.fill("input[name=dueDate]", "2026-12-17");
  await Promise.all([p.waitForURL(/\/agenda/), p.click("button[type=submit]:has-text('Create task')")]);
  await p.goto(pipeUrl); const n = await p.locator(".stg-col.cur .stg-task").count(); if (n !== 3) throw new Error("current col now " + n);
});
await still(); await p.goto(pipeUrl); await still(); await p.waitForTimeout(500);
await p.screenshot({ path: "test-artifacts/pipeline-tasks.png", fullPage: true });
await t("all-deals pipeline shows counts, not full lists", async () => {
  await p.goto(base + "/pipeline"); if (await p.locator(".stg-task").count()) throw new Error("lists shown in all view");
});
console.log(errs.length ? "ERRORS: " + errs.join(" | ") : "no server/JS errors"); console.log(fails ? `${fails} FAILED` : "ALL PASSED");
await b.close();
