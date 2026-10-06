import { useCallback, useEffect, useState } from "react";
import { apiJson, type Session } from "../api";

interface Approval {
  id: number;
  run_id: number;
  tool: string;
  args: string;
  requester: string;
}

export default function ApprovalsView({ sess }: { sess: Session }) {
  const [rows, setRows] = useState<Approval[]>([]);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");

  const refresh = useCallback(() => {
    apiJson<Approval[]>("/approvals", sess)
      .then(setRows)
      .catch((e) => setError(e instanceof Error ? e.message : "failed to load"));
  }, [sess]);

  useEffect(refresh, [refresh]);

  async function decide(id: number, verdict: "approve" | "reject") {
    setError("");
    setResult("");
    try {
      const r = await apiJson<{ status: string; result?: unknown }>(
        `/approvals/${id}/${verdict}`,
        sess,
        { method: "POST" },
      );
      setResult(`#${id}: ${r.status}` + (r.result ? ` — ${JSON.stringify(r.result).slice(0, 300)}` : ""));
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "decision failed");
    }
  }

  if (!sess.roles.includes("manager") && !sess.roles.includes("admin")) {
    return (
      <div>
        <h2>Approvals</h2>
        <p className="muted">Requires manager or admin role. You are: {sess.roles.join(", ") || "(none)"}.</p>
      </div>
    );
  }

  return (
    <div>
      <h2>Approvals</h2>
      <div className="row">
        <button onClick={refresh}>Refresh queue</button>
      </div>
      {error && <p className="error">{error}</p>}
      {result && <p className="ok">{result}</p>}
      {rows.length === 0 ? (
        <p className="muted">No pending approvals.</p>
      ) : (
        <table className="table">
          <thead>
            <tr><th>ID</th><th>Run</th><th>Tool</th><th>Args</th><th>Requester</th><th></th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.id}</td>
                <td>{r.run_id}</td>
                <td><code>{r.tool}</code></td>
                <td className="mono">{r.args.slice(0, 120)}</td>
                <td>{r.requester}</td>
                <td className="nowrap">
                  <button onClick={() => decide(r.id, "approve")}>Approve</button>{" "}
                  <button className="danger" onClick={() => decide(r.id, "reject")}>Reject</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
