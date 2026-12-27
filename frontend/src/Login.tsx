import { useState } from "react";
import { rolesFromToken, saveSession, setAccessToken, tokenExp, type Session } from "./api";

export default function Login({ onLogin }: { onLogin: (s: Session) => void }) {
  const [username, setUsername] = useState("employee");
  const [password, setPassword] = useState("employee123");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const r = await fetch("/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
        credentials: "include",
      });
      if (!r.ok) throw new Error("bad credentials — try a seeded account below");
      const j = (await r.json()) as { access_token: string };
      const sess: Session = {
        token: j.access_token,
        username,
        roles: rolesFromToken(j.access_token),
        exp: tokenExp(j.access_token) ?? undefined,
      };
      setAccessToken(sess.token);
      saveSession({ username: sess.username, roles: sess.roles });
      onLogin(sess);
    } catch (err) {
      setError(err instanceof Error ? err.message : "login failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="loginwrap">
      <form className="card login" onSubmit={submit}>
        <div className="brand big"><span className="brandmark">◼</span> airGap</div>
        <p className="muted">Self-hosted AI chat for your company. Sign in to start.</p>
        <label>
          Username
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
        </label>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </label>
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy || !username || !password}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
        <p className="muted small">Seeded accounts: <code>admin / admin123</code> · <code>employee / employee123</code></p>
        <p className="muted small">🔒 Local-only — credentials never leave this machine.</p>
      </form>
    </div>
  );
}
