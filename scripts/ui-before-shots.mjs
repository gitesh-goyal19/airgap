import { createRequire } from "module";
import { execSync } from "child_process";

const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const BASE = "http://localhost:5173";
const ORIGIN = new URL(BASE).origin;
const SHOTS = "frontend/e2e-shots/ui-before";
execSync(`mkdir -p ${SHOTS}`);

const RESOLUTIONS = [
  { name: "1440x900", width: 1440, height: 900 },
  { name: "900x700", width: 900, height: 700 },
];

const PAGES = [
  { name: "login", path: "/" },
  { name: "chat", path: "/#chat" },
  { name: "documents", path: "/#documents" },
  { name: "sandbox", path: "/#sandbox" },
  { name: "approvals", path: "/#approvals" },
  { name: "audit", path: "/#audit" },
  { name: "users", path: "/#users" },
  { name: "code", path: "/#code" },
];

const browser = await chromium.launch();
const failures = [];

for (const res of RESOLUTIONS) {
  const page = await browser.newPage({ viewport: { width: res.width, height: res.height } });
  const consoleErrors = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });

  // Login as admin
  await page.goto(BASE);
  await page.fill('input[autoComplete="username"]', "admin");
  await page.fill('input[autoComplete="current-password"]', "admin123");
  await page.click('button[type="submit"]');
  await page.waitForURL(`**/#chat`, { timeout: 10000 });

  for (const pg of PAGES) {
    try {
      await page.goto(`${BASE}${pg.path}`, { waitUntil: "networkidle" });
      await page.waitForTimeout(1000);
      const file = `${SHOTS}/${pg.name}-${res.name}.png`;
      await page.screenshot({ path: file, fullPage: true });
      console.log(`OK: ${pg.name} @ ${res.name} -> ${file} (console errors: ${consoleErrors.length})`);
    } catch (e) {
      console.log(`FAIL: ${pg.name} @ ${res.name} — ${e.message}`);
      failures.push(`${pg.name}@${res.name}`);
    }
  }
  await page.close();
}

await browser.close();
if (failures.length) { console.log(`\nFAILURES: ${failures.join(", ")}`); process.exit(1); }
console.log("\nAll screenshots captured.");
