import { createRequire } from "module";
const require = createRequire(new URL("frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  let failures = [];
  function check(name, cond, extra="") {
    console.log(`${cond ? "PASS" : "FAIL"}: ${name}${cond ? "" : " — " + extra}`);
    if (!cond) failures.push(name);
  }

  await page.goto("http://localhost:5173/#", { waitUntil: "networkidle" });
  await page.fill('input[autocomplete=username]', "admin");
  await page.fill('input[autocomplete=current-password]', "admin123");
  await page.click("button[type=submit]");
  await page.waitForSelector(".sidebar", { timeout: 10000 });

  await page.click('a[href="#code"]');
  await page.waitForSelector(".ide-root", { timeout: 15000 });

  await page.click(".ide-wspicker .ide-collapse-btn");
  await page.waitForSelector(".ide-modal", { timeout: 5000 });
  await page.fill("#ide-new-ws-name", "run-test-ws");
  await page.click(".ide-modal-actions button[type=submit]");
  await page.waitForFunction(() => document.querySelector("select[aria-label=Workspace]")?.value !== "", { timeout: 10000 });
  await page.waitForFunction(() => !document.querySelector(".ide-modal-backdrop"), { timeout: 5000 });

  await page.click(".ide-explorer-head .ide-iconbtn[title='New file']");
  await page.waitForSelector(".ide-editrow input", { timeout: 5000 });
  await page.fill(".ide-editrow input", "hello.cpp");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ide-tree >> text=hello.cpp", { timeout: 10000 });
  await page.click(".ide-tree >> text=hello.cpp");
  await page.waitForSelector(".ide-tab .ide-tabname >> text=hello.cpp", { timeout: 15000 });

  await page.click(".ide-monaco-host .monaco-editor");
  await page.keyboard.type('#include <iostream>\nint main() { std::cout << "Hello World"; return 0; }');
  await page.keyboard.press("Meta+s");
  await page.waitForFunction(() => document.querySelector(".ide-statusbar")?.textContent?.includes("Saved"), { timeout: 10000 });

  await page.click(".ide-wspicker .ide-collapse-btn");
  await page.waitForSelector(".ide-modal", { timeout: 5000 });
  await page.fill("#ide-new-ws-name", "run-test-ws-2");
  await page.click(".ide-modal-actions button[type=submit]");
  await page.waitForFunction(() => document.querySelector("select[aria-label=Workspace]")?.value !== "", { timeout: 10000 });
  await page.waitForFunction(() => !document.querySelector(".ide-modal-backdrop"), { timeout: 5000 });

  await page.click(".ide-wspicker .ide-btn");
  await page.waitForTimeout(5000);

  const outputText = await page.$eval(".ide-output-content", el => el.textContent).catch(() => "NOT FOUND");
  console.log("Output:", outputText);
  check("Output contains Hello World", outputText.includes("Hello World"), outputText);
  check("Exit code 0", outputText.includes("exit code 0") || outputText.includes("exit 0"), outputText);

  await browser.close();
  if (failures.length) {
    console.error(`FAILED: ${failures.length} checks`);
    process.exit(1);
  }
  console.log("PLAYWRIGHT RUN TEST PASSED");
})();
