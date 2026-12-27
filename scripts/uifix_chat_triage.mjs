/* UI-FIX Phase 1 chat triage — both chats, live backend. Read-only on data. */
import { createRequire } from "module";

const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:5173";
const ORIGIN = new URL(BASE).origin;

const out = [];
const say = (s) => { console.log(s); out.push(s); };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const dialogs = [];
const consoleErrors = [];
page.on("dialog", async (d) => { dialogs.push(`${d.type()}: ${d.message()}`); await d.dismiss(); });
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
page.on("pageerror", (e) => consoleErrors.push(String(e)));

async function login() {
  await page.goto(`${BASE}/#`, { waitUntil: "networkidle" });
  if (await page.$("input[autocomplete=username]")) {
    await page.fill("input[autocomplete=username]", "admin");
    await page.fill("input[autocomplete=current-password]", "admin123");
    await page.click("button[type=submit]");
    await page.waitForSelector(".sidebar", { timeout: 10000 });
  }
}
const token = async () => page.evaluate(() => JSON.parse(localStorage.getItem("airgap.session")).token);
const apiGet = async (path) => page.evaluate(async ({ t, p }) => {
  const r = await fetch(p, { headers: { Authorization: `Bearer ${t}` } });
  return { status: r.status, body: await r.json().catch(() => null) };
}, { t: await token(), p: path });

await login();

/* =================== GENERAL CHAT =================== */
say("\n=== D. General Chat ===");
await page.evaluate(() => localStorage.removeItem("airgap.chatId"));
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".composer textarea", { timeout: 15000 });

say("-- D1: streaming + Stop mid-reply --");
await page.fill(".composer textarea", "Write a slow 120-word story about a copper kettle. Plain prose.");
await page.keyboard.press("Enter");
await page.waitForFunction(() => !!document.querySelector(".sendbtn.stop"), { timeout: 20000 });
await page.waitForFunction(() => {
  const c = document.querySelector(".bubble.assistant .content");
  return c && c.textContent.trim().length > 15;
}, { timeout: 60000 });
await page.click(".sendbtn.stop");
await page.waitForFunction(() => !document.querySelector(".sendbtn.stop"), { timeout: 15000 });
await page.waitForTimeout(500);
const partialBubble = await page.$$eval(".bubble.assistant .content", (ns) => ns.map((n) => n.textContent));
const footer1 = await page.$eval(".composerbox .center-text, .composerbox p:last-child", (n) => n.textContent).catch(() => "");
say(`partial assistant bubble (${partialBubble.slice(-1)[0]?.length ?? 0} chars): ${JSON.stringify(partialBubble.slice(-1)[0]?.slice(0, 100))}`);
say(`footer: ${JSON.stringify(footer1)}`);
const chatId = Number((footer1.match(/#(\d+)/) || [])[1] || 0);
if (chatId) {
  const persisted = await apiGet(`/chats/${chatId}`);
  say(`server chat #${chatId} after Stop: ${JSON.stringify(persisted.body?.messages?.map((m) => [m.role, m.content.slice(0, 40)]))}`);
}
const userBubbleCount = await page.$$eval(".bubble.user", (n) => n.length);
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".composer textarea", { timeout: 15000 });
await page.waitForTimeout(1200);
const afterReload = await page.$$eval(".bubble", (n) => n.length);
const afterReloadText = await page.$eval(".thread", (n) => n.textContent.slice(0, 120)).catch(() => "");
say(`after reload: user messages before=${userBubbleCount}, bubbles after reload=${afterReload}, thread text=${JSON.stringify(afterReloadText)}`);
say(afterReload === 0 ? "BROKEN D1-history: thread is empty after reload (server has it: see above)" : "OK D1-history: thread restored after reload");

say("-- D2: /run print(1) --");
await page.click(".newchat");
await page.waitForSelector(".composer textarea", { timeout: 10000 });
await page.fill(".composer textarea", "/run print(1)");
await page.keyboard.press("Enter");
await page.waitForFunction(() => {
  const bs = document.querySelectorAll(".bubble.assistant .content");
  return bs.length > 0 && bs[bs.length - 1].textContent.trim().length > 0;
}, { timeout: 30000 }).catch(() => null);
await page.waitForTimeout(3000);
const runText = await page.$$eval(".bubble.assistant .content", (ns) => ns.map((n) => n.textContent));
say(`/run reply: ${JSON.stringify(runText.slice(-1)[0]?.slice(0, 200))}`);
const runErrs = await page.$$eval(".error", (ns) => ns.map((n) => n.textContent));
say(`page error nodes: ${JSON.stringify(runErrs)}`);

say("-- D3: /search --");
await page.fill(".composer textarea", "/search reactor pressure");
await page.keyboard.press("Enter");
await page.waitForFunction(() => {
  const bs = document.querySelectorAll(".bubble.assistant .content");
  return bs.length >= 2 && bs[bs.length - 1].textContent.includes("🔍");
}, { timeout: 30000 }).catch(() => null);
const searchText = await page.$$eval(".bubble.assistant .content", (ns) => ns.map((n) => n.textContent));
say(`/search reply: ${JSON.stringify(searchText.slice(-1)[0]?.slice(0, 140))}`);

/* =================== CODE CHAT =================== */
say("\n=== E. Code chat ===");
await page.goto(`${BASE}/#code`, { waitUntil: "networkidle" });
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.waitForTimeout(800);
await page.click(".code-chat-empty");
await page.waitForTimeout(1500);
const before = await page.$$eval(".code-chat-messages .code-chat-message", (ns) => ns.length);
say(`code chat messages on load: ${before}`);

say("-- E1: streaming + Stop mid-reply + reload --");
await page.fill(".code-chat-input-wrapper input", "Write a slow 120-word story about a copper kettle. Plain prose.");
await page.click(".code-chat-send");
await page.waitForFunction(() => !!document.querySelector(".code-chat-stop"), { timeout: 20000 });
await page.waitForFunction(() => {
  const c = document.querySelector(".code-chat-messages");
  return c && c.innerText.length > 40;
}, { timeout: 60000 });
await page.click(".code-chat-stop");
await page.waitForTimeout(1500);
const stopped = await page.$$eval(".code-chat-messages .code-chat-message", (ns) => ns.map((n) => ({
  cls: n.className, text: n.innerText.slice(0, 90),
})));
say(`code chat after Stop: ${JSON.stringify(stopped)}`);
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.click(".code-chat-empty");
await page.waitForTimeout(2500);
const reloaded = await page.$$eval(".code-chat-messages .code-chat-message", (ns) => ns.map((n) => ({
  cls: n.className, text: n.innerText.slice(0, 90),
})));
say(`code chat after reload: ${JSON.stringify(reloaded)}`);
say(reloaded.some((m) => m.text.startsWith("Assistant:")) ? "OK E1: partial/full reply persisted server-side across reload" : "BROKEN E1: no assistant reply after reload");

say("-- E2: @mention + context chips --");
await page.click(".code-chat-input-wrapper input");
await page.type(".code-chat-input-wrapper input", "@");
await page.waitForTimeout(400);
const mentions = await page.$$eval(".code-chat-mentions button", (ns) => ns.map((n) => n.textContent));
say(`mention list while typing @: ${JSON.stringify(mentions)}`);
const chipsBefore = await page.$$eval(".code-chat-chip", (ns) => ns.map((n) => n.textContent));
say(`context chips (open tabs): ${JSON.stringify(chipsBefore)}`);
if (mentions.length) {
  await page.click(".code-chat-mentions button");
  await page.waitForTimeout(300);
  const chipsAfter = await page.$$eval(".code-chat-chip", (ns) => ns.map((n) => n.textContent));
  say(`chips after picking mention: ${JSON.stringify(chipsAfter)}`);
}

say("-- E3: one-stream 429 surfaced in UI (second tab) --");
const pageB = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const dialogsB = [];
pageB.on("dialog", async (d) => { dialogsB.push(`${d.type()}: ${d.message()}`); await d.dismiss(); });
await pageB.goto(`${BASE}/#code`, { waitUntil: "networkidle" });
await pageB.waitForSelector(".ide-root", { timeout: 15000 });
await pageB.click(".code-chat-empty");
await pageB.waitForTimeout(1000);
await page.fill(".code-chat-input-wrapper input", "Write a very slow 300-word story about a brass compass.");
await page.click(".code-chat-send");
await page.waitForFunction(() => !!document.querySelector(".code-chat-stop"), { timeout: 20000 });
await page.waitForTimeout(1200);
await page.fill(".code-chat-input-wrapper input", "second request should hit 429");
await page.click(".code-chat-send");
await page.waitForTimeout(2000);
say(`429 dialog observed: ${JSON.stringify(dialogsB)}`);
say(`429 inline error nodes: ${JSON.stringify(await pageB.$$eval(".code-chat-error, .code-chat-truncated", (ns) => ns.map((n) => n.textContent)))}`);
await pageB.click(".code-chat-stop").catch(() => {});
await pageB.close();

say("-- E4: limits via API (UI reachability noted) --");
const limits = await page.evaluate(async (t) => {
  const call = async (body) => {
    const r = await fetch("/code/chat", { method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
      body: JSON.stringify(body) });
    return { status: r.status, body: (await r.text()).slice(0, 120) };
  };
  return {
    long: await call({ content: "x".repeat(9000), workspace_id: null }),
    badModel: await call({ content: "hi", workspace_id: null, model: "not-a-model" }),
    empty: await call({ content: "   ", workspace_id: null }),
  };
}, await token());
say(`API limits: ${JSON.stringify(limits)}`);

say(`\nconsole errors: ${JSON.stringify(consoleErrors.slice(0, 10))}`);
say(`dialogs on main page: ${JSON.stringify(dialogs)}`);
await browser.close();
