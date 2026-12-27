// Browser check of Discover's labels, quotes, near misses and Retry. Needs `next start` on 3100 with the three "Look Test" samples.
import { chromium } from "playwright-core";
const base = "http://localhost:3100", b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const p = await (await b.newContext({ viewport: { width: 1180, height: 1000 }, deviceScaleFactor: 1.5 })).newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("response", (r) => r.status() >= 500 && errs.push(r.url()));
const is = (c, m) => { if (!c) { console.log("FAIL " + m); process.exitCode = 1; } else console.log("PASS " + m); };
await p.goto(base + "/login"); await p.fill("#email", "admin@pip.local"); await p.fill("#password", "LocalTest-Pass123"); await Promise.all([p.waitForURL(base + "/"), p.click("button[type=submit]")]);
await p.goto(base + "/discoveries"); let t = await p.locator(".content").innerText();
is(await p.locator(".li-check").count() === 2 && !/Look Test Social/.test(t), "social-only lead is not in To review"); is(/Verified/.test(t) && /over 6 months old/.test(t) && /Update:/.test(t), "label, stage age and update in the list");
is(!(await p.locator(".near-row").first().isVisible()), "near misses are collapsed"); await p.click(".near summary"); is(/Opening date has already passed/.test(await p.locator(".near").innerText()), "near misses show the reason");
await p.locator(".li-check").first().scrollIntoViewIfNeeded(); await p.screenshot({ path: "test-artifacts/20-discover.png", fullPage: true });
await p.goto(base + "/discoveries?status=needs_verification"); is(/Look Test Social[\s\S]*Unverified lead/.test(await p.locator(".content").innerText()), "it is in Needs verification");
await p.click("text=Look Test Social"); await p.waitForSelector(".facts"); t = await p.locator(".facts").innerText(); is(/“Test Developer has broken ground”/.test(t) && /Sources disagree: early 2028/.test(t) && /Not confirmed/.test(t), "facts with quotes, conflict and Not confirmed"); await p.screenshot({ path: "test-artifacts/21-discovery.png", fullPage: true });
for (const w of [390, 820]) { await p.setViewportSize({ width: w, height: 900 }); is(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `fits ${w}px`); }
await p.goto(base + "/discoveries"); await p.click("button:has-text('Retry')"); await p.waitForURL(/ok=|error=/); is(/Trying again/.test(await p.locator(".content").innerText()), "Retry restarts a failed run");
is(!errs.length, "no page errors " + errs.join()); await b.close();
