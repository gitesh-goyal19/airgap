import { useState } from "react";
import { apiJson, type Session } from "../api";

interface RunResult {
  stdout: string;
  stderr: string;
  exit_code: number;
  timed_out: boolean;
  backend?: string;
}

export default function SandboxView({ sess }: { sess: Session }) {
  const [code, setCode] = useState('print("hello from sandbox")');
  const [out, setOut] = useState<RunResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run() {
    setBusy(true);
    setError("");
    setOut(null);
    try {
      const r = await apiJson<RunResult>("/sandbox/run", sess, {
        method: "POST",
        body: JSON.stringify({ code, timeout_s: 10 }),
      });
      setOut(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : "run failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h2>Sandbox</h2>
      <p className="muted">Python runs in an isolated Docker container (network egress blocked).
        If Docker is unavailable the sandbox refuses to run — nothing executes on the host.</p>
      <label>
        Code
        <textarea value={code} onChange={(e) => setCode(e.target.value)} rows={8} spellCheck={false} className="mono" />
      </label>
      <div className="row">
        <button onClick={run} disabled={busy || !code.trim()}>{busy ? "Running…" : "Run"}</button>
      </div>
      {error && <p className="error">{error}</p>}
      {out && (
        <pre className="stream">
          {`exit=${out.exit_code} timed_out=${out.timed_out} backend=${out.backend ?? "?"}\n--- stdout ---\n${out.stdout}\n--- stderr ---\n${out.stderr}`}
        </pre>
      )}
    </div>
  );
}
