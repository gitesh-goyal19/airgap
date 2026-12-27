/* UI-FIX Phase 1 chat triage part 3 — real token Stop, then mention with an open file. */
import { createRequire } from "module";
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");
const BASE = "http://localhost:5173";
const say = console.log;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on("console", (m) => { if (m.type() === "error") say(`CONSOLE ${m.text()}`); });
await page.goto(`${BASE}/#`, { waitUntil: "networkidle" });
if (await page.$("input[autocomplete=username]")) {
  await page.fill("input[autocomplete=username]", "admin");
  await page.fill("input[autocomplete=current-password]", "admin123");
  await page.click("button[type=submit]");
  await page.waitForSelector(".sidebar", { timeout: 10000 });
}
await page.goto(`${BASE}/#code`, { waitUntil: "networkidle" });
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.waitForTimeout(700);
await page.click(".ide-row");
await page.waitForTimeout(1200);
say(`open tabs: ${JSON.stringify(await page.$$eval(".ide-tabname", (n) => n.map((x) => x.textContent)))}`);
await page.click(".code-chat-empty");
await page.waitForTimeout(1000);

say("\n-- Stop after real tokens --");
await page.fill(".code-chat-input-wrapper input", "Count from 1 to 60 slowly, one number per line. No other text.");
await page.click(".code-chat-send");
await page.waitForFunction(() => {
  const msgs = document.querySelectorAll(".code-chat-message");
  const last = msgs[msgs.length - 1];
  if (!last || !last.querySelector(".code-chat-assistant")) return false;
  return last.textContent.replace("Assistant:", "").replace("Copy", "").trim().length > 10;
}, { timeout: 120000 });
const streamed = await page.$eval(".code-chat-message:last-child", (n) => n.innerText);
say(`streamed before Stop (${streamed.length}): ${JSON.stringify(streamed.slice(-80))}`);
await page.click(".code-chat-stop");
await page.waitForTimeout(1200);
const stopState = await page.$$eval(".code-chat-message", (ns) => ns.map((n) => ({ cls: n.className, text: n.innerText.slice(0, 60) })));
say(`after Stop last 3: ${JSON.stringify(stopState.slice(-3))}`);
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.waitForTimeout(400);
if (!(await page.$(".code-chat-input-wrapper input"))) { await page.click(".code-chat-empty"); await page.waitForTimeout(2000); }
const afterReload = await page.$$eval(".code-chat-message", (ns) => ns.map((n) => ({ cls: n.className, text: n.innerText.slice(0, 80) })));
say(`after reload last 2: ${JSON.stringify(afterReload.slice(-2))}`);

say("\n-- mention with an open file --");
await page.click(".ide-row");
await page.waitForTimeout(1000);
await page.click(".code-chat-input-wrapper input");
await page.fill(".code-chat-input-wrapper input", "");
await page.type(".code-chat-input-wrapper input", "@");
await page.waitForTimeout(600);
say(`mentions: ${JSON.stringify(await page.$$eval(".code-chat-mentions button", (ns) => ns.map((n) => n.textContent)))}`);
say(`chips: ${JSON.stringify(await page.$$eval(".code-chat-chip", (ns) => ns.map((n) => n.textContent)))}`);
const clickable = await page.$(".code-chat-mentions button");
if (clickable) {
  await clickable.click();
  await page.waitForTimeout(300);
  say(`input after mention pick: ${JSON.stringify(await page.$eval(".code-chat-input-wrapper input", (n) => n.value))}`);
  say(`chips after pick: ${JSON.stringify(await page.$$eval(".code-chat-chip", (ns) => ns.map((n) => ({ t: n.textContent, on: n.className }))))}`);
}

say("\n-- suggestions / empty-chat state --");
const emptyVisible = await page.$$eval(".code-chat-suggestion, .code-chat-suggest", (ns) => ns.map((n) => n.textContent));
say(`suggestion chips: ${JSON.stringify(emptyVisible)}`);
say(`model selector present: ${!!(await page.$(".code-chat-view select"))}`);
say(`send/stop toggle: send=${!!(await page.$(".code-chat-send"))} stop=${!!(await page.$(".code-chat-stop"))}`);
await browser.close();
