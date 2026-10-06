import { useCallback, useEffect, useState } from "react";
import { apiJson, type Session } from "../api";

interface UserRow {
  username: string;
  roles: string[];
}

export default function UsersView({ sess }: { sess: Session }) {
  const [rows, setRows] = useState<UserRow[]>([]);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("employee");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");

  const refresh = useCallback(() => {
    apiJson<UserRow[]>("/auth/users", sess)
      .then(setRows)
      .catch((e) => setError(e instanceof Error ? e.message : "failed to load"));
  }, [sess]);

  useEffect(refresh, [refresh]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setMsg("");
    try {
      await apiJson("/auth/users", sess, {
        method: "POST",
        body: JSON.stringify({ username, password, roles: [role] }),
      });
      setMsg(`Created ${username} (${role}).`);
      setUsername("");
      setPassword("");
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "create failed");
    }
  }

  async function remove(name: string) {
    if (!confirm(`Remove user ${name}?`)) return;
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

  return (
    <div>
      <h2>Users</h2>
      {error && <p className="error">{error}</p>}
      {msg && <p className="ok">{msg}</p>}
      <table className="table">
        <thead>
          <tr><th>Username</th><th>Roles</th><th></th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.username}>
              <td>{r.username}{r.username === sess.username && " (you)"}</td>
              <td>{r.roles.join(", ")}</td>
              <td>
                {r.username !== sess.username && (
                  <button className="danger" onClick={() => remove(r.username)}>Remove</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form className="card wide" onSubmit={create}>
        <h3>Create user</h3>
        <div className="grid2">
          <label>
            Username
            <input value={username} onChange={(e) => setUsername(e.target.value)} required />
          </label>
          <label>
            Password (min 4 chars)
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
        </div>
        <label>
          Role
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="employee">employee</option>
            <option value="admin">admin</option>
          </select>
        </label>
        <div className="row">
          <button type="submit" disabled={!username.trim() || password.length < 4}>Create</button>
        </div>
      </form>
    </div>
  );
}
