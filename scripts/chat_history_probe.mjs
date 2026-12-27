/* RED probe for the general-chat gaps found by the audit:
   1) a reload loses the whole thread
   2) a stopped reply is not saved server-side (absent after reload)
   3) New chat must not resurrect the previous thread on a later reload

   Run: node scripts/chat_history_probe.mjs   (app on :5173, backend on :8000, live model) */
import { createRequire } from "module";

const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:5173";
const failures = [];
function check(name, cond, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"}: ${name}${cond ? "" : ` — ${extra}`}`);
  if (!cond) failures.push(name);
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleErrors = [];
page.on("console", (m) => { if (m.type() === "error") {
  if (m.text().includes("401 (Unauthorized)")) return;
  consoleErrors.push(m.text());
} });
page.on("pageerror", (e) => consoleErrors.push(String(e)));

async function ensureLoggedIn() {
  if (await page.isVisible("input[autocomplete=username]", { timeout: 2000 })) {
    await page.fill("input[autocomplete=username]", "admin");
    await page.fill("input[autocomplete=current-password]", "admin123");
    await page.click("button[type=submit]");
  }
  await page.waitForSelector(".composer", { timeout: 10000 });
}

await page.goto(`${BASE}/#`, { waitUntil: "networkidle" });
await page.fill("input[autocomplete=username]", "admin");
await page.fill("input[autocomplete=current-password]", "admin123");
await page.click("button[type=submit]");
await page.waitForSelector(".composer", { timeout: 10000 });

// deterministic reply (command, no model dependency)
await page.click(".sidebar .newchat");
await page.waitForTimeout(300);
await page.fill(".composer textarea", "/run print(41+1)");
await page.click(".sendbtn");
await page.waitForFunction(
  () => [...document.querySelectorAll(".bubble.assistant .content")]
    .some((n) => n.textContent.includes("42")),
  { timeout: 60000 });
check("baseline: reply completes in the UI", true);

await page.reload({ waitUntil: "networkidle" });
await ensureLoggedIn();
await page.waitForTimeout(2500);
const afterReload = await page.$$eval(".bubble", (ns) => ns.length);
check("reload keeps the thread (user + assistant bubbles)", afterReload >= 2,
  `bubbles after reload: ${afterReload}`);

// New chat must start empty AND stay empty after another reload
await page.click(".sidebar .newchat");
await page.waitForTimeout(500);
check("New chat starts empty", (await page.$$(".bubble")).length === 0);
await page.reload({ waitUntil: "networkidle" });
await ensureLoggedIn();
await page.waitForTimeout(1500);
check("New chat stays empty after reload (no stale restore)",
  (await page.$$(".bubble")).length === 0);

// stopped reply: the partial must be saved and restored after reload
await page.fill(".composer textarea",
  "Write a 200 word story about a robot learning to paint.");
await page.click(".sendbtn");
await page.waitForSelector(".sendbtn.stop", { timeout: 10000 });
await page.waitForFunction(() => {
  const last = [...document.querySelectorAll(".bubble.assistant .content")].pop();
  return last && last.textContent.trim().length > 20;
}, { timeout: 120000 });
await page.click(".sendbtn.stop");
await page.waitForTimeout(4000);
await page.reload({ waitUntil: "networkidle" });
await ensureLoggedIn();
await page.waitForTimeout(4000);
const partial = await page.$$eval(".bubble.assistant .content",
  (ns) => ns.map((n) => n.textContent.trim()).filter(Boolean));
check("Stop saves the partial reply (visible again after reload)",
  partial.length > 0, "no assistant message after reload");

console.log("console errors:", consoleErrors.length ? consoleErrors : "none");
await browser.close();
if (failures.length) {
  console.error(`CHAT PROBE FAILED: ${failures.length} failing checks:`, failures);
  process.exit(1);
}
console.log("CHAT PROBE PASSED");
