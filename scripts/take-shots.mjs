import { createRequire } from "module";
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  
  const pages = [
    { name: "login", url: "http://localhost:5173/#" },
    { name: "chat", url: "http://localhost:5173/#" },
    { name: "documents", url: "http://localhost:5173/#documents" },
    { name: "sandbox", url: "http://localhost:5173/#sandbox" },
    { name: "approvals", url: "http://localhost:5173/#approvals" },
    { name: "audit", url: "http://localhost:5173/#audit" },
    { name: "users", url: "http://localhost:5173/#users" },
    { name: "code", url: "http://localhost:5173/#code" },
  ];
  
  for (const p of pages) {
    try {
      await page.goto(p.url, { waitUntil: "networkidle" });
      await page.waitForTimeout(1000);
      await page.screenshot({ path: `frontend/e2e-shots/ui-before/${p.name}.png`, fullPage: true });
      console.log("Screenshot: " + p.name);
    } catch (e) {
      console.error("Failed: " + p.name, e.message);
    }
  }
  
  await browser.close();
  console.log("Done taking screenshots");
})();
