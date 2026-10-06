import { useEffect, useState } from "react";
import { api, apiJson, sseEvents, type Session } from "../api";

interface Agent {
  id: string;
  tools: string[];
}

export default function AgentsView({ sess }: { sess: Session }) {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [agentId, setAgentId] = useState("");
  const [tool, setTool] = useState("");
  const [args, setArgs] = useState("{}");
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    apiJson<Agent[]>("/agents", sess)
      .then((a) => {
        setAgents(a);
        if (a.length > 0) {
          setAgentId(a[0].id);
          setTool(a[0].tools[0] ?? "");
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : "failed to load agents"));
  }, [sess]);

  const tools = agents.find((a) => a.id === agentId)?.tools ?? [];

  async function run() {
    setBusy(true);
    setError("");
    setLog([]);
    try {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(args) as Record<string, unknown>;
      } catch {
        throw new Error("args must be valid JSON");
      }
      const res = await api(`/agents/${agentId}/run`, sess, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tool, args: parsed }),
      });
      if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
      const lines: string[] = [];
      for await (const payload of sseEvents(res)) {
        if (payload === "[DONE]") continue;
        lines.push(payload);
        setLog([...lines]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "run failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h2>Agents</h2>
      {error && <p className="error">{error}</p>}
      <div className="grid2">
        <label>
          Agent
          <select value={agentId} onChange={(e) => {
            setAgentId(e.target.value);
            const t = agents.find((a) => a.id === e.target.value)?.tools ?? [];
            setTool(t[0] ?? "");
          }}>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.id} ({a.tools.join(", ")})
              </option>
            ))}
          </select>
        </label>
        <label>
          Tool
          <select value={tool} onChange={(e) => setTool(e.target.value)}>
            {tools.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Args (JSON)
        <textarea value={args} onChange={(e) => setArgs(e.target.value)} rows={4} spellCheck={false} />
      </label>
      <div className="row">
        <button onClick={run} disabled={busy || !agentId || !tool}>
          {busy ? "Running…" : "Run agent"}
        </button>
      </div>
      {log.length > 0 && (
        <pre className="stream">{log.map((l) => `▪ ${l}`).join("\n")}</pre>
      )}
      <p className="muted small">
        High-risk tools (write_file, delete_file) pause as awaiting_approval instead of executing — decide them in Approvals.
      </p>
    </div>
  );
}
