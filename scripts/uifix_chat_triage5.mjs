/* Focused: Stop after real tokens, reload, then mention with open file. */
import { createRequire } from "module";
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");
const BASE = "http://localhost:5173";
const say = console.log;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on("console", (m) => { if (m.type() === "error") say(`CONSOLE ${m.text()}`); });
page.on("dialog", async (d) => { say(`DIALOG ${d.type()}: ${d.message()}`); await d.dismiss(); });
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
await page.click(".ide-row"); // hello.py
await page.waitForTimeout(1200);
await page.click(".code-chat-empty");
await page.waitForTimeout(1000);

say("-- streaming tokens, then Stop --");
await page.fill(".code-chat-input-wrapper input", "Write a 200-word story about a copper kettle. Plain prose only.");
await page.click(".code-chat-send");
let lastLen = 0;
for (let i = 0; i < 60; i++) {
  await page.waitForTimeout(1000);
  const s = await page.evaluate(() => {
    const msgs = [...document.querySelectorAll(".code-chat-message")];
    const last = msgs[msgs.length - 1];
    const asst = last?.querySelector(".code-chat-assistant");
    return { sending: !!document.querySelector(".code-chat-stop"), isAsst: !!asst, len: last ? last.innerText.length : 0,
             text: last ? last.innerText.slice(0, 80) : "" };
  });
  lastLen = s.len;
  if (i % 3 === 0 || s.len > 50) say(`t=${i + 1}s sending=${s.sending} asst=${s.isAsst} len=${s.len} ${JSON.stringify(s.text)}`);
  if (s.isAsst && s.len > 60) break;
  if (!s.sending) { say("stream ended before Stop"); break; }
}
await page.click(".code-chat-stop").catch(() => {});
await page.waitForTimeout(1200);
const stopped = await page.evaluate(() => [...document.querySelectorAll(".code-chat-message")].map((n) => ({
  cls: n.className, text: n.innerText.slice(0, 120),
})));
say(`after Stop: ${JSON.stringify(stopped.slice(-2))}`);

say("-- reload --");
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.waitForTimeout(400);
if (!(await page.$(".code-chat-input-wrapper input"))) { await page.click(".code-chat-empty"); await page.waitForTimeout(2000); }
const afterReload = await page.evaluate(() => [...document.querySelectorAll(".code-chat-message")].map((n) => ({
  cls: n.className, text: n.innerText.slice(0, 120),
})));
say(`after reload: ${JSON.stringify(afterReload.slice(-2))}`);

say("-- mention --");
await page.click(".ide-row");
await page.waitForTimeout(1000);
await page.click(".code-chat-input-wrapper input");
await page.fill(".code-chat-input-wrapper input", "");
await page.type(".code-chat-input-wrapper input", "@");
await page.waitForTimeout(600);
say(`mentions: ${JSON.stringify(await page.$$eval(".code-chat-mentions button", (ns) => ns.map((n) => n.textContent)))}`);
say(`chips: ${JSON.stringify(await page.$$eval(".code-chat-chip", (ns) => ns.map((n) => n.textContent)))}`);
const pick = await page.$(".code-chat-mentions button");
if (pick) {
  await pick.click();
  await page.waitForTimeout(300);
  say(`input after pick: ${JSON.stringify(await page.$eval(".code-chat-input-wrapper input", (n) => n.value))}`);
  say(`chips after pick: ${JSON.stringify(await page.$$eval(".code-chat-chip", (ns) => ns.map((n) => ({ t: n.textContent, on: n.className }))))}`);
}

say("-- feature presence --");
say(`model selector: ${!!(await page.$(".code-chat-view select"))} | suggestions: ${!!(await page.$(".code-chat-suggestion, .code-chat-suggest"))} | send: ${!!(await page.$(".code-chat-send"))} | stop: ${!!(await page.$(".code-chat-stop"))}`);
await browser.close();
