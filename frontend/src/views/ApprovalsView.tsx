import { useCallback, useEffect, useState } from "react";
import { apiJson, type Session } from "../api";

interface Approval {
  id: number;
  run_id: number;
  tool: string;
  args: string;
  requester: string;
  status?: string;
  decider?: string | null;
  decided_at?: string | null;
  created_at?: string | null;
}

type Filter = "pending" | "decided";

export default function ApprovalsView({
  sess, onQueueChange,
}: {
  sess: Session; onQueueChange?: (n: number) => void;
}) {
  const [filter, setFilter] = useState<Filter>("pending");
  const [rows, setRows] = useState<Approval[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    setError("");
    apiJson<Approval[]>(`/approvals?status=${filter}`, sess)
      .then((r) => {
        setRows(r);
        setSelected(new Set());
        if (filter === "pending") onQueueChange?.(r.length);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "failed to load"));
  }, [sess, filter, onQueueChange]);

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

  async function removeOne(id: number) {
    if (!confirm(`Delete approval #${id} from history? This cannot be undone.`)) return;
    setError("");
    setResult("");
    try {
      await apiJson(`/approvals/${id}`, sess, { method: "DELETE" });
      setResult(`Deleted #${id} from history.`);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "delete failed");
    }
  }

  async function removeSelected() {
    if (selected.size === 0) return;
    if (!confirm(`Delete ${selected.size} selected approval(s) from history?`)) return;
    setError("");
    setResult("");
    setBusy(true);
    let ok = 0;
    let lastErr = "";
    for (const id of selected) {
      try {
        await apiJson(`/approvals/${id}`, sess, { method: "DELETE" });
        ok++;
      } catch (e) {
        lastErr = e instanceof Error ? e.message : "delete failed";
      }
    }
    setBusy(false);
    setResult(`Deleted ${ok}/${selected.size} from history.`);
    if (lastErr && ok < selected.size) setError(lastErr);
    refresh();
  }

  async function clearHistory() {
    if (!confirm("Clear ALL decided approvals from history? Pending requests are kept.")) return;
    setError("");
    setResult("");
    setBusy(true);
    try {
      const r = await apiJson<{ cleared: number }>("/approvals/clear-history", sess, { method: "POST" });
      setResult(`Cleared ${r.cleared} decided approval(s). Pending queue untouched.`);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "clear failed");
    } finally {
      setBusy(false);
    }
  }

  function toggle(id: number) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  if (!sess.roles.includes("admin")) {
    return (
      <div>
        <h2>Approvals</h2>
        <p className="muted">Requires admin role. You are: {sess.roles.join(", ") || "(none)"}.</p>
      </div>
    );
  }

  const allChecked = rows.length > 0 && selected.size === rows.length;

  return (
    <div>
      <div className="tabs">
        <button className={filter === "pending" ? "active" : ""} onClick={() => setFilter("pending")}>
          Pending queue
        </button>
        <button className={filter === "decided" ? "active" : ""} onClick={() => setFilter("decided")}>
          History
        </button>
        <span className="spacer" />
        <button className="ghost" onClick={refresh}>↻ Refresh</button>
      </div>

      {error && <p className="error">{error}</p>}
      {result && <p className="ok">{result}</p>}

      {rows.length === 0 ? (
        <p className="muted">{filter === "pending" ? "No pending approvals. 🎉" : "No decided approvals in history."}</p>
      ) : filter === "pending" ? (
        <table className="table">
          <thead>
            <tr><th>ID</th><th>Run</th><th>Tool</th><th>Args</th><th>Requester</th><th></th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>#{r.id}</td>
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
      ) : (
        <>
          <div className="row toolbar">
            <button className="danger" onClick={removeSelected} disabled={busy || selected.size === 0}>
              Delete selected ({selected.size})
            </button>
            <button className="danger" onClick={clearHistory} disabled={busy}>
              Clear all decided
            </button>
            <span className="muted small">Pending requests are never deleted — approve or reject them first.</span>
          </div>
          <table className="table">
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    checked={allChecked}
                    onChange={() => setSelected(allChecked ? new Set() : new Set(rows.map((r) => r.id)))}
                    aria-label="Select all"
                  />
                </th>
                <th>ID</th><th>Status</th><th>Tool</th><th>Requester</th><th>Decider</th><th>Decided</th><th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={selected.has(r.id) ? "picked" : ""}>
                  <td>
                    <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Select #${r.id}`} />
                  </td>
                  <td>#{r.id}</td>
                  <td>
                    <span className={`pill ${r.status}`}>{r.status}</span>
                  </td>
                  <td><code>{r.tool}</code></td>
                  <td>{r.requester}</td>
                  <td>{r.decider ?? "—"}</td>
                  <td className="nowrap muted">{(r.decided_at ?? "").slice(0, 19).replace("T", " ") || "—"}</td>
                  <td>
                    <button className="danger" onClick={() => removeOne(r.id)}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
