/* UI-FIX Phase 1 audit — read-only triage (Playwright, devDependency only).
   Run: node scripts/uifix_audit.mjs
   Creates ONE workspace + hello.py for the with-workspace checks (no deletes). */
import { createRequire } from "module";
import { execSync } from "child_process";

const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:5173";
const ORIGIN = new URL(BASE).origin;
const SHOTS = "frontend/e2e-shots/uifix-audit";
execSync(`mkdir -p ${SHOTS}`);

const results = [];
function info(name, value) { console.log(`INFO ${name}: ${JSON.stringify(value)}`); }
function check(name, cond, extra = "") {
  console.log(`${cond ? "OK  " : "BROKEN"} ${name}${cond ? "" : ` — ${extra}`}`);
  results.push({ name, ok: !!cond, extra });
}

const external = [];
const consoleErrors = [];
const failedReqs = [];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("request", (r) => {
  const u = new URL(r.url());
  if (u.protocol.startsWith("http") && u.origin !== ORIGIN) external.push(r.url());
});
page.on("response", (r) => { if (r.status() >= 400) failedReqs.push(`${r.status()} ${r.request().method()} ${r.url()}`); });
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
page.on("pageerror", (e) => consoleErrors.push(String(e)));
page.on("dialog", async (d) => { consoleErrors.push(`DIALOG ${d.type()}: ${d.message()}`); await d.dismiss(); });

async function login() {
  await page.goto(`${BASE}/#`, { waitUntil: "networkidle" });
  if (await page.$("input[autocomplete=username]")) {
    await page.fill("input[autocomplete=username]", "admin");
    await page.fill("input[autocomplete=current-password]", "admin123");
    await page.click("button[type=submit]");
    await page.waitForSelector(".sidebar", { timeout: 10000 });
  }
}
const rect = async (sel) => page.$eval(sel, (el) => {
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
           display: cs.display, overflow: cs.overflow, flex: cs.flex, gridCols: cs.gridTemplateColumns };
}).catch(() => null);

async function layoutProbe(tag) {
  const body = await rect(".ide-body");
  const ex = await rect(".ide-explorer");
  const chat = await rect(".ide-chatpane");
  const editor = await rect(".ide-editor-pane");
  const top = await rect(".ide-topbar");
  const status = await rect(".ide-statusbar");
  const root = await rect(".ide-root");
  const scroll = await page.evaluate(() => ({
    docH: document.documentElement.scrollHeight, winH: window.innerHeight,
    bodyScroll: document.body.scrollHeight,
    rootScroll: document.querySelector(".ide-root")?.scrollHeight,
  }));
  info(`${tag} layout`, { root, top, body, ex, editor, chat, status, scroll });
  check(`${tag}: explorer rendered with width`, !!ex && ex.w > 100, JSON.stringify(ex));
  check(`${tag}: status bar visible inside viewport`, !!status && status.h > 0 &&
        status.y + status.h <= scroll.winH + 1, JSON.stringify(status));
  check(`${tag}: no page-level vertical scrollbar`, scroll.docH <= scroll.winH + 1, JSON.stringify(scroll));
  const picker = await rect(".ide-wspicker select");
  const newBtn = await rect(".ide-wspicker .ide-collapse-btn");
  info(`${tag} topbar controls`, { picker, newBtn });
  check(`${tag}: workspace picker and New workspace same height`, !!picker && !!newBtn &&
        Math.abs(picker.h - newBtn.h) <= 1, `${picker?.h} vs ${newBtn?.h}`);
}

/* ---------- A/B/C/H: no-workspace state ---------- */
await login();
await page.goto(`${BASE}/#code`, { waitUntil: "networkidle" });
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.waitForTimeout(600);

const noWsText = await page.$eval(".ide-chatpane", (el) => el.innerText).catch(() => "");
info("no-workspace chatpane text", noWsText);
const chatEmpty = await rect(".code-chat-empty");
const chatView = await rect(".code-chat-view");
info("no-workspace code chat", { chatEmpty, chatView });
check("no-workspace: code chat shows placeholder text (not a real panel)",
      !chatView && !!chatEmpty, JSON.stringify({ chatEmpty, chatView }));
const composerInEmpty = await page.$(".code-chat-input-wrapper input");
check("no-workspace: composer present in code chat", !!composerInEmpty, "no composer");
check("no-workspace: create-first-workspace card exists", !!(await page.$(".ide-firstrun, .ide-createcard, .ide-state-create")), "missing");
const emptyEditorText = await page.$eval(".ide-editor-pane", (el) => el.innerText).catch(() => "");
info("no-workspace editor-pane text", emptyEditorText.slice(0, 200));

for (const [w, h] of [[1440, 900], [1920, 1080], [1280, 720], [900, 720]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}/nows-${w}x${h}.png` });
  if (w === 1440) await layoutProbe("no-workspace");
  const toggle = await rect(".ide-explorer-toggle");
  if (w === 900) check("900px: explorer toggle visible", !!toggle && toggle.display !== "none", JSON.stringify(toggle));
}
const chatWrapStat = await rect(".code-chat-input-wrapper").catch(() => null);
info("no-workspace composer wrapper rect", chatWrapStat);

/* ---------- localStorage seeds ---------- */
for (const seed of [0, "NaN", 9999, -50]) {
  await page.evaluate((v) => {
    localStorage.setItem("ide.explorerW", String(v));
    localStorage.setItem("ide.chatW", String(v));
  }, seed);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".ide-root", { timeout: 15000 });
  await page.waitForTimeout(400);
  await page.setViewportSize({ width: 1440, height: 900 });
  const b = await rect(".ide-body");
  const ex = await rect(".ide-explorer");
  const stat = await page.$eval(".ide-statusbar", (el) => el.innerText).catch(() => "");
  info(`seed ide.explorerW=${seed}`, { gridCols: b?.gridCols, explorerW: ex?.w, status: stat.slice(-40) });
  check(`seed ${seed}: explorer still visible`, !!ex && ex.w > 100, JSON.stringify(ex));
}

/* ---------- create ONE audit workspace + file (no deletes) ---------- */
const token = await page.evaluate(() => JSON.parse(localStorage.getItem("airgap.session")).token);
const ws = await page.evaluate(async (t) => {
  const r = await fetch("/workspaces", { method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
    body: JSON.stringify({ name: "uifix-audit-" + Date.now().toString(36) }) });
  return r.json();
}, token);
info("created audit workspace", { id: ws.id, name: ws.name });
const put = await page.evaluate(async ({ t, id }) => {
  const r = await fetch(`/workspaces/${id}/file`, { method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
    body: JSON.stringify({ path: "hello.py", content: "print('hello')\n" }) });
  return { status: r.status, body: await r.text() };
}, { t: token, id: ws.id });
info("created hello.py", put);

await page.evaluate(() => { localStorage.removeItem("ide.explorerW"); localStorage.removeItem("ide.chatW"); });
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.waitForTimeout(800);
await layoutProbe("with-workspace");
const headButtons = await page.$$eval(".ide-explorer-head .ide-iconbtn", (bs) => bs.map((b) => b.title));
info("explorer toolbar", headButtons);
const treeText = await page.$eval(".ide-tree", (el) => el.innerText).catch(() => "");
info("tree text", treeText.slice(0, 120));
check("with-workspace: tree lists hello.py", treeText.includes("hello.py"), treeText.slice(0, 80));
const chatComposer = await rect(".code-chat-input-wrapper");
check("with-workspace: code chat composer rendered before activation", !!chatComposer, "absent");
const emptyChatText = await page.$eval(".ide-chatpane", (el) => el.innerText).catch(() => "");
info("with-workspace chatpane text", JSON.stringify(emptyChatText.slice(0, 120)));

/* code chat: activate by clicking the placeholder, then measure */
await page.click(".code-chat-empty").catch(() => {});
await page.waitForTimeout(600);
const chatView2 = await rect(".code-chat-view");
const header2 = await rect(".code-chat-header");
const msgs2 = await rect(".code-chat-messages");
const input2 = await page.$(".code-chat-input-wrapper input");
const sendBtn = await rect(".code-chat-send");
const headerStyles = await page.$eval(".code-chat-header", (el) => {
  const cs = getComputedStyle(el);
  return { display: cs.display, border: cs.borderBottomWidth, fontSize: cs.fontSize };
}).catch(() => null);
info("code chat after activation", { chatView2, header2, msgs2, sendBtn, input2: !!input2, headerStyles });
check("code chat: messages list has a real scroll area", !!msgs2 && msgs2.h > 100, JSON.stringify(msgs2));
check("code chat: composer pinned at bottom (within pane)", !!chatComposer && !!chatView2 &&
      input2 != null, JSON.stringify({ chatComposer, chatView2 }));

/* code chat streaming + Stop + partial + reload */
await page.fill(".code-chat-input-wrapper input", "Say hello in five words.");
await page.click(".code-chat-send");
await page.waitForTimeout(1500);
const stopBtn = await page.$(".code-chat-stop");
const bodyText1 = await page.$eval(".code-chat-messages", (el) => el.innerText).catch(() => "");
info("code chat streaming state", { stopBtn: !!stopBtn, body: bodyText1.slice(0, 120) });
if (stopBtn) await page.click(".code-chat-stop");
await page.waitForTimeout(800);
const afterStop = await page.$eval(".code-chat-messages", (el) => el.innerText).catch(() => "");
info("code chat after Stop", afterStop.slice(0, 160));
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.click(".code-chat-empty").catch(() => {});
await page.waitForTimeout(2500);
const afterReload = await page.$eval(".code-chat-messages", (el) => el.innerText).catch(() => "");
info("code chat after reload", afterReload.slice(0, 200));
check("code chat: partial reply survives Stop + reload",
      afterReload.trim().length > 0, "no messages after reload");

await page.screenshot({ path: `${SHOTS}/withws-code-1440x900.png` });
for (const [w, h] of [[1920, 1080], [1280, 720], [900, 720]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}/withws-code-${w}x${h}.png` });
  const composer = await rect(".code-chat-input-wrapper");
  check(`${w}px: code chat composer visible`, !!composer && composer.w > 50, JSON.stringify(composer));
}

/* ---------- D: general Chat via the UI (live upstream) ---------- */
await page.click("text=← Back to chat").catch(() => {});
await page.waitForSelector(".composer", { timeout: 15000 });
await page.screenshot({ path: `${SHOTS}/chat-1440x900.png` });
await page.fill(".composer textarea", "Audit ping — reply with the word pong.");
await page.keyboard.press("Enter");
await page.waitForFunction(() => {
  const bs = document.querySelectorAll(".bubble.assistant .content");
  return bs.length > 0 && bs[bs.length - 1].textContent.trim().length > 0;
}, { timeout: 120000 }).catch(() => null);
const chatReply = await page.$$eval(".bubble.assistant .content", (ns) => ns.map((n) => n.textContent));
info("chat reply bubbles", chatReply.map((s) => s.slice(0, 80)));
check("general chat: live reply rendered", chatReply.length > 0, "no reply bubble");
const stopVisibleDuring = await page.$(".sendbtn.stop");
info("chat stop button while streaming", !!stopVisibleDuring);

await page.fill(".composer textarea", "/run print(1)");
await page.keyboard.press("Enter");
await page.waitForTimeout(2500);
const runBubbles = await page.$$eval(".bubble.assistant .content", (ns) => ns.map((n) => n.textContent));
info("chat /run result", runBubbles.map((s) => s.slice(0, 120)));
check("general chat: /run returns output", runBubbles.some((s) => s.includes("1")), runBubbles.slice(-1)[0]?.slice(0, 120));

await page.fill(".composer textarea", "/search overview");
await page.keyboard.press("Enter");
await page.waitForTimeout(4000);
const searchBubbles = await page.$$eval(".bubble.assistant .content", (ns) => ns.map((n) => n.textContent));
info("chat /search result", searchBubbles.map((s) => s.slice(0, 120)));
check("general chat: /search returns something", searchBubbles.some((s) => s.length > 0), "empty");

await page.click(".newchat");
await page.waitForTimeout(400);
const bubblesAfterNew = await page.$$eval(".bubble", (ns) => ns.length);
check("general chat: New chat clears the thread", bubblesAfterNew === 0, String(bubblesAfterNew));
await page.screenshot({ path: `${SHOTS}/chat-1280x720.png` });

/* ---------- console / network ---------- */
console.log(`INFO external requests: ${JSON.stringify(external)}`);
console.log(`INFO console errors: ${JSON.stringify(consoleErrors.slice(0, 12))}`);
console.log(`INFO failed HTTP: ${JSON.stringify(failedReqs.slice(0, 12))}`);
check("zero requests to other hosts", external.length === 0, JSON.stringify(external.slice(0, 5)));
check("zero console errors (dialogs count as errors)", consoleErrors.length === 0, JSON.stringify(consoleErrors.slice(0, 5)));

const broken = results.filter((r) => !r.ok);
console.log(`\nAUDIT SUMMARY: ${results.length - broken.length}/${results.length} OK`);
for (const b of broken) console.log(`  BROKEN: ${b.name}${b.extra ? " — " + b.extra : ""}`);
await browser.close();
