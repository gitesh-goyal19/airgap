import { useState } from "react";
import { api, apiJson, type Session } from "../api";

interface Hit {
  doc: string;
  text: string;
  score: number;
}

export default function DocsView({ sess }: { sess: Session }) {
  const [file, setFile] = useState<File | null>(null);
  const [roles, setRoles] = useState("admin,manager,employee");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  const canUpload = sess.roles.includes("admin") || sess.roles.includes("manager");

  async function upload() {
    if (!file) return;
    setError("");
    setMsg("");
    const form = new FormData();
    form.append("file", file);
    form.append("allowed_roles", roles);
    try {
      const res = await api("/documents/upload", sess, { method: "POST", body: form });
      if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
      const j = (await res.json()) as { doc_id: number; chunks: number };
      setMsg(`Uploaded doc #${j.doc_id} (${j.chunks} chunks).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "upload failed");
    }
  }

  async function search() {
    setError("");
    try {
      const j = await apiJson<{ results: Hit[] }>("/documents/search", sess, {
        method: "POST",
        body: JSON.stringify({ query, top_k: 3 }),
      });
      setHits(j.results);
    } catch (e) {
      setError(e instanceof Error ? e.message : "search failed");
    }
  }

  return (
    <div>
      <h2>Documents &amp; search</h2>
      {error && <p className="error">{error}</p>}
      {msg && <p className="ok">{msg}</p>}
      {canUpload && (
        <div className="card">
          <h3>Upload</h3>
          <div className="row">
            <input type="file" accept=".txt,.md,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
          <label>
            Allowed roles (comma-separated)
            <input value={roles} onChange={(e) => setRoles(e.target.value)} />
          </label>
          <div className="row">
            <button onClick={upload} disabled={!file}>Upload</button>
          </div>
        </div>
      )}
      <div className="card">
        <h3>Search (role-filtered)</h3>
        <div className="row">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="query…"
            onKeyDown={(e) => e.key === "Enter" && search()}
          />
          <button onClick={search} disabled={!query.trim()}>Search</button>
        </div>
        {hits.length > 0 && (
          <ul className="list">
            {hits.map((h, i) => (
              <li key={i}>
                <b>{h.doc}</b> <span className="muted">({h.score})</span>
                <br />
                <span className="mono">{h.text.slice(0, 400)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
