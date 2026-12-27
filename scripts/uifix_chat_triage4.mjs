/* Focused diagnostic: watch code-chat DOM while streaming. */
import { createRequire } from "module";
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");
const BASE = "http://localhost:5173";
const say = console.log;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on("console", (m) => say(`CONSOLE ${m.type()}: ${m.text()}`));
page.on("dialog", async (d) => { say(`DIALOG ${d.type()}: ${d.message()}`); await d.dismiss(); });
page.on("response", (r) => { if (r.url().includes("/code/chat")) say(`RESP ${r.status()} ${r.url()}`); });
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
await page.click(".code-chat-empty");
await page.waitForTimeout(1000);

await page.fill(".code-chat-input-wrapper input", "Count from 1 to 20, one number per line.");
await page.click(".code-chat-send");
for (let i = 0; i < 20; i++) {
  await page.waitForTimeout(2000);
  const snap = await page.evaluate(() => ({
    sending: !!document.querySelector(".code-chat-stop"),
    thinking: document.querySelector(".code-chat-input-wrapper span")?.textContent ?? null,
    msgs: [...document.querySelectorAll(".code-chat-message")].map((n) => ({
      cls: n.className, text: n.innerText.slice(0, 70),
    })),
  }));
  say(`t=${(i + 1) * 2}s sending=${snap.sending} thinking=${JSON.stringify(snap.thinking)} msgs=${JSON.stringify(snap.msgs.slice(-2))}`);
  if (!snap.sending) break;
}
await page.click(".code-chat-stop").catch(() => {});
await page.waitForTimeout(1000);
const stopped = await page.evaluate(() => [...document.querySelectorAll(".code-chat-message")].map((n) => ({
  cls: n.className, text: n.innerText.slice(0, 100),
})));
say(`STOPPED ${JSON.stringify(stopped.slice(-2))}`);
await browser.close();
