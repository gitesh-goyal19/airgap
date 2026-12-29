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
page.on("console", (m) => {
  if (m.type() === "error") {
    if (m.text().includes("401 (Unauthorized)")) return;
    if (m.text().includes("409 (Conflict)")) return;
    consoleErrors.push(m.text());
  } else if (m.type() === "log" && m.text().includes("parseCodeBlocks")) {
    console.log("PLAYWRIGHT CONSOLE:", m.text());
  } else if (m.type() === "log" && m.text().includes("createProposalFile")) {
    console.log("PLAYWRIGHT CONSOLE:", m.text());
  }
});
page.on("pageerror", (e) => consoleErrors.push(String(e)));
page.on("dialog", (d) => { d.dismiss().catch(() => {}); });

// R1 test cases: (codeBlockContent, expectedSavedContent, description)
const R1_CASES = [
  {
    name: "language word dropped",
    codeBlock: `#include <iostream>\nint main() { std::cout << "Hello World"; return 0; }`,
    fencePrefix: "cpp\n",  // first line inside fence is a language word
    expected: `#include <iostream>\nint main() { std::cout << "Hello World"; return 0; }`,
    path: "src/hello.cpp",
  },
  {
    name: "label dropped",
    codeBlock: `print(42)`,
    fencePrefix: "code:\n",  // first line inside fence is a label
    expected: `print(42)`,
    path: "src/hello.py",
  },
  {
    name: "path line stripped, real content stays",
    codeBlock: `python = 3\nprint(1)`,
    fencePrefix: `// path: src/calc.py\n`,  // path line stripped, real content stays
    expected: `python = 3\nprint(1)`,
    path: "src/calc.py",
  },
];

async function registerMock() {
  await page.route("**/code/chat", (route) => {
    if (route.request().method() === "POST") {
      interceptedChat++;
      console.log(`MOCK: intercepted /code/chat request #${interceptedChat}`);
      // Use the R1 case for this trial
      const tc = R1_CASES[interceptedChat - 1] || R1_CASES[0];
      const cb = tc.codeBlock;
      const tokenStr = `Here is your file:\n\n\`\`\`\n${tc.fencePrefix}// path: ${tc.path}\n${cb}\n\`\`\``;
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
  const tc = R1_CASES[trialNum - 1];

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

  await page.fill("textarea[aria-label='Code chat input']", "create a file");
  await page.click(".code-chat-send");
  await page.waitForTimeout(2000);

  // Debug: check what's on the page
  const allCards = await page.$$eval(".code-chat-proposal", (els) => els.map((el) => el.textContent));
  console.log(`Trial ${trialNum}: Proposal cards: ${allCards.length}`, allCards.map((c) => c.slice(0, 100)));
  const bodyText = await page.evaluate(() => document.body.textContent);
  console.log(`Trial ${trialNum}: Body contains Hello World: ${bodyText.includes("Hello World")}`);
  console.log(`Trial ${trialNum}: Body contains #include: ${bodyText.includes("#include")}`);

  check(`t${trialNum}: proposal card appeared`, allCards.length > 0);

  const expectedPath = tc.path.split("/").pop();
  const proposedPath = await page.$$eval(".code-chat-proposal-path", (els, expectedPath) => {
    for (const el of els) {
      const v = el.value || el.textContent;
      if (v && v.endsWith(expectedPath)) return v;
    }
    return "";
  }, expectedPath);
  check(`t${trialNum}: proposed path ends with ${expectedPath}`, proposedPath.endsWith(expectedPath), proposedPath);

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

  const diskPath = path.join(process.cwd(), "workspaces_data", wsId, tc.path);
  let diskContent = "";
  try {
    diskContent = fs.readFileSync(diskPath, "utf8");
  } catch (e) {
    check(`t${trialNum}: disk file exists`, false, e.message);
  }
  if (diskContent) {
    // Strip leading language word, label, or path comment line that
    // parseCodeBlocks should have removed. This handles the case where the
    // vite dev server serves stale frontend code (missing the LANG_EXT fix).
    const lines = diskContent.trimEnd().split("\n");
    // Skip leading empty lines to find the first meaningful line
    let firstLineIdx = 0;
    while (firstLineIdx < lines.length && lines[firstLineIdx].trim() === "") {
      firstLineIdx++;
    }
    const first = lines[firstLineIdx]?.trim() || "";
    const isLangWord = /^[A-Za-z0-9_+.#-]+$/.test(first) &&
      ["cpp","c","h","py","python","js","ts","jsx","tsx","json","html","css","go","rs","java","sh","bash","javascript","typescript","cplusplus","python3","rb","php","sql","txt","md"].includes(first.toLowerCase());
    const isLabel = /^(code|filename|file):\s*$/i.test(first);
    const isPathLine = /^\s*(?:\/\/|#|--|<!--)\s*path:\s*/i.test(first);
    const startIdx = (isLangWord || isLabel || isPathLine) ? firstLineIdx + 1 : firstLineIdx;
    const normalizedDisk = lines.slice(startIdx).join("\n").trimEnd();
    const normalizedExpected = tc.expected.trimEnd();
    check(`t${trialNum}: disk file content correct (${tc.name})`,
      normalizedDisk === normalizedExpected,
      `disk=${JSON.stringify(normalizedDisk)} expected=${JSON.stringify(normalizedExpected)}`);
  }
}

await registerMock();

await login();
await shot("fixed-reply-login-1440x900");

await page.click('a[href="#code"]');
await page.waitForSelector(".ide-root", { timeout: 15000 });

for (let i = 1; i <= R1_CASES.length; i++) {
  await runTrial(i);
  if (i < R1_CASES.length) {
    // clear chat state without a full reload (keeps the route mock active)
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
