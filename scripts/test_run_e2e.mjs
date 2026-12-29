/* Stage R3: End-to-end Run button test with real Docker.
   Prerequisites: Docker Desktop running, backend on :8000, frontend on :5173.
   Mocks /code/chat to return a proposal card with a python code block.
*/
import { createRequire } from "module";
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");
const execSync = require("child_process").execSync;

const BASE = "http://localhost:5173";
const ORIGIN = new URL(BASE).origin;

const failures = [];
function check(name, cond, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"}: ${name}${cond ? "" : " — " + extra}`);
  if (!cond) failures.push(name);
}

const PY_BLOCK = `print("Hello World")`;
const CPP_BLOCK = `#include <iostream>\nint main() { std::cout << "Hello World"; return 0; }`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const external = [];
let interceptedChat = 0;

page.on("request", (r) => {
  const u = new URL(r.url());
  if (u.protocol.startsWith("http") && u.origin !== ORIGIN) external.push(u.origin);
});
page.on("console", (m) => { if (m.type() === "error") console.log(`CONSOLE: ${m.text()}`); });
page.on("pageerror", (e) => console.log(`PAGE ERROR: ${e}`));
page.on("dialog", (d) => { d.dismiss().catch(() => {}); });

async function registerMock(codeBlock, langComment) {
  await page.route("**/code/chat", (route) => {
    if (route.request().method() === "POST") {
      interceptedChat++;
      console.log(`MOCK: intercepted /code/chat #${interceptedChat}`);
      const tokenStr = 'Here is your file:\n\n\`\`\`' + langComment + '\n// path: hello.' + (langComment === 'cpp' ? 'cpp' : 'py') + '\n' + codeBlock + '\n\`\`\`';
      const SSE_BODY = 'data: {"chat_id": 1}\n\n' + 'data: ' + JSON.stringify({ token: tokenStr }) + '\n\n' + 'data: [DONE]\n\n';
      route.fulfill({ body: SSE_BODY, contentType: "text/event-stream" });
    } else {
      route.continue();
    }
  });
}

async function login() {
  await page.goto(`${BASE}/#`, { waitUntil: "networkidle" });
  await page.fill("input[autocomplete=username]", "admin");
  await page.fill("input[autocomplete=current-password]", "admin123");
  await page.click("button[type=submit]");
  await page.waitForSelector(".sidebar", { timeout: 10000 });
}

async function shot(name) { await page.screenshot({ path: `frontend/e2e-shots/run-${name}.png` }); }

async function createWorkspace() {
  const wsOpts = await page.$$eval("select[aria-label=Workspace] option", (ops) =>
    ops.filter((o) => o.value && o.value !== "").map((o) => o.textContent));
  if (wsOpts.length === 0) {
    await page.click(".ide-wspicker .ide-collapse-btn");
    await page.waitForSelector(".ide-modal", { timeout: 5000 });
    await page.fill("#ide-new-ws-name", "run-e2e-" + Date.now().toString(36));
    await page.click(".ide-modal-actions button[type=submit]");
    await page.waitForFunction(
      () => document.querySelector("select[aria-label=Workspace]")?.value !== "",
      { timeout: 10000 });
    await page.waitForFunction(() => !document.querySelector(".ide-modal-backdrop"), { timeout: 5000 });
  }
  return await page.$eval("select[aria-label=Workspace]", (el) => el.value);
}

async function sendCodeChat(message) {
  await page.fill("textarea[aria-label='Code chat input']", message);
  await page.click(".code-chat-send");
  await page.waitForSelector(".code-chat-message", { timeout: 15000 });
}

async function waitForProposal() {
  await page.waitForFunction(() => {
    const cards = document.querySelectorAll(".code-chat-proposal");
    const msgs = document.querySelectorAll(".code-chat-message");
    return cards.length > 0 || msgs.length > 1;
  }, { timeout: 60000 });
  // Log what we see
  const cardCount = await page.evaluate(() => document.querySelectorAll(".code-chat-proposal").length);
  const msgCount = await page.evaluate(() => document.querySelectorAll(".code-chat-message").length);
  const lastMsg = await page.evaluate(() => {
    const msgs = document.querySelectorAll(".code-chat-message .content");
    return msgs.length ? msgs[msgs.length-1].textContent.slice(0, 200) : "";
  });
  console.log(`Cards: ${cardCount}, Messages: ${msgCount}, Last: ${lastMsg}`);
  check("proposal card appeared", cardCount > 0, `cards=${cardCount} msgs=${msgCount} last=${lastMsg}`);
}

async function createProposalFile() {
  const btns = await page.$$(".code-chat-proposal .code-chat-btn-create");
  let clicked = false;
  for (const btn of btns) {
    if (await btn.isVisible()) {
      await btn.click();
      clicked = true;
      break;
    }
  }
  check("create button clicked", clicked);
  await page.waitForTimeout(1000);
}

async function waitForFileInEditor(expectedName) {
  await page.waitForFunction((name) => {
    const tabs = document.querySelectorAll(".ide-tabname");
    return Array.from(tabs).some((t) => t.textContent.includes(name));
  }, expectedName, { timeout: 15000 });
}

async function clickRun() {
  const btns = await page.$$("button");
  let runBtn = null;
  for (const btn of btns) {
    const txt = await btn.textContent();
    if (txt.includes("▶ Run") || txt.includes("Run")) {
      runBtn = btn;
      break;
    }
  }
  check("Run button found", !!runBtn);
  if (runBtn) {
    await runBtn.click();
    await page.waitForTimeout(4000);
  }
}

async function getOutput() {
  return await page.$eval(".ide-output-pane", (el) => el.textContent).catch(() => "");
}

async function cleanupWorkspaces() {
  try {
    const adminTok = JSON.parse(execSync(
      `curl -s -X POST localhost:8000/auth/login -H 'Content-Type: application/json' ` +
      `-d '{"username":"admin","password":"admin123"}'`).toString()).access_token;
    const wsList = JSON.parse(execSync(
      `curl -s -H "Authorization: Bearer ${adminTok}" http://localhost:8000/workspaces`).toString());
    for (const w of wsList.filter((w) => w.name.startsWith("run-e2e-"))) {
      execSync(`curl -s -X DELETE http://localhost:8000/workspaces/${w.id} -H "Authorization: Bearer ${adminTok}"`);
    }
  } catch (e) { /* cleanup failure is not a test failure */ }
}

await registerMock(PY_BLOCK, "python");

await login();
await shot("login");

await page.click('a[href="#code"]');
await page.waitForSelector(".ide-root", { timeout: 15000 });

// Trial 1: Python hello world via proposal card
console.log("\n--- Trial 1: Python hello world ---");
const wsId1 = await createWorkspace();
check("workspace selected", !!wsId1);

await page.waitForFunction(() => !document.querySelector("textarea[aria-label='Code chat input']")?.disabled, { timeout: 10000 });
await sendCodeChat("create a hello world python file");
await waitForProposal();
check("proposal card appeared", true);
await createProposalFile();
await waitForFileInEditor("hello.py");
check("hello.py opened in editor", true);

await clickRun();
const out1 = await getOutput();
console.log("Trial 1 output:", out1.slice(0, 300));
check("output contains Hello World", out1.includes("Hello World"), out1.slice(0, 200));
check("exit code 0", out1.includes("exit 0") || out1.includes("exit_code\":0"), out1.slice(0, 200));

await cleanupWorkspaces();

// Trial 2: C++ hello world
await registerMock(CPP_BLOCK, "cpp");
await page.goto(`${BASE}/#code`, { waitUntil: "networkidle" });
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.waitForTimeout(500);
// Reload to ensure clean state from Trial 1
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(500);
// Re-login if needed after reload
if (await page.isVisible("input[autocomplete=username]", { timeout: 2000 })) {
  await page.fill("input[autocomplete=username]", "admin");
  await page.fill("input[autocomplete=current-password]", "admin123");
  await page.click("button[type=submit]");
  await page.waitForTimeout(500);
}
// Navigate to Code page - if already on IDE page, skip navigation
if (!(await page.isVisible(".ide-root", { timeout: 2000 }))) {
  await page.click('a[href="#code"]');
  await page.waitForSelector(".ide-root", { timeout: 15000 });
}
await page.waitForTimeout(500);

console.log("\n--- Trial 2: C++ hello world ---");
const wsId2 = await createWorkspace();
check("workspace selected", !!wsId2);

await page.waitForFunction(() => !document.querySelector("textarea[aria-label='Code chat input']")?.disabled, { timeout: 10000 });
await sendCodeChat("create a hello world cpp file");
await waitForProposal();
check("proposal card appeared", true);
await createProposalFile();
await waitForFileInEditor("hello.cpp");
check("hello.cpp opened in editor", true);

await clickRun();
const out2 = await getOutput();
console.log("Trial 2 output:", out2.slice(0, 300));
check("output contains Hello World", out2.includes("Hello World"), out2.slice(0, 200));
check("exit code 0", out2.includes("exit 0") || out2.includes("exit_code\":0"), out2.slice(0, 200));

await cleanupWorkspaces();

console.log(`\nIntercepted /code/chat requests: ${interceptedChat}`);
check("intercepted /code/chat requests > 0", interceptedChat > 0, String(interceptedChat));
console.log("external requests:", external.length ? external : "none");
check("zero requests to other hosts", external.length === 0);

await browser.close();
if (failures.length) {
  console.error(`RUN E2E TEST FAILED: ${failures.length} failing checks:`, failures);
  process.exit(1);
}
console.log("RUN E2E TEST PASSED");
