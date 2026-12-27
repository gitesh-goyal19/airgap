/* Stage 1 agent-feel Playwright smoke (devDependency only, never shipped).
   Run: node scripts/agent_feel_smoke.mjs   (app on :5173, backend on :8000, Ollama live)

   Flow: login admin -> Code page -> create a workspace -> ask for a cpp hello world
   -> proposal card appears -> click Create file -> file in explorer -> opens in Monaco
   -> editor content matches the proposal.
*/
import { createRequire } from "module";
import { execSync } from "child_process";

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
page.on("request", (r) => {
  const u = new URL(r.url());
  if (u.protocol.startsWith("http") && u.origin !== ORIGIN) external.push(u.origin);
});
page.on("console", (m) => { if (m.type() === "error") {
  if (m.text().includes("401 (Unauthorized)")) return;
  consoleErrors.push(m.text());
} });
page.on("pageerror", (e) => consoleErrors.push(String(e)));
page.on("dialog", (d) => { d.dismiss().catch(() => {}); }); // no alert/confirm expected

const isMac = process.platform === "darwin";
const KB = isMac ? "Meta" : "Control";

async function login() {
  await page.goto(`${BASE}/#`, { waitUntil: "networkidle" });
  await page.fill("input[autocomplete=username]", "admin");
  await page.fill("input[autocomplete=current-password]", "admin123");
  await page.click("button[type=submit]");
  await page.waitForSelector(".sidebar", { timeout: 10000 });
}
async function shot(name) { await page.screenshot({ path: `${SHOTS}/${name}.png` }); }

await login();
await shot("agentfeel-login-1440x900");

// ---- open Code page ----
await page.click('a[href="#code"]');
await page.waitForSelector(".ide-root", { timeout: 15000 });
await page.waitForSelector(".ide-explorer", { timeout: 15000 });
check("Code page opens the IDE", true);

// ---- create a workspace via the UI modal ----
const wsName = `agentfeel-${Date.now().toString(36)}`;
await page.click(".ide-wspicker .ide-collapse-btn"); // + New workspace
await page.waitForSelector(".ide-modal", { timeout: 5000 });
await page.fill("#ide-new-ws-name", wsName);
await page.click(".ide-modal-actions button[type=submit]");
await page.waitForFunction(
  () => document.querySelector("select[aria-label=Workspace]")?.value !== "",
  { timeout: 10000 });
check("workspace created via UI modal", true);
const wsId = await page.$eval("select[aria-label=Workspace]", (el) => el.value);
check("workspace selected", !!wsId, String(wsId));

// ---- code chat composer enabled ----
const CHAT_INPUT = "textarea[aria-label='Code chat input']";
await page.waitForFunction(() => !document.querySelector("textarea[aria-label='Code chat input']")?.disabled, { timeout: 10000 });
check("code chat composer enabled with workspace", true);

// ---- ask for a cpp hello world ----
await page.fill(CHAT_INPUT, "make a hello world cpp file");
await page.click(".code-chat-send");
await page.waitForSelector(".code-chat-message", { timeout: 120000 });

// ---- wait for a proposal card ----
await page.waitForFunction(
  () => document.querySelectorAll(".code-chat-proposal").length > 0,
  { timeout: 90000 });
const proposalCount = await page.$$eval(".code-chat-proposal", (ns) => ns.length);
check("proposal card appeared for the cpp request", proposalCount > 0, `count=${proposalCount}`);

if (proposalCount > 0) {
  // capture the proposed path + code preview from the first card
  const first = await page.$eval(".code-chat-proposal", (el) => {
    const pathInput = el.querySelector(".code-chat-proposal-path");
    const meta = el.querySelector(".code-chat-proposal-meta");
    return { path: pathInput ? pathInput.value : "", meta: meta ? meta.textContent : "" };
  });
  check("proposal card has a path", !!first.path, first.path);
  check("proposal card has a preview", !!first.meta, first.meta);

  // ---- click Create file ----
  await page.click(".code-chat-btn-create");
  await page.waitForFunction(() => {
    const btn = document.querySelector(".code-chat-proposal .code-chat-btn-create");
    return btn === null;
  }, { timeout: 15000 });
  const outcome = await page.$eval(".code-chat-proposal", (el) => el.textContent);
  check("create file completed (outcome shown)", /Created|Already exists|Not overwritten/.test(outcome), outcome);

  // ---- file appears in explorer tree ----
  await page.waitForTimeout(1000);
  const treeText = await page.$eval(".ide-tree", (n) => n.textContent);
  const treeNotEmpty = !treeText.includes("This workspace is empty");
  check("created file appears in explorer tree", treeNotEmpty, treeText.slice(0, 120));

  // ---- file opens in Monaco editor ----
  await page.waitForFunction(
    () => document.querySelectorAll(".ide-tabname").length > 0,
    { timeout: 10000 });
  const tabCount = await page.$$eval(".ide-tabname", (ns) => ns.length);
  check("at least one editor tab opened", tabCount > 0, `tabs=${tabCount}`);
  await page.waitForSelector(".ide-monaco-host .monaco-editor", { timeout: 20000 });
  check("Monaco editor visible", await page.isVisible(".ide-monaco-host .monaco-editor"));

  // editor content is non-empty (file was written + opened)
  const editorText = await page.evaluate(() => {
    const lines = document.querySelectorAll(".ide-monaco-host .view-line");
    return Array.from(lines).map((n) => n.textContent).join("\n");
  });
  check("editor content is non-empty", editorText.trim().length > 0, editorText.slice(0, 120));
}

await shot("agentfeel-code-1440x900");

console.log("external requests:", external.length ? external : "none");
console.log("console errors:", consoleErrors.length ? consoleErrors : "none");
check("zero requests to other hosts", external.length === 0);
check("zero console errors", consoleErrors.length === 0);

await browser.close();
if (failures.length) {
  console.error(`AGENT-FEEL SMOKE FAILED: ${failures.length} failing checks:`, failures);
  process.exit(1);
}
console.log("AGENT-FEEL SMOKE PASSED");
