/* UI-FIX Phase 1 chat triage part 2 — code chat specifics. */
import { createRequire } from "module";
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");
const BASE = "http://localhost:5173";
const say = console.log;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const dialogsA = [];
page.on("dialog", async (d) => { dialogsA.push(`${d.type()}: ${d.message()}`); await d.dismiss(); });
page.on("console", (m) => { if (m.type() === "error") say(`CONSOLE ${m.text()}`); });

await page.goto(`${BASE}/#`, { waitUntil: "networkidle" });
if (await page.$("input[autocomplete=username]")) {
  await page.fill("input[autocomplete=username]", "admin");
  await page.fill("input[autocomplete=current-password]", "admin123");
  await page.click("button[type=submit]");
  await page.waitForSelector(".sidebar", { timeout: 10000 });
}
const token = await page.evaluate(() => JSON.parse(localStorage.getItem("airgap.session")).token);

await page.goto(`${BASE}/#code`, { waitUntil: "networkidle" });
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.waitForTimeout(600);

/* open hello.py so context chips / mentions have data */
const clicked = await page.$(".ide-row");
if (clicked) { await clicked.click(); await page.waitForTimeout(1200); }
say(`tabs after open: ${JSON.stringify(await page.$$eval(".ide-tabname", (n) => n.map((x) => x.textContent)))}`);

await page.click(".code-chat-empty");
await page.waitForTimeout(1200);

say("\n-- E1b: real Stop mid-token + reload --");
await page.fill(".code-chat-input-wrapper input", "Write a very slow 150-word story about a copper kettle. Plain prose only.");
await page.click(".code-chat-send");
await page.waitForFunction(() => !!document.querySelector(".code-chat-stop"), { timeout: 15000 });
await page.waitForFunction(() => {
  const msgs = document.querySelectorAll(".code-chat-message");
  const last = msgs[msgs.length - 1];
  return !!last && last.textContent.replace("Assistant:", "").replace("Copy", "").trim().length > 25;
}, { timeout: 90000 });
const midText = await page.$eval(".code-chat-messages", (n) => n.innerText);
await page.click(".code-chat-stop");
await page.waitForTimeout(1500);
say(`after Stop, last 120 chars: ${JSON.stringify(midText.slice(-120))}`);
const afterStop = await page.$$eval(".code-chat-message", (ns) => ns.map((n) => ({ cls: n.className, len: n.innerText.length, text: n.innerText.slice(0, 60) })));
say(`messages after Stop: ${JSON.stringify(afterStop)}`);
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.waitForTimeout(2000);
if (!(await page.$(".code-chat-input-wrapper input"))) { await page.click(".code-chat-empty"); await page.waitForTimeout(1500); }
const reloaded = await page.$$eval(".code-chat-message", (ns) => ns.map((n) => ({ cls: n.className, len: n.innerText.length, text: n.innerText.slice(0, 80) })));
say(`messages after reload: ${JSON.stringify(reloaded.slice(-3))}`);

say("\n-- E2b: @mention --");
await page.click(".code-chat-input-wrapper input");
await page.fill(".code-chat-input-wrapper input", "");
await page.type(".code-chat-input-wrapper input", "@");
await page.waitForTimeout(500);
const mentions = await page.$$eval(".code-chat-mentions button", (ns) => ns.map((n) => n.textContent));
say(`mentions: ${JSON.stringify(mentions)}`);
if (mentions.length) {
  await page.click(".code-chat-mentions button");
  await page.waitForTimeout(300);
  say(`input after pick: ${JSON.stringify(await page.$eval(".code-chat-input-wrapper input", (n) => n.value))}`);
  say(`chips: ${JSON.stringify(await page.$$eval(".code-chat-chip", (ns) => ns.map((n) => ({ t: n.textContent, on: n.className }))))}`);
}

say("\n-- E3b: 429 in second tab (same browser context) --");
const pageB = await ctx.newPage();
const dialogsB = [];
pageB.on("dialog", async (d) => { dialogsB.push(`${d.type()}: ${d.message()}`); await d.dismiss(); });
await pageB.goto(`${BASE}/#code`, { waitUntil: "networkidle" });
await pageB.waitForSelector(".ide-root", { timeout: 15000 });
await pageB.click(".code-chat-empty");
await pageB.waitForTimeout(1200);
await pageB.fill(".code-chat-input-wrapper input", "Write a very slow 300-word story about a brass compass. Plain prose only.");
await pageB.click(".code-chat-send");
await pageB.waitForFunction(() => !!document.querySelector(".code-chat-stop"), { timeout: 15000 });
await page.waitForTimeout(1500);
await pageB.fill(".code-chat-input-wrapper input", "second request should hit 429");
await pageB.click(".code-chat-send");
await pageB.waitForTimeout(2500);
say(`dialogs in tab B: ${JSON.stringify(dialogsB)}`);
const chips429 = await pageB.$$eval(".code-chat-error, .code-chat-truncated, .error", (ns) => ns.map((n) => n.textContent));
say(`inline 429 text in tab B: ${JSON.stringify(chips429)}`);
say(`tab B input restored: ${JSON.stringify(await pageB.$eval(".code-chat-input-wrapper input", (n) => n.value))}`);
await pageB.click(".code-chat-stop").catch(() => {});
await pageB.close();
await page.waitForTimeout(2500);

say("\n-- E4b: limits via API --");
const limits = await page.evaluate(async (t) => {
  const call = async (body) => {
    const r = await fetch("/code/chat", { method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
      body: JSON.stringify(body) });
    return { status: r.status, body: (await r.text()).slice(0, 100) };
  };
  return {
    empty: await call({ content: "   ", workspace_id: null }),
    long: await call({ content: "x".repeat(9000), workspace_id: null }),
    badModel: await call({ content: "hi", workspace_id: null, model: "not-a-model" }),
  };
}, token);
say(`API limits: ${JSON.stringify(limits)}`);
say(`dialogs in tab A: ${JSON.stringify(dialogsA)}`);
await browser.close();
