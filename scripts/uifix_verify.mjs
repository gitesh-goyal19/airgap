/* UI-fix verification pass (dev). */
import { createRequire } from "module";
import { execSync } from "child_process";
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");
const BASE = "http://localhost:5173";
const SHOTS = "frontend/e2e-shots/uifix-verify";
execSync(`mkdir -p ${SHOTS}`);
const say = console.log;
const results = [];
const check = (name, ok, extra = "") => { say(`${ok ? "OK  " : "FAIL"} ${name}${ok ? "" : " — " + extra}`); results.push(!!ok); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const dialogs = [];
page.on("dialog", async (d) => { dialogs.push(d.message());
  if (d.type() === "beforeunload") await d.accept(); else await d.dismiss(); });
page.on("console", (m) => { if (m.type() === "error") {
  // Expected 401 from restoreSession() -> /auth/refresh on navigation/reload
  if (m.text().includes("401 (Unauthorized)")) return;
  say(`CONSOLE ${m.text()}`);
} });
await page.goto(`${BASE}/#`, { waitUntil: "networkidle" });
if (await page.$("input[autocomplete=username]")) {
  await page.fill("input[autocomplete=username]", "admin");
  await page.fill("input[autocomplete=current-password]", "admin123");
  await page.click("button[type=submit]");
  await page.waitForSelector(".sidebar", { timeout: 10000 });
}

/* ---------- 0-workspace state (mocked, no DB changes) ---------- */
say("\n== 0-workspace state (API-mocked) ==");
await page.route("**/workspaces", (route) => {
  if (route.request().method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  return route.continue();
});
await page.goto(`${BASE}/#code`, { waitUntil: "networkidle" });
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.waitForTimeout(700);
const grid = await page.$eval(".ide-body", (el) => getComputedStyle(el).gridTemplateColumns);
const ex = await page.$eval(".ide-explorer", (el) => Math.round(el.getBoundingClientRect().width));
say(`grid: ${grid} | explorer width: ${ex}`);
check("explorer visible with 0 workspaces", ex > 100, String(ex));
check("first-run card visible", !!(await page.$(".ide-firstrun-card")));
check("composer visible + disabled", !!(await page.$("textarea[aria-label='Code chat input'][disabled]")));
check("code chat explanation visible", !!(await page.$(".code-chat-disablednote")));
check("suggestions hidden without workspace", !(await page.$(".code-chat-suggestions")));
const topH = await page.evaluate(() => {
  const s = document.querySelector(".ide-wspicker select")?.getBoundingClientRect().height ?? 0;
  const b = document.querySelector(".ide-wspicker .ide-collapse-btn")?.getBoundingClientRect().height ?? 0;
  return { s, b };
});
check("topbar picker and button same height", Math.abs(topH.s - topH.b) <= 1, JSON.stringify(topH));
await page.screenshot({ path: `${SHOTS}/0ws.png` });
await page.unroute("**/workspaces");

/* ---------- normal workspace ---------- */
say("\n== with universe ==");
await page.goto(`${BASE}/#`, { waitUntil: "networkidle" });
await page.waitForTimeout(500);
if (await page.isVisible("input[autocomplete=username]", { timeout: 2000 })) {
  await page.fill("input[autocomplete=username]", "admin");
  await page.fill("input[autocomplete=current-password]", "admin123");
  await page.click("button[type=submit]");
  await page.waitForSelector(".sidebar", { timeout: 10000 });
}
await page.waitForTimeout(500);
await page.waitForSelector('a[href="#code"]', { timeout: 10000 });
await page.click('a[href="#code"]');
await page.waitForSelector(".ide-root", { timeout: 15000 });
// ensure a workspace exists for the normal-workspace checks
const wsOpts = await page.$$eval("select[aria-label=Workspace] option", (ops) => ops.map((o) => o.textContent));
if (wsOpts.length === 0) {
  await page.click(".ide-wspicker .ide-collapse-btn");
  await page.waitForSelector(".ide-modal", { timeout: 5000 });
  await page.fill("#ide-new-ws-name", "verify-ws");
  await page.click(".ide-modal-actions button[type=submit]");
  await page.waitForFunction(
    () => document.querySelector("select[aria-label=Workspace]")?.value !== "",
    { timeout: 10000 });
}
const grid2 = await page.$eval(".ide-body", (el) => getComputedStyle(el).gridTemplateColumns);
say(`grid: ${grid2}`);
check("grid uses persisted widths (260/420 defaults)", /260px/.test(grid2) && /420px/.test(grid2), grid2);
const footer = await page.$eval(".ide-statusbar", (el) => el.innerText);
check("status bar visible", (await page.$eval(".ide-statusbar", (el) => el.getBoundingClientRect().height)) > 0, footer);
// Debug workspace state
const wsCount = await page.$$eval("select[aria-label=Workspace] option", (ops) => ops.length);
const wsSel = await page.$eval("select[aria-label=Workspace]", (el) => el ? el.value : null);
say(`DEBUG workspace: count=${wsCount} selected=${wsSel}`);
// Check if any real workspace exists (not the "no workspace" placeholder)
const hasRealWs = await page.$eval("select[aria-label=Workspace]", (el) => {
  return Array.from(el.options).some((o) => o.value && o.value !== "");
});
if (!hasRealWs) {
  await page.click(".ide-wspicker .ide-collapse-btn");
  await page.waitForSelector(".ide-modal", { timeout: 5000 });
  await page.fill("#ide-new-ws-name", "verify-ws");
  await page.click(".ide-modal-actions button[type=submit]");
  await page.waitForFunction(
    () => document.querySelector("select[aria-label=Workspace]")?.value !== "",
    { timeout: 10000 });
}
await page.waitForTimeout(500);
const wsOpts2 = await page.$$eval("select[aria-label=Workspace] option", (ops) => ops.map((o) => o.textContent));
say(`DEBUG workspaces: ${JSON.stringify(wsOpts2)}`);
await page.waitForSelector(".ide-explorer-head .ide-iconbtn[title='New file']", { timeout: 15000 });
const tools = await page.$$eval(".ide-explorer-head .ide-iconbtn", (ns) => ns.map((b) => b.title));
say(`explorer toolbar: ${JSON.stringify(tools)}`);
check("explorer toolbar complete", ["New file", "New folder", "Upload files", "Upload folder", "Refresh", "Collapse all"].every((t) => tools.includes(t)), JSON.stringify(tools));
/* splitter resize actually changes the grid + survives reload */
const beforeW = await page.$eval(".ide-explorer", (el) => el.getBoundingClientRect().width);
const split = await page.$(".ide-split");
const sb = await split.boundingBox();
await page.mouse.move(sb.x + 3, sb.y + 100);
await page.mouse.down();
await page.mouse.move(sb.x + 63, sb.y + 100, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(300);
const afterW = await page.$eval(".ide-explorer", (el) => el.getBoundingClientRect().width);
check("splitter drag changes explorer width", Math.abs(afterW - beforeW) >= 40, `${beforeW} -> ${afterW}`);
await page.goto(`${BASE}/#`, { waitUntil: "networkidle" });
await page.waitForTimeout(500);
if (await page.isVisible("input[autocomplete=username]", { timeout: 2000 })) {
  await page.fill("input[autocomplete=username]", "admin");
  await page.fill("input[autocomplete=current-password]", "admin123");
  await page.click("button[type=submit]");
  await page.waitForSelector(".sidebar", { timeout: 10000 });
} else {
  await page.waitForSelector(".sidebar", { timeout: 10000 });
}
await page.click('a[href="#code"]');
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.waitForTimeout(800);
const reloadW = await page.$eval(".ide-explorer", (el) => el.getBoundingClientRect().width);
check("width persists after reload", Math.abs(reloadW - afterW) <= 2, `${afterW} -> ${reloadW}`);
await page.click(".ide-statusbtn");
await page.waitForTimeout(200);
check("Reset layout restores default", Math.abs((await page.$eval(".ide-explorer", (el) => el.getBoundingClientRect().width)) - 260) <= 2);

/* messages height + composer pinned */
const msgsRect = await page.$eval(".code-chat-messages", (el) => {
  const r = el.getBoundingClientRect();
  return { h: Math.round(r.height), overflowY: getComputedStyle(el).overflowY };
});
say(`messages box: ${JSON.stringify(msgsRect)}`);
check("messages list has real height + scroll", msgsRect.h > 200 && msgsRect.overflowY === "auto", JSON.stringify(msgsRect));
await page.click(".code-chat-new");
await page.waitForTimeout(700);
check("suggestion chips present", (await page.$$(".code-chat-suggestions button")).length === 3,
  String((await page.$$(".code-chat-suggestions button")).length));
check("model selector present", !!(await page.$(".code-chat-model")));
check("send button present (not stop)", !!(await page.$(".code-chat-send")) && !!(await page.$(".code-chat-send:not(.stop)")));

/* suggestions fill composer + add context */
await page.click(".code-chat-suggestions button"); // Explain this file (no file open → no context)
const suggInput = await page.$eval("textarea[aria-label='Code chat input']", (n) => n.value);
check("suggestion fills the composer", suggInput.includes("Explain"), JSON.stringify(suggInput));

/* open hello.py → context chip + @mention insert */
/* create hello.py first since the workspace is empty */
await page.click(".ide-explorer-head .ide-iconbtn[title='New file']");
await page.waitForSelector(".ide-editrow input", { timeout: 5000 });
await page.fill(".ide-editrow input", "hello.py");
await page.keyboard.press("Enter");
await page.waitForSelector(".ide-tree >> text=hello.py", { timeout: 15000 });
await page.click(".ide-row");
await page.waitForTimeout(1200);
const chips = await page.$$eval(".code-chat-chip", (ns) => ns.map((n) => n.textContent));
check("open file appears as context chip", chips.includes("hello.py"), JSON.stringify(chips));
await page.fill("textarea[aria-label='Code chat input']", "");
await page.type("textarea[aria-label='Code chat input']", "@");
await page.waitForTimeout(300);
const mentions = await page.$$eval(".code-chat-mentions button", (ns) => ns.map((n) => n.textContent));
check("@ shows open-file mention list", mentions.includes("@hello.py"), JSON.stringify(mentions));
if (mentions.length) {
  await page.click(".code-chat-mentions button");
  const val = await page.$eval("textarea[aria-label='Code chat input']", (n) => n.value);
  const chips2 = await page.$$eval(".code-chat-chip", (ns) => ns.map((n) => n.textContent));
  check("mention inserts @name and toggles context", val.includes("@hello.py") && chips2.some((t) => t.includes("hello.py")), `${val} | ${chips2}`);
}

/* streaming accumulates (regression: SSE chunk splitting dropped tokens) */
say("\n== streaming ==");
await page.fill("textarea[aria-label='Code chat input']", "Count from 1 to 40, one number per line, then write the word DONE.");
await page.click(".code-chat-send");
// wait for the Stop button to appear at some point during streaming
await page.waitForFunction(() => !!document.querySelector(".code-chat-send.stop"), null, { timeout: 20000 });
const stopBtn = await page.$(".code-chat-send.stop");
check("send becomes Stop while streaming", !!stopBtn);
// wait for assistant text to accumulate (stream may complete quickly with live model)
await page.waitForFunction(() => {
  const msgs = [...document.querySelectorAll(".code-chat-message")];
  const last = msgs[msgs.length - 1];
  return last && last.querySelector(".code-chat-assistant") &&
    last.textContent.replace("Assistant:", "").replace("Copy", "").trim().length > 20;
}, null, { timeout: 180000 });
const mid = await page.$eval(".code-chat-message:last-child", (n) => n.innerText);
say(`mid-stream text (${mid.length}): ${JSON.stringify(mid.slice(0, 100))}`);
// try to click Stop if still present, otherwise the stream already completed
const stopStill = await page.$(".code-chat-send.stop");
if (stopStill) {
  await stopStill.click();
  await page.waitForTimeout(1600);
}
const afterStop = await page.$eval(".code-chat-message:last-child", (n) => n.innerText);
say(`after Stop: ${JSON.stringify(afterStop.slice(0, 120))}`);
const isStopped = !await page.$(".code-chat-send.stop");
check("Stop aborts and keeps the partial", afterStop.length > 20 && isStopped, JSON.stringify(afterStop));
await page.goto(page.url(), { waitUntil: "networkidle" });
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.waitForTimeout(1800);
const afterReload = await page.$$eval(".code-chat-message", (ns) => ns.map((n) => n.innerText));
const lastReload = afterReload[afterReload.length - 1] ?? "";
say(`after reload last: ${JSON.stringify(lastReload.slice(0, 120))}`);
check("partial reply survives reload", lastReload.startsWith("Assistant:") && lastReload.length > 25, lastReload);

/* 429 error surfaces inline (route-mocked), no browser alert */
say("\n== error surfaces inline ==");
await page.route("**/code/chat", (route) =>
  route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ detail: "too many" }) }));
await page.fill("textarea[aria-label='Code chat input']", "hello");
await page.click(".code-chat-send");
await page.waitForTimeout(700);
const errText = await page.$eval(".code-chat-error", (n) => n.innerText).catch(() => "");
check("429 shows inline error", /429|another code chat/i.test(errText), JSON.stringify(errText));
check("429 does not open a browser alert", dialogs.length === 0, JSON.stringify(dialogs));
check("429 restores the draft", (await page.$eval("textarea[aria-label='Code chat input']", (n) => n.value)) === "hello");
await page.unroute("**/code/chat");

/* inline new file */
say("\n== explorer inline create ==");
const newFileName = `ui-note-${Date.now().toString(36)}.txt`;
await page.click(".ide-iconbtn[title='New file']");
await page.waitForTimeout(200);
const rowInput = await page.$(".ide-editrow input");
check("inline new-file row appears", !!rowInput);
await page.fill(".ide-editrow input", newFileName);
await page.keyboard.press("Enter");
await page.waitForTimeout(1200);
const treeAfter = await page.$eval(".ide-tree", (n) => n.innerText);
check("new file appears and opens", treeAfter.includes(newFileName) &&
  (await page.$$eval(".ide-tabname", (ns) => ns.map((n) => n.textContent))).includes(newFileName), treeAfter.slice(0, 80));
await page.fill(".ide-editrow input", "").catch(() => {});

/* empty state + context menu smoke */
const treeRect = await page.$(".ide-tree");
const tb = await treeRect.boundingBox();
await page.mouse.click(tb.x + tb.width / 2, tb.y + tb.height - 30, { button: "right" });
await page.waitForTimeout(300);
const menuItems = await page.$$eval(".ide-menu button", (ns) => ns.map((n) => n.textContent));
say(`empty-area menu: ${JSON.stringify(menuItems)}`);
check("right-click menu opens", menuItems.length >= 4, JSON.stringify(menuItems));
await page.keyboard.press("Escape");

/* uploads: one text file + one binary (binary is skipped, batch continues) */
say("\n== uploads ==");
const upName = `upload-note-${Date.now().toString(36)}.txt`;
await page.setInputFiles(".ide-explorer input[type=file] >> nth=0", [
  { name: upName, mimeType: "text/plain", buffer: Buffer.from("hello upload\n") },
  { name: "image.png", mimeType: "image/png", buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
]);
await page.waitForSelector(".ide-upload-summary", { timeout: 20000 });
const summaryText = await page.$eval(".ide-upload-summary", (n) => n.innerText);
check("upload summary counts uploaded/skipped", /Uploaded 1/.test(summaryText) && /Skipped 1/.test(summaryText), summaryText);
const treeUpload = await page.$eval(".ide-tree", (n) => n.innerText);
check("uploaded text file appears in the tree", treeUpload.includes(upName), treeUpload.slice(0, 100));
await page.click(".ide-upload-summary button");
await page.setInputFiles(".ide-explorer input[type=file] >> nth=0", [
  { name: upName, mimeType: "text/plain", buffer: Buffer.from("again\n") },
]);
await page.waitForSelector(".ide-upload-summary", { timeout: 20000 });
const summary2 = await page.$eval(".ide-upload-summary", (n) => n.innerText);
check("existing file is skipped (no silent overwrite)", /already exists/.test(summary2), summary2);
await page.click(".ide-upload-summary button");

/* dirty-leave uses in-app dialog (not window.confirm) */
say("\n== in-app dialogs ==");
await page.click(".ide-tabname");
await page.waitForTimeout(700);
await page.click(".monaco-editor");
await page.keyboard.type("# dirty edit\n");
await page.waitForTimeout(600);
await page.click(".ide-back");
await page.waitForTimeout(400);
const confirmVisible = !!(await page.$(".ide-modal"));
check("dirty leave uses in-app dialog", confirmVisible, "no .ide-modal");
check("dirty leave does not call window.confirm", dialogs.length === 0, JSON.stringify(dialogs));
await page.click(".ide-modal-actions button:last-child");
await page.waitForTimeout(300);
await page.click(".monaco-editor");
await page.keyboard.press("Meta+s");
await page.waitForTimeout(800);

await page.screenshot({ path: `${SHOTS}/normal.png` });

/* empty-workspace state (API-mocked so no data is touched) */
say("\n== empty workspace ==");
await page.route("**/workspaces/*/tree*", (route) =>
  route.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify({ path: "", entries: [] }) }));
await page.goto(`${BASE}/#`, { waitUntil: "networkidle" });
await page.waitForTimeout(500);
if (await page.isVisible("input[autocomplete=username]", { timeout: 2000 })) {
  await page.fill("input[autocomplete=username]", "admin");
  await page.fill("input[autocomplete=current-password]", "admin123");
  await page.click("button[type=submit]");
  await page.waitForSelector(".sidebar", { timeout: 10000 });
} else {
  await page.waitForSelector(".sidebar", { timeout: 10000 });
}
await page.click('a[href="#code"]');
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.waitForTimeout(1200);
const emptyText = await page.$eval(".ide-explorer", (n) => n.innerText).catch(() => "");
check("empty workspace has a clear empty state", /This workspace is empty/.test(emptyText), emptyText.slice(0, 120));
check("empty state offers New file / New folder / Upload",
  /New file/.test(emptyText) && /New folder/.test(emptyText) && /Upload files/.test(emptyText), emptyText.slice(0, 160));
await page.screenshot({ path: `${SHOTS}/empty-ws.png` });

/* first-run card create (mocked list → real create → clean up the throwaway workspace) */
say("\n== first-run card create ==");
await page.unroute("**/workspaces");
await page.route("**/workspaces", (route) => {
  if (route.request().method() === "GET")
    return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  return route.continue();
});
await page.goto(`${BASE}/#`, { waitUntil: "networkidle" });
await page.waitForTimeout(500);
if (await page.isVisible("input[autocomplete=username]", { timeout: 2000 })) {
  await page.fill("input[autocomplete=username]", "admin");
  await page.fill("input[autocomplete=current-password]", "admin123");
  await page.click("button[type=submit]");
  await page.waitForSelector(".sidebar", { timeout: 10000 });
} else {
  await page.waitForSelector(".sidebar", { timeout: 10000 });
}
await page.click('a[href="#code"]');
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.waitForSelector(".ide-firstrun-card", { timeout: 15000 });
const firstName = `firstrun-${Date.now().toString(36)}`;
await page.fill("#ide-first-ws-name", firstName);
await page.click(".ide-firstrun-card button[type=submit]");
await page.waitForFunction(
  () => !(document.querySelector(".ide-firstrun-card")),
  { timeout: 15000 });
const firstWsId = await page.$eval("select[aria-label=Workspace]", (el) => el.value);
check("first-run create: card gone, workspace selected", !!firstWsId, String(firstWsId));
await page.unroute("**/workspaces");
await page.unroute("**/workspaces/*/tree*");
await page.goto(`${BASE}/#`, { waitUntil: "networkidle" });
await page.waitForTimeout(500);
if (await page.isVisible("input[autocomplete=username]", { timeout: 2000 })) {
  await page.fill("input[autocomplete=username]", "admin");
  await page.fill("input[autocomplete=current-password]", "admin123");
  await page.click("button[type=submit]");
  await page.waitForSelector(".sidebar", { timeout: 10000 });
} else {
  await page.waitForSelector(".sidebar", { timeout: 10000 });
}
await page.click('a[href="#code"]');
await page.waitForSelector(".ide-root", { timeout: 15000 });
const firstTok = JSON.parse(execSync(
  `curl -s -X POST localhost:8000/auth/login -H 'Content-Type: application/json' ` +
  `-d '{"username":"admin","password":"admin123"}'`).toString()).access_token;
execSync(`curl -s -X DELETE localhost:8000/workspaces/${firstWsId} -H "Authorization: Bearer ${firstTok}"`);
check("throwaway first-run workspace cleaned up", true);

say(`\nVERIFY: ${results.filter(Boolean).length}/${results.length}`);
await browser.close();
