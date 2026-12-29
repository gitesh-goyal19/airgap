import { useCallback, useEffect, useState } from "react";
import { api, apiJson, type Session } from "../api";

interface Row {
  id: number;
  time: string;
  user_id: string;
  action: string;
  details: string;
  prev_hash: string;
  row_hash: string;
}

interface VerifyResult {
  ok: boolean;
  problems: number;
}

export default function AuditView({ sess }: { sess: Session }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [action, setAction] = useState("");
  const [userId, setUserId] = useState("");
  const [error, setError] = useState("");
  const [verify, setVerify] = useState<VerifyResult | null>(null);

  const refresh = useCallback(() => {
    const q = new URLSearchParams({ limit: "200" });
    if (action.trim()) q.set("action", action.trim());
    if (userId.trim()) q.set("user_id", userId.trim());
    apiJson<Row[]>(`/audit?${q}`, sess)
      .then(setRows)
      .catch((e) => setError(e instanceof Error ? e.message : "failed to load"));
  }, [sess, action, userId]);

  useEffect(refresh, [refresh]);

  async function verifyChain() {
    try {
      const res = await apiJson<VerifyResult>("/audit/verify", sess);
      setVerify(res);
    } catch (e) {
      setVerify(null);
    }
  }

  async function exportCsv() {
    const res = await api("/audit/export", sess);
    const text = await res.text();
    const blob = new Blob([text], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "airgap-audit.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  if (!sess.roles.includes("admin")) {
    return (
      <div>
        <h2>Audit log</h2>
        <p className="muted">Requires admin role. You are: {sess.roles.join(", ") || "(none)"}.</p>
      </div>
    );
  }

  return (
    <div>
      <h2>Audit log</h2>
      <div className="grid2">
        <label>
          Filter action
          <input value={action} onChange={(e) => setAction(e.target.value)} placeholder="e.g. login_success" />
        </label>
        <label>
          Filter user
          <input value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="e.g. employee" />
        </label>
      </div>
      <div className="row">
        <button onClick={refresh}>Refresh</button>
        <button onClick={exportCsv}>Export CSV</button>
        <button onClick={verifyChain}>Verify chain</button>
        {verify && (
          <span className={verify.ok ? "badge ok" : "badge bad"}>
            Chain verified: {verify.ok ? "ok" : `${verify.problems} problem(s)`}
          </span>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      <table className="table">
        <thead>
          <tr><th>ID</th><th>Time</th><th>User</th><th>Action</th><th>Details</th><th>Hash</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{r.id}</td>
              <td className="nowrap">{r.time.slice(0, 19)}</td>
              <td>{r.user_id}</td>
              <td><code>{r.action}</code></td>
              <td className="mono">{(r.details ?? "").slice(0, 120)}</td>
              <td className="mono muted" title={r.row_hash}>{(r.row_hash ?? "").slice(0, 10)}…</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
