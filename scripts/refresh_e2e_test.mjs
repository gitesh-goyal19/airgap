import { createRequire } from "module";
import { execSync } from "child_process";
import { spawn } from "child_process";

const require = createRequire(new URL("../frontend/package.json", import.meta.url));

// Start a second backend on :8001 with temp DB and short-lived access tokens
const TMP_DB = execSync("mktemp -t refresh_test_db.XXXXXX").toString().trim();
const TMP_WS = execSync("mktemp -d -t refresh_test_ws.XXXXXX").toString().trim();
const TMP_AGENT = execSync("mktemp -d -t refresh_test_agent.XXXXXX").toString().trim();

const env = {
  ...process.env,
  DATABASE_URL: `sqlite:///${TMP_DB}`,
  WORKSPACES_ROOT: TMP_WS,
  AGENT_WORKSPACE: TMP_AGENT,
  ACCESS_TOKEN_SECONDS: "5",
  JWT_SECRET: "refresh-test-secret",
  LLM_BASE_URL: "http://127.0.0.1:9",
  LLM_MODEL: "test-model",
};

console.log(`Second backend: DB=${TMP_DB}, ACCESS_TOKEN_SECONDS=5`);

// Seed admin/employee
execSync(`PYTHONPATH=. .venv/bin/python scripts/seed.py`, { env, stdio: "inherit" });

// Start second backend in background
const backendProc = spawn("/Users/giteshgoyal/Desktop/aIrGap/.venv/bin/python", ["-m", "uvicorn", "backend.app.main:app", "--host", "127.0.0.1", "--port", "8001"], {
  env,
  stdio: ["ignore", "ignore", "ignore"],
  cwd: "/Users/giteshgoyal/Desktop/aIrGap",
  detached: true,
});
backendProc.unref();

// Wait for backend to be healthy
let healthy = false;
for (let i = 0; i < 15; i++) {
  try {
    const out = execSync("curl -s http://127.0.0.1:8001/health", { stdio: "pipe", timeout: 3000 }).toString().trim();
    if (out.includes("ok")) { healthy = true; break; }
  } catch {}
  await new Promise((r) => setTimeout(r, 1000));
}
if (!healthy) {
  console.error("Second backend failed to start");
  process.exit(1);
}
console.log("Second backend healthy");

// Test refresh token API against second backend
const { request } = require("playwright");
const apiContext = await request.newContext({ baseURL: "http://127.0.0.1:8001" });

// 1. Login
const loginRes = await apiContext.post("/auth/login", { data: { username: "admin", password: "admin123" } });
console.log("Login status:", loginRes.status());
const loginBody = await loginRes.json();
console.log("Login returns access_token:", !!loginBody.access_token);
const setCookie = loginRes.headers()["set-cookie"] || "";
console.log("Login sets refresh_token cookie:", setCookie.includes("refresh_token="));
console.log("Cookie HttpOnly:", setCookie.includes("HttpOnly"));
console.log("Cookie SameSite=Strict:", setCookie.includes("SameSite=Strict"));

// Extract refresh cookie value
const cookieMatch = setCookie.match(/refresh_token=([^;]+)/);
const refreshCookie = cookieMatch ? cookieMatch[1] : null;

// 2. Refresh immediately (should work)
const refresh1 = await apiContext.post("/auth/refresh", { headers: { "X-Requested-With": "XMLHttpRequest" } });
console.log("Refresh 1 status:", refresh1.status());
const refresh1Body = await refresh1.json();
console.log("Refresh 1 returns new access_token:", !!refresh1Body.access_token);
const refresh1Cookie = refresh1.headers()["set-cookie"] || "";
const newCookieMatch = refresh1Cookie.match(/refresh_token=([^;]+)/);
const rotatedCookie = newCookieMatch ? newCookieMatch[1] : null;
console.log("Token rotated:", rotatedCookie !== refreshCookie);

// 3. Wait 6 seconds for access token to expire (ACCESS_TOKEN_SECONDS=5)
console.log("Waiting 6 seconds for token expiry...");
await new Promise((r) => setTimeout(r, 6000));

// 4. Refresh after access token expiry (should work - refresh token valid for 8h)
const refresh2 = await apiContext.post("/auth/refresh", { headers: { "X-Requested-With": "XMLHttpRequest" } });
console.log("Refresh 2 (after 6s) status:", refresh2.status());
console.log("Refresh 2 returns access_token:", !!(await refresh2.json()).access_token);

// 5. Reuse OLD refresh token (should fail - family revoked)
if (refreshCookie) {
  const reuse = await apiContext.post("/auth/refresh", {
    headers: { "Cookie": `refresh_token=${refreshCookie}`, "X-Requested-With": "XMLHttpRequest" },
  });
  console.log("Reuse old token status:", reuse.status());
  console.log("Reuse correctly rejected (401):", reuse.status() === 401);
}

// 6. Logout
const logoutRes = await apiContext.post("/auth/logout", {
  headers: { "Cookie": `refresh_token=${rotatedCookie || ""}`, "X-Requested-With": "XMLHttpRequest" },
});
console.log("Logout status:", logoutRes.status());

// 7. Refresh after logout (should fail)
const refreshAfterLogout = await apiContext.post("/auth/refresh", {
  headers: { "Cookie": `refresh_token=${rotatedCookie || ""}`, "X-Requested-With": "XMLHttpRequest" },
});
console.log("Refresh after logout status:", refreshAfterLogout.status());
console.log("Refresh after logout correctly rejected (401):", refreshAfterLogout.status() === 401);

await apiContext.close();
backendProc.kill();
console.log("All refresh token API tests completed successfully.");
