import { useState } from "react";
import { clearSession, loadSession, type Session } from "./api";
import Login from "./Login";
import ChatView from "./views/ChatView";
import AgentsView from "./views/AgentsView";
import ApprovalsView from "./views/ApprovalsView";
import DocsView from "./views/DocsView";
import SandboxView from "./views/SandboxView";
import AuditView from "./views/AuditView";
import UsersView from "./views/UsersView";
import "./styles.css";

type Tab = "chat" | "agents" | "approvals" | "docs" | "sandbox" | "audit" | "users";

const TABS: { id: Tab; label: string; icon: string; roles?: string[] }[] = [
  { id: "chat", label: "Chat", icon: "💬" },
  { id: "agents", label: "Agents", icon: "🤖" },
  { id: "approvals", label: "Approvals", icon: "✅", roles: ["admin"] },
  { id: "docs", label: "Documents", icon: "📄" },
  { id: "sandbox", label: "Sandbox", icon: "🧪" },
  { id: "audit", label: "Audit", icon: "📜", roles: ["admin"] },
  { id: "users", label: "Users", icon: "👥", roles: ["admin"] },
];

export default function App() {
  const [sess, setSess] = useState<Session | null>(() => loadSession());
  const [tab, setTab] = useState<Tab>("chat");

  if (!sess) return <Login onLogin={setSess} />;

  function logout() {
    clearSession();
    setSess(null);
  }

  const isAdmin = sess.roles.includes("admin");

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">◼ airGap</div>
        <nav>
          {TABS.map((t) => {
            const locked = t.roles && !t.roles.some((r) => sess.roles.includes(r));
            if (locked) return null;
            return (
              <button
                key={t.id}
                className={tab === t.id ? "active" : ""}
                onClick={() => setTab(t.id)}
              >
                <span>{t.icon}</span> {t.label}
              </button>
            );
          })}
        </nav>
        <div className="me">
          <span className={`dot ${isAdmin ? "admin" : "emp"}`} />
          <div>
            <div className="name">{sess.username}</div>
            <div className="muted small">{sess.roles.join(", ")}</div>
          </div>
          <button className="link" onClick={logout} title="Sign out">⏻</button>
        </div>
      </aside>
      <main>
        {tab === "chat" && <ChatView sess={sess} />}
        {tab === "agents" && <AgentsView sess={sess} />}
        {tab === "approvals" && <ApprovalsView sess={sess} />}
        {tab === "docs" && <DocsView sess={sess} />}
        {tab === "sandbox" && <SandboxView sess={sess} />}
        {tab === "audit" && <AuditView sess={sess} />}
        {tab === "users" && <UsersView sess={sess} />}
      </main>
    </div>
  );
}
