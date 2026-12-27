import { useCallback, useEffect, useMemo, useState } from "react";
import { apiJson, type Session } from "../api";

interface UserRow {
  username: string;
  roles: string[];
}

interface GrantRow {
  username: string;
  roles: string[];
  agents: string[];
  explicit: boolean;
}

export default function UsersView({ sess }: { sess: Session }) {
  const [rows, setRows] = useState<UserRow[]>([]);
  const [grants, setGrants] = useState<GrantRow[]>([]);
  const [allAgents, setAllAgents] = useState<string[]>([]);
  const [cwGrants, setCwGrants] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("employee");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");

  const refresh = useCallback(() => {
    apiJson<UserRow[]>("/auth/users", sess)
      .then(setRows)
      .catch((e) => setError(e instanceof Error ? e.message : "failed to load"));
    apiJson<{ agents: string[]; users: GrantRow[] }>("/agents/grants", sess)
      .then((g) => {
        setAllAgents(g.agents);
        setGrants(g.users);
      })
      .catch(() => null);
    apiJson<{ usernames: string[] }>("/features/grants", sess)
      .then((f) => setCwGrants(f.usernames))
      .catch(() => null);
  }, [sess]);

  useEffect(refresh, [refresh]);

  const filtered = useMemo(
    () => rows.filter((r) => r.username.toLowerCase().includes(q.trim().toLowerCase())),
    [rows, q],
  );

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setMsg("");
    try {
      await apiJson("/auth/users", sess, {
        method: "POST",
        body: JSON.stringify({ username: username.trim(), password, roles: [role] }),
      });
      setMsg(`Created ${username.trim()} (${role}).`);
      setUsername("");
      setPassword("");
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "create failed");
    }
  }

  async function toggleCodeWorkspace(username: string, on: boolean) {
    setError("");
    setMsg("");
    try {
      await apiJson(`/features/grants/${username}`, sess, {
        method: "PUT",
        body: JSON.stringify({ code_workspace: on }),
      });
      setCwGrants((cur) => (on ? [...new Set([...cur, username])] : cur.filter((u) => u !== username)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "grant update failed");
    }
  }

  async function remove(name: string) {
    if (!confirm(`Remove user ${name}? They will lose access immediately.`)) return;
    setError("");
    setMsg("");
    try {
      await apiJson(`/auth/users/${name}`, sess, { method: "DELETE" });
      setMsg(`Removed ${name}.`);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "remove failed");
    }
  }

  async function toggleGrant(username: string, agent: string, on: boolean) {
    setError("");
    setMsg("");
    const cur = grants.find((g) => g.username === username);
    const next = on
      ? [...(cur?.agents ?? []), agent]
      : (cur?.agents ?? []).filter((a) => a !== agent);
    try {
      await apiJson(`/agents/grants/${username}`, sess, {
        method: "PUT",
        body: JSON.stringify({ agents: [...new Set(next)] }),
      });
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "grant update failed");
    }
  }

  async function resetGrants(username: string) {
    setError("");
    setMsg("");
    try {
      await apiJson(`/agents/grants/${username}`, sess, {
        method: "PUT",
        body: JSON.stringify({ agents: [] }),
      });
      setMsg(`${username}: back to role defaults.`);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "reset failed");
    }
  }

  return (
    <div>
      <div className="row toolbar">
        <h2 className="notitle">Users · {rows.length}</h2>
        <span className="spacer" />
        <input
          className="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Filter users…"
        />
      </div>
      {error && <p className="error">{error}</p>}
      {msg && <p className="ok">{msg}</p>}
      <table className="table">
        <thead>
          <tr><th>Username</th><th>Roles</th><th>Code workspace</th><th></th></tr>
        </thead>
        <tbody>
          {filtered.map((r) => (
            <tr key={r.username}>
              <td>
                <span className="avatar sm">{r.username.slice(0, 1).toUpperCase()}</span>{" "}
                {r.username}
                {r.username === sess.username && <span className="pill admin">you</span>}
              </td>
              <td>
                {r.roles.map((roleName) => (
                  <span key={roleName} className={`pill ${roleName}`}>{roleName}</span>
                ))}
              </td>
              <td>
                {r.roles.includes("admin") ? (
                  <span className="muted small" title="Admins always have access">always</span>
                ) : (
                  <input
                    type="checkbox"
                    checked={cwGrants.includes(r.username)}
                    onChange={(e) => toggleCodeWorkspace(r.username, e.target.checked)}
                    aria-label={`Code workspace for ${r.username}`}
                  />
                )}
              </td>
              <td className="nowrap">
                {r.username !== sess.username ? (
                  <button className="danger" onClick={() => remove(r.username)}>Remove</button>
                ) : (
                  <span className="muted small">cannot remove self</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {filtered.length === 0 && <p className="muted">No users match.</p>}
      <div className="card wide">
        <h3>Agent access</h3>
        <p className="muted small">
          Pick which agents each user may run from chat. Untouched users follow role defaults
          (employee: docs + code · admin: all). Unchecked agents appear disabled in their chat.
        </p>
        <table className="table">
          <thead>
            <tr><th>User</th>{allAgents.map((a) => <th key={a}>{a}</th>)}<th></th></tr>
          </thead>
          <tbody>
            {grants.map((g) => (
              <tr key={g.username}>
                <td>
                  {g.username}
                  <span className={`pill ${g.explicit ? "admin" : "pending"}`} title={g.explicit ? "Explicit per-user list" : "Role defaults apply"}>
                    {g.explicit ? "custom" : "default"}
                  </span>
                </td>
                {allAgents.map((a) => (
                  <td key={a}>
                    <input
                      type="checkbox"
                      checked={g.agents.includes(a)}
                      onChange={(e) => toggleGrant(g.username, a, e.target.checked)}
                      aria-label={`${a} for ${g.username}`}
                    />
                  </td>
                ))}
              <td className="nowrap">
                  {g.explicit && (
                    <button className="ghost" onClick={() => resetGrants(g.username)}>
                      Reset to defaults
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form className="card wide" onSubmit={create}>
        <h3>Create user</h3>
        <p className="muted small">Admins only. New users sign in with the password you set.</p>
        <div className="grid2">
          <label>
            Username
            <input value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="off" />
          </label>
          <label>
            Password (min 4 chars)
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="new-password" />
          </label>
        </div>
        <label>
          Role
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="employee">employee — chat, agents, documents</option>
            <option value="admin">admin — everything + approvals, audit, users</option>
          </select>
        </label>
        <div className="row">
          <button type="submit" disabled={!username.trim() || password.length < 4}>Create user</button>
        </div>
      </form>
    </div>
  );
}
