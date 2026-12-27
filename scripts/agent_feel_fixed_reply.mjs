/* Stage 1 agent-feel fixed-reply test (no live model). */
import { createRequire } from "module";
import { execSync } from "child_process";
import fs from "fs";
import path from "path";

const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:5173";
const ORIGIN = new URL(BASE).origin;
const SHOTS = "frontend/e2e-shots";
execSync(`mkdir -p ${SHOTS}`);

const CODE_BLOCK = `#include <iostream>\nint main() { std::cout << "Hello World"; return 0; }`;

const failures = [];
function check(name, cond, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"}: ${name}${cond ? "" : ` — ${extra}`}`);
  if (!cond) failures.push(name);
}

const consoleErrors = [];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const external = [];
let interceptedChat = 0;

page.on("request", (r) => {
  const u = new URL(r.url());
  if (u.protocol.startsWith("http") && u.origin !== ORIGIN) external.push(u.origin);
});
page.on("console", (m) => { if (m.type() === "error") {
  if (m.text().includes("401 (Unauthorized)")) return;
  if (m.text().includes("409 (Conflict)")) return; // expected: file already exists on repeat trials
  consoleErrors.push(m.text());
} });
page.on("pageerror", (e) => consoleErrors.push(String(e)));
page.on("dialog", (d) => { d.dismiss().catch(() => {}); });

async function registerMock() {
  await page.route("**/code/chat", (route) => {
    if (route.request().method() === "POST") {
      interceptedChat++;
      console.log(`MOCK: intercepted /code/chat request #${interceptedChat}`);
      const cb = '#include <iostream>\nint main() { std::cout << "Hello World"; return 0; }';
      const tokenStr = 'Here is your cpp file:\n\n\`\`\`cpp\n// path: src/hello.cpp\n' + cb + '\n\`\`\`';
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
async function shot(name) { await page.screenshot({ path: `${SHOTS}/${name}.png` }); }

async function runTrial(trialNum) {
  console.log(`\n--- Trial ${trialNum} ---`);

  await page.waitForSelector(".ide-root", { timeout: 15000 });

  // Create a workspace only if none is selected yet
  const wsOpts = await page.$$eval("select[aria-label=Workspace] option", (ops) =>
    ops.filter((o) => o.value && o.value !== "").map((o) => o.textContent));
  if (wsOpts.length === 0) {
    const wsName = `fixedreply-${Date.now().toString(36)}`;
    await page.click(".ide-wspicker .ide-collapse-btn");
    await page.waitForSelector(".ide-modal", { timeout: 5000 });
    await page.fill("#ide-new-ws-name", wsName);
    await page.click(".ide-modal-actions button[type=submit]");
    await page.waitForFunction(
      () => document.querySelector("select[aria-label=Workspace]")?.value !== "",
      { timeout: 10000 });
    await page.waitForFunction(() => !document.querySelector(".ide-modal-backdrop"), { timeout: 5000 });
  }
  const wsId = await page.$eval("select[aria-label=Workspace]", (el) => el.value);
  check(`t${trialNum}: workspace created and selected`, !!wsId, String(wsId));

  await page.waitForFunction(() => !document.querySelector("textarea[aria-label='Code chat input']")?.disabled, { timeout: 10000 });

  await page.fill("textarea[aria-label='Code chat input']", "make a hello world cpp file");
  await page.click(".code-chat-send");
  await page.waitForSelector(".code-chat-message", { timeout: 15000 });

  // wait for a fresh proposal card with code content (not a leftover from a previous trial)
  await page.waitForFunction(() => {
    const cards = document.querySelectorAll(".code-chat-proposal");
    return Array.from(cards).some((c) => c.textContent.includes("<iostream>"));
  }, { timeout: 60000 });
  check(`t${trialNum}: proposal card appeared`, true);

  const cards = await page.$$eval(".code-chat-proposal", (els) => els.map((el) => el.textContent));
  check(`t${trialNum}: card renders <iostream>`, cards.some((c) => c.includes("<iostream>")), cards.join(" | ").slice(0, 200));

  const proposedPath = await page.$$eval(".code-chat-proposal-path", (els) => {
    const paths = els.map((e) => e.value);
    return paths.find((p) => p.endsWith("hello.cpp")) || "";
  });
  check(`t${trialNum}: proposed path ends with hello.cpp`, proposedPath.endsWith("hello.cpp"), proposedPath);

  const btns = await page.$$(".code-chat-proposal .code-chat-btn-create");
  let clicked = false;
  for (const btn of btns) {
    if (await btn.isVisible()) {
      await btn.click();
      clicked = true;
      break;
    }
  }
  check(`t${trialNum}: create button clicked`, clicked);
  await page.waitForTimeout(500);
  const outcome = await page.$$eval(".code-chat-proposal", (els) => {
    const last = els[els.length - 1];
    return last ? last.textContent : "";
  });
  check(`t${trialNum}: create completed`, /Created|Already exists/.test(outcome), outcome);

  const diskPath = path.join(process.cwd(), "workspaces_data", wsId, proposedPath);
  let diskContent = "";
  try {
    diskContent = fs.readFileSync(diskPath, "utf8");
  } catch (e) {
    check(`t${trialNum}: disk file exists`, false, e.message);
  }
  if (diskContent) {
    check(`t${trialNum}: disk file contains the code block`, diskContent.includes("#include <iostream>") && diskContent.includes("Hello World"),
      `disk=${JSON.stringify(diskContent)}`);
    check(`t${trialNum}: disk code block preserves <<`, diskContent.includes("<<"));
  }
}

await registerMock();

await login();
await shot("fixed-reply-login-1440x900");

await page.click('a[href="#code"]');
await page.waitForSelector(".ide-root", { timeout: 15000 });

for (let i = 1; i <= 3; i++) {
  await runTrial(i);
  if (i < 3) {
    // clear chat state without a full reload (keeps the route mock active)
    // setCodeChatProposals({}) is called by handleNewChatClick in IdeView.tsx
    await page.click(".code-chat-new");
    await page.waitForTimeout(500);
  }
}

console.log(`\nIntercepted /code/chat requests: ${interceptedChat}`);
check("intercepted /code/chat requests > 0", interceptedChat > 0, String(interceptedChat));
console.log("external requests:", external.length ? external : "none");
console.log("console errors:", consoleErrors.length ? consoleErrors : "none");
check("zero requests to other hosts", external.length === 0);
check("zero console errors", consoleErrors.length === 0);

// cleanup throwaway workspaces
{
  const t = JSON.parse(execSync(
    `curl -s -X POST localhost:8000/auth/login -H 'Content-Type: application/json' ` +
    `-d '{"username":"admin","password":"admin123"}'`).toString()).access_token;
  const rows = JSON.parse(execSync(
    `curl -s localhost:8000/workspaces -H "Authorization: Bearer ${t}"`).toString());
  for (const w of rows.filter((w) => w.name.startsWith("fixedreply-"))) {
    execSync(`curl -s -X DELETE localhost:8000/workspaces/${w.id} -H "Authorization: Bearer ${t}"`);
  }
}

await browser.close();
if (failures.length) {
  console.error(`FIXED-REPLY TEST FAILED: ${failures.length} failing checks:`, failures);
  process.exit(1);
}
console.log("FIXED-REPLY TEST PASSED");
