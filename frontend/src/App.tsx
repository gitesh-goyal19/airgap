import { useState } from "react";
import { clearSession, loadSession, type Session } from "./api";
import Login from "./Login";
import ChatView from "./views/ChatView";
import AgentsView from "./views/AgentsView";
import ApprovalsView from "./views/ApprovalsView";
import DocsView from "./views/DocsView";
import SandboxView from "./views/SandboxView";
import AuditView from "./views/AuditView";
import "./styles.css";

type Tab = "chat" | "agents" | "approvals" | "docs" | "sandbox" | "audit";

const TABS: { id: Tab; label: string; roles?: string[] }[] = [
  { id: "chat", label: "Chat" },
  { id: "agents", label: "Agents" },
  { id: "approvals", label: "Approvals", roles: ["manager", "admin"] },
  { id: "docs", label: "Documents" },
  { id: "sandbox", label: "Sandbox" },
  { id: "audit", label: "Audit", roles: ["admin"] },
];

export default function App() {
  const [sess, setSess] = useState<Session | null>(() => loadSession());
  const [tab, setTab] = useState<Tab>("chat");

  if (!sess) return <Login onLogin={setSess} />;

  function logout() {
    clearSession();
    setSess(null);
  }

  return (
    <div className="app">
      <header className="topbar">
        <strong>airGap</strong>
        <nav>
          {TABS.map((t) => {
            const locked = t.roles && !t.roles.some((r) => sess.roles.includes(r));
            return (
              <button
                key={t.id}
                className={tab === t.id ? "active" : ""}
                disabled={locked}
                title={locked ? `Requires ${t.roles!.join("/")} role` : t.label}
                onClick={() => setTab(t.id)}
              >
                {t.label}
                {locked ? " 🔒" : ""}
              </button>
            );
          })}
        </nav>
        <span className="muted">
          {sess.username} ({sess.roles.join(", ")})
        </span>
        <button onClick={logout}>Sign out</button>
      </header>
      <main>
        {tab === "chat" && <ChatView sess={sess} />}
        {tab === "agents" && <AgentsView sess={sess} />}
        {tab === "approvals" && <ApprovalsView sess={sess} />}
        {tab === "docs" && <DocsView sess={sess} />}
        {tab === "sandbox" && <SandboxView sess={sess} />}
        {tab === "audit" && <AuditView sess={sess} />}
      </main>
    </div>
  );
}
