// Browser test at iPad size for the December round. Needs `next start` on 3100 with the local test database.
import { chromium } from "playwright-core";
const base = "http://localhost:3100";
const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await b.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, locale: "en-US" });
const p = await ctx.newPage(); const errs = []; let fails = 0;
p.on("response", (r) => { if (r.status() >= 500) errs.push(`HTTP ${r.status()} ${r.url()}`); }); p.on("pageerror", (e) => errs.push("JS " + e.message.slice(0, 160) + " @ " + p.url()));
p.on("dialog", (d) => d.accept());
const t = async (n, fn) => { try { await fn(); console.log("PASS " + n); } catch (e) { fails++; console.log(`FAIL ${n}: ${e.message.split("\n").slice(0, 3).join(" | ")}`); } };
const is = (c, m) => { if (!c) throw new Error(m); };
const shot = async (n, full = false) => { await p.addStyleTag({ content: "*{animation:none!important;transition:none!important}" }); await p.waitForTimeout(150); await p.screenshot({ path: `test-artifacts/${n}.png`, fullPage: full }); };
const go = (u) => p.goto(base + u);
await go("/login"); await p.fill("#email", "admin@pip.local"); await p.fill("#password", "LocalTest-Pass123");
await Promise.all([p.waitForURL(base + "/", { waitUntil: "commit" }), p.click("button[type=submit]")]);

await t("menu: no News, Research under Discover, Live project management last in Pipeline", async () => {
  const nav = await p.locator(".nav").innerText(); is(!/News/.test(nav) && /Discover\s+(\d+\s+)?Research/.test(nav), nav); is(/Network\s+(\d+\s+)?Live project management/.test(nav), nav); is(/Dashboard/.test(nav), "Dashboard");
});
await t("dashboard: overdue first, fits the screen, ticking removes it", async () => {
  const list = p.locator("section[aria-labelledby=dash-today] .dash-i"); is(/Overdue/i.test(await list.first().innerText()), "overdue first"); await shot("1-dashboard");
  is(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 2), "scrolls " + await p.evaluate(() => document.documentElement.scrollHeight));
  const n = await list.count(); await p.locator("button[aria-label*='finish samples']").click(); await p.waitForFunction((k) => document.querySelectorAll("section[aria-labelledby=dash-today] .dash-i").length === k - 1, n);
});
await t("projects: only Pursue and Live, Live first", async () => {
  await go("/projects"); const l = await p.locator(".pl-row .onair").allInnerTexts(); is(l.map((x) => x.trim().toLowerCase()).join() === "live,pursue,pursue", l.join()); await shot("2-projects");
  is(/Calibro \/ MOOG/i.test(await p.locator(".pl-list").innerText()), "joined ventures");
});
await t("stock list and handover filter", async () => {
  await go("/projects?list=stock"); is(await p.locator(".pl-row").count() === 3, "3 stock"); await shot("3-stock");
  await p.selectOption("select[aria-label=Handover]", "2028-2029"); await p.waitForURL(/due=2028/); await p.waitForFunction(() => document.querySelectorAll(".pl-row").length === 1);
  await p.selectOption("select[aria-label=Handover]", "unknown"); await p.waitForURL(/due=unknown/); is(/Museum/.test(await p.locator(".pl-list").innerText()), "unknown");
});
await t("project form follows the type; value shows everywhere; two ventures give one CRM line", async () => {
  await go("/projects/new"); await p.fill("#f-name", "E2E Office Fit-out"); await p.selectOption("#f-kind", { label: "Office & commercial" }); is(!(await p.locator("#f-brand").count()), "operator hidden on office");
  await p.selectOption("#f-kind", { label: "Resort" }); is(await p.locator("#f-brand").count() === 1, "operator on resort"); await shot("4-project-form"); await p.selectOption("#f-kind", { label: "Office & commercial" });
  await p.fill("#f-developer", "E2E Dev"); await p.fill("#f-estimatedValue", "1,000,000"); await p.fill("#f-expectedCompletion", "2027"); await p.click(".chip-check:has-text('Calibro')"); await p.click(".chip-check:has-text('MOOG')"); await p.click(".chip-check:has-text('Pursue')");
  await Promise.all([p.waitForURL(/\/projects\/[0-9a-f-]{36}/), p.click("text=Create project")]); const url = p.url().split("?")[0]; const txt = await p.locator(".content").innerText(); is(/AED 1\.0M/.test(txt) && /E2E Dev/.test(txt), "page");
  await go("/opportunities"); const row = p.locator(".crm-one", { hasText: "E2E Office" }); is(await row.count() === 1, "one line"); is(/Calibro \/ MOOG/i.test(await row.innerText()) && /1\.0M/.test(await row.innerText()), await row.innerText()); await shot("5-crm");
  await p.goto(url + "/edit"); await p.click(".chip-check:has-text('Calibro')"); await p.fill("#f-estimatedValue", "1500000"); await Promise.all([p.waitForURL(/ok=/), p.click("text=Save changes")]);
  await go("/opportunities"); const r2 = await row.innerText(); is(/MOOG/i.test(r2) && !/Calibro/i.test(r2) && /1\.5M/.test(r2), r2);
});
await t("Pursue button from stock", async () => {
  await go("/projects?list=stock"); await p.locator(".pl-row", { hasText: "Creek Offices" }).locator("button.onair").click(); await p.waitForFunction(() => ![...document.querySelectorAll(".pl-row")].some((r) => r.textContent.includes("Creek Offices")));
});
await t("win in the pipeline → Live project page and list", async () => {
  await go("/pipeline"); await p.locator(".deal", { hasText: "E2E Office" }).locator("button.stg.won").click(); await p.waitForURL(/ok=/); await go("/won"); is(/E2E Office/.test(await p.locator(".lp-list").innerText()), "listed"); await shot("6-live-projects");
  await p.locator(".lp-row", { hasText: "E2E Office" }).click(); await p.waitForURL(/\/won\/[0-9a-f-]{36}/); is(/Scope of work/i.test(await p.locator(".content").innerText()), "scope");
});
await t("day view: 07:00–24:00, meeting drawn to scale, same-slot tasks together", async () => {
  await go("/agenda?view=day"); const h = await p.locator(".tl-hours").innerText(); is(/^07:00/.test(h.trim()) && /24:00$/.test(h.trim()) && !/AM|PM/i.test(h), h);
  const m = await p.locator(".tl-block.meeting").first(); is(await m.getAttribute("data-from") === "13:00" && await m.getAttribute("data-to") === "14:30", "times"); const bx = await m.boundingBox(); is(Math.abs(bx.height - 82) < 2, "height " + bx.height);
  is(await p.locator(".tl-block.task .tl-i").count() === 2, "two tasks in a block"); await shot("7-day", true);
});
await t("drag over 18:00–20:00 adds two tasks in that slot", async () => {
  const a = await p.locator(".tl-area").boundingBox(); const y = (h) => a.y + (h - 7) * 56 + 6; await p.mouse.wheel(0, 0);
  await p.evaluate(() => document.querySelector(".tl-area").scrollIntoView({ block: "end" })); const a2 = await p.locator(".tl-area").boundingBox(); const y2 = (h) => a2.y + (h - 7) * 56 + 6;
  await p.mouse.move(a2.x + 200, y2(18)); await p.mouse.down(); await p.mouse.move(a2.x + 200, y2(19), { steps: 5 }); await p.mouse.move(a2.x + 200, y2(19.5), { steps: 5 }); await shot("8-drag"); await p.mouse.up();
  is(await p.inputValue("#ag-from") === "18:00" && await p.inputValue("#ag-to") === "20:00", await p.inputValue("#ag-from") + await p.inputValue("#ag-to"));
  await p.fill("#ag-title", "Drag one\nDrag two"); await shot("9-popup"); await p.click("dialog button:has-text('Add task')"); await p.waitForSelector(".tl-block[data-from='18:00'][data-to='20:00']"); is(await p.locator(".tl-block[data-from='18:00'] .tl-i").count() === 2, "two"); await p.waitForFunction(() => !document.querySelector("dialog[open]"));
});
await t("week view adds a meeting in a popup, 24h, no extra fields", async () => {
  await go("/agenda?view=week"); await p.locator(".cal-col").nth(4).locator("button:has-text('+ Meeting')").click(); const d = p.locator("dialog[open]"); const tx = await d.innerText(); is(!/Location|Status|Company|Contact/i.test(tx.replace(/\n[\s\S]*No project[\s\S]*?(?=Date)/, "")), tx.slice(0, 200));
  is((await p.getAttribute("#ag-date", "max")) === "9999-12-31", "year limit"); await p.fill("#ag-title", "E2E week meeting"); await p.selectOption("#ag-from", "16:15"); is(await p.inputValue("#ag-to") === "17:15", "keeps length"); await p.click("dialog button:has-text('Add meeting')");
  await p.waitForSelector("text=E2E week meeting"); is(p.url().includes("view=week"), "stays"); await shot("10-week");
});
await t("editing a meeting keeps its times", async () => { await p.click("text=E2E week meeting"); await p.waitForURL(/\/meetings\//); is(await p.inputValue("#ag-from") === "16:15", "from"); await shot("11-meeting-edit"); await Promise.all([p.waitForURL(/agenda.*ok=/), p.click("button:has-text('Save')")]); });
await t("touch: press, hold and drag", async () => {
  await go("/agenda?view=day"); await p.evaluate(() => { const el = document.querySelector(".tl-area"); el.scrollIntoView({ block: "end" }); const r = el.getBoundingClientRect(); const f = (t, h) => el.dispatchEvent(new PointerEvent(t, { bubbles: true, pointerType: "touch", pointerId: 9, button: 0, clientX: r.left + 150, clientY: r.top + (h - 7) * 56 + 5 })); f("pointerdown", 21); setTimeout(() => { f("pointermove", 22.5); f("pointerup", 22.5); }, 450); });
  await p.waitForSelector("dialog[open]"); is(await p.inputValue("#ag-from") === "21:00" && await p.inputValue("#ag-to") === "23:00", await p.inputValue("#ag-from") + "-" + await p.inputValue("#ag-to")); await p.click("dialog button:has-text('Cancel')");
});
await t("other pages load", async () => { for (const u of ["/tasks", "/tasks?view=done", "/discoveries", "/research", "/news", "/automations", "/companies", "/reports", "/settings/integrations", "/command", "/projects?view=compact", "/agenda?view=month", "/tasks/new", "/meetings/new", "/activities/new", "/opportunities?status=won"]) { const r = await go(u); is(r.status() === 200, u + r.status()); } });
await t("no page wider than an iPad in portrait or a phone", async () => { for (const [w, hh] of [[820, 1180], [390, 844]]) { await p.setViewportSize({ width: w, height: hh }); for (const u of ["/", "/projects", "/projects?list=stock", "/opportunities", "/won", "/agenda?view=day", "/agenda?view=week", "/projects/new"]) { await go(u); const o = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); is(o <= 1, `${w} ${u} +${o}`); if (u === "/") await shot(`12-dashboard-${w}`, true); } } });
await p.setViewportSize({ width: 1180, height: 820 }); for (const [u, n] of [["/pipeline", "13-pipeline"], ["/tasks", "14-tasks"], ["/discoveries", "15-discover"]]) { await go(u); await shot(n); }
await ctx.addCookies([{ name: "pip_theme", value: "light", url: base }]); await go("/"); await shot("16-light"); await go("/projects"); await shot("17-light-projects");
console.log(errs.length ? "ERRORS\n" + [...new Set(errs)].join("\n") : "no page errors"); console.log(fails ? `${fails} failed` : "all passed"); await b.close(); process.exit(fails || errs.length ? 1 : 0);
