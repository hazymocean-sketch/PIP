// Browser test: win a deal → won project → scope, timeline, account log → CRM card.
// Run against `next start` on port 3100 with the local test database and admin account.
import { chromium } from "playwright-core";
const base = "http://localhost:3100";
const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await b.newContext({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 1.5 });
await ctx.addCookies([{ name: "pip_theme", value: "dark", url: base }]);
const p = await ctx.newPage(); const errs = []; let fails = 0; const stamp = Date.now();
p.on("response", (r) => { if (r.status() >= 500) errs.push(`HTTP ${r.status()} ${r.url()}`); });
p.on("pageerror", (e) => errs.push("JS " + e.message.slice(0, 80) + " @ " + p.url()));
const ok = (n, c) => { console.log((c ? "PASS " : "FAIL ") + n); if (!c) fails++; };
const t = async (n, fn) => { try { await fn(); ok(n, true); } catch (e) { ok(`${n}: ${e.message.split("\n")[0]}`, false); } };
const still = () => p.addStyleTag({ content: "*{animation:none!important;transition:none!important}" });
const shot = (n) => p.screenshot({ path: `test-artifacts/${n}.png`, fullPage: true });

await p.goto(base + "/login"); await p.fill("#email", "admin@pip.local"); await p.fill("#password", "LocalTest-Pass123");
await Promise.all([p.waitForURL(base + "/", { waitUntil: "commit" }), p.click("button[type=submit]")]);
const name = `Won Test Project ${stamp}`;
let wonUrl = "";

await t("win a live deal from the pipeline", async () => {
  await p.goto(base + "/projects/new"); await p.fill("input[name=name]", name); await p.fill("input[name=city]", "Dubai");
  await Promise.all([p.waitForURL(/\/projects\/[0-9a-f-]{36}/), p.click("button[type=submit]:has-text('Create')")]);
  await p.locator("input[type=checkbox][name=ventureId]").nth(0).check();
  await Promise.all([p.waitForURL(/ok=/), p.click("button:has-text('Save relevance')")]);
  await p.goto(base + "/projects?q=" + encodeURIComponent(name)); await p.click(".pl-row button.onair");
  await p.locator(".pl-row button.onair.live").waitFor({ timeout: 30000 });
  await p.goto(base + "/opportunities?q=" + encodeURIComponent(name));
  await Promise.all([p.waitForURL(/\/pipeline\?project=/), p.locator(".crm-proj:not(.h) a.p").first().click()]);
  await p.locator(".deal").first().locator("button.stg.won").click();
  await p.waitForSelector(".won-card", { timeout: 15000 });
});

let pipeUrl = "";
await t("CRM shows the project card on the won deal and it opens the project page", async () => {
  await still(); pipeUrl = p.url();
  await Promise.all([p.waitForURL(/\/won\/[0-9a-f-]{36}/), p.locator(".won-card").first().click()]);
  wonUrl = p.url();
  await p.locator("h1").filter({ hasText: name }).waitFor({ timeout: 10000 });
});

await t("paste quotation rows into scope of work", async () => {
  await p.fill("textarea[name=items]", "Item\tQty\tUnit\tAmount\nBar stool, oak\t12\tpc\t38,400\nDV-BQ-01\tBanquette, velvet\t6\tlm\t96,000\nWall panel, fluted MDF\t34\tsqm\t61,200\n");
  await Promise.all([p.waitForURL(/ok=|error=/), p.click("button:has-text('Add items')")]);
  await p.locator("table tbody tr").first().waitFor({ timeout: 10000 });
  const rows = await p.locator("table tbody tr").count();
  if (rows !== 3) throw new Error("expected 3 rows, got " + rows);
});

await t("set a risk and remark on a scope line", async () => {
  const row = p.locator("table tbody tr").first();
  await row.locator("select[name=issue]").selectOption("risk");
  await row.locator("textarea[name=remark]").fill("Lead time 14 wks; supplier asks 50% upfront. Confirm before PO.");
  await Promise.all([p.waitForURL(/ok=Saved/), row.locator("button:has-text('Save')").click()]);
  const cls = await p.locator("table tbody tr").first().getAttribute("style");
  if (!cls || !cls.includes("rgba")) throw new Error("risk row not highlighted");
});

await t("timeline: default payment terms, dates set by hand", async () => {
  await p.goto(wonUrl.replace(/\?.*/, "") + "?tab=pm");
  const rows = await p.locator("table tbody tr").count();
  if (rows < 4) throw new Error("expected default milestones, got " + rows);
  const first = p.locator("table tbody tr").first();
  await first.locator("input[name=dueDate]").fill("2026-12-20");
  await Promise.all([p.waitForURL(/ok=Saved/), first.locator("button:has-text('Save')").click()]);
  await first.locator("button:has-text('Mark done')").click().catch(() => {});
});

await t("add a sourcing deadline", async () => {
  await p.locator("select[name=kind]").first().selectOption("sourcing");
  await p.locator("input[name=title]").fill("Wall panels sourced");
  await p.locator("input[name=dueDate]").last().fill("2026-12-22");
  await Promise.all([p.waitForURL(/ok=Milestone/), p.click("button:has-text('Add milestone')")]);
  await p.locator("text=Wall panels sourced").first().waitFor({ timeout: 5000 });
});

await t("account log: add a check-in and see it", async () => {
  await p.goto(wonUrl.replace(/\?.*/, "") + "?tab=account");
  await p.locator("select[name=kind]").first().selectOption("check_in");
  await p.locator("input[name=note]").fill("Checked in on shop drawings; client wants the pendant finish sample.");
  await Promise.all([p.waitForURL(/ok=Logged/), p.click("button:has-text('Add entry')")]);
  await p.locator("text=pendant finish sample").first().waitFor({ timeout: 5000 });
  await still(); await shot("won-account");
});

await t("the CRM card lists the next dated items", async () => {
  await p.goto(pipeUrl);
  const txt = await p.locator(".won-card").first().innerText();
  if (!/Wall panels sourced/.test(txt)) throw new Error("card does not show the new sourcing deadline: " + txt.slice(0, 120));
  await still(); await shot("won-crm-card");
});

console.log(errs.length ? "Errors:\n" + errs.join("\n") : "No server or JS errors");
console.log(fails ? `${fails} FAILED` : "ALL PASSED");
await b.close();
process.exit(fails || errs.length ? 1 : 0);
