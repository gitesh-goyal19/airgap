import { useState } from "react";
import { rolesFromToken, saveSession, type Session } from "./api";

export default function Login({ onLogin }: { onLogin: (s: Session) => void }) {
  const [username, setUsername] = useState("employee");
  const [password, setPassword] = useState("employee123");
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const r = await fetch("/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      if (!r.ok) throw new Error("bad credentials");
      const j = (await r.json()) as { access_token: string };
      const sess: Session = {
        token: j.access_token,
        username,
        roles: rolesFromToken(j.access_token),
      };
      saveSession(sess);
      onLogin(sess);
    } catch (err) {
      setError(err instanceof Error ? err.message : "login failed");
    }
  }

  return (
    <div className="center">
      <form className="card" onSubmit={submit}>
        <h1>airGap workbench</h1>
        <p className="muted">Self-hosted agent platform. Sign in with a seeded account.</p>
        <label>
          Username
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
        </label>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </label>
        {error && <p className="error">{error}</p>}
        <button type="submit">Sign in</button>
        <p className="muted small">Seeded: admin/admin123 · manager/manager123 · employee/employee123</p>
      </form>
    </div>
  );
}
