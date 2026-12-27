import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { apiJson, logout as apiLogout, restoreSession, type Session } from "./api";
import Login from "./Login";
import ChatView from "./views/ChatView";
import DocsView from "./views/DocsView";
import SandboxView from "./views/SandboxView";
import ApprovalsView from "./views/ApprovalsView";
import AuditView from "./views/AuditView";
import UsersView from "./views/UsersView";
import { PlusIcon } from "./icons";
import "./styles.css";

// Code workspace loads as a separate chunk (with its ide.css) only on #code.
const IdeView = lazy(() => import("./ide/IdeView"));

type Tab = "chat" | "approvals" | "docs" | "sandbox" | "audit" | "users";

const WORKSPACE: { id: Tab; label: string; icon: string }[] = [
  { id: "chat", label: "Chat", icon: "💬" },
  { id: "docs", label: "Documents", icon: "📄" },
  { id: "sandbox", label: "Sandbox", icon: "🧪" },
];

const ADMIN: { id: Tab; label: string; icon: string }[] = [
  { id: "approvals", label: "Approvals", icon: "✅" },
  { id: "audit", label: "Audit", icon: "📜" },
  { id: "users", label: "Users", icon: "👥" },
];

const TITLES: Record<Tab, string> = {
  chat: "Chat",
  approvals: "Approvals",
  docs: "Documents",
  sandbox: "Sandbox",
  audit: "Audit log",
  users: "Users",
};

export default function App() {
  const [sess, setSess] = useState<Session | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [tab, setTab] = useState<Tab>("chat");
  const [chatKey, setChatKey] = useState(0);
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  // hash routing: "" = Chat exactly as before, "#code" = full-window IDE page
  const route = useHashRoute();
  // leaving the IDE ("#code" → anything else) always lands on the Chat tab
  const prevRoute = useRef(route);
  useEffect(() => {
    if (prevRoute.current === "code" && route !== "code") setTab("chat");
    prevRoute.current = route;
  }, [route]);
  const [codeEnabled, setCodeEnabled] = useState(false);

  // Restore session via refresh cookie on first load (token lives in memory only).
  useEffect(() => {
    let stop = false;
    let settled = false;
    const timer = setTimeout(() => { if (!stop && !settled) { setRestoring(false); } }, 10000);
    restoreSession().then((s) => {
      settled = true;
      if (!stop) { setSess(s); setRestoring(false); }
    }).catch(() => {
      settled = true;
      if (!stop) { setSess(null); setRestoring(false); }
    });
    return () => { stop = true; clearTimeout(timer); };
  }, []);

  useEffect(() => {
    if (!sess) return;
    let stop = false;
    apiJson<{ code_workspace: boolean }>("/features/me", sess)
      .then((f) => { if (!stop) setCodeEnabled(f.code_workspace); })
      .catch(() => { if (!stop) setCodeEnabled(false); });
    return () => { stop = true; };
  }, [sess]);

  if (restoring) return null;
  if (!sess) return <Login onLogin={setSess} />;

  const isAdmin = sess.roles.includes("admin");
  // Admins always have the Code workspace; employees only when the server says so.
  const codeAllowed = isAdmin || codeEnabled;

  if (route === "code" && codeAllowed) {
    return (
      <Suspense fallback={<div style={{ padding: 20, color: "var(--muted)" }}>Loading…</div>}>
        <IdeView sess={sess} />
      </Suspense>
    );
  }

  async function logout() {
    try { await apiLogout(); } catch { /* ignore */ }
    try { localStorage.removeItem("airgap.chatId"); } catch { /* ignore */ }
    setSess(null);
  }

  /** Start a fresh chat: remount ChatView with clean state. */
  function newChat() {
    try { localStorage.removeItem("airgap.chatId"); } catch { /* ignore */ }
    setChatKey((k) => k + 1);
    setTab("chat");
  }

  const view =
    tab === "docs" ? <DocsView sess={sess} /> :
    tab === "sandbox" ? <SandboxView sess={sess} /> :
    tab === "approvals" && isAdmin ? <ApprovalsView sess={sess} /> :
    tab === "audit" && isAdmin ? <AuditView sess={sess} /> :
    tab === "users" && isAdmin ? <UsersView sess={sess} /> :
    <ChatView key={chatKey} sess={sess} onNewChat={newChat} />;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><span className="brandmark">◼</span> airGap</div>
        <button className="newchat" onClick={newChat} title="Start a new chat">
          <PlusIcon size={16} /> New chat
        </button>
        <nav>
          <div className="navlabel">Workspace</div>
          {WORKSPACE.map((t) => (
            <NavItem key={t.id} active={tab === t.id} onClick={() => setTab(t.id)}
                     icon={t.icon} label={t.label} />
          ))}
          {codeAllowed && (
            <a href="#code" title="Code workspace (Cmd/Ctrl-click to open in a new tab)"
               style={{
                 display: "flex", gap: 10, alignItems: "center", background: "none",
                 border: "none", borderRadius: 10, padding: "10px 12px", fontSize: 15,
                 cursor: "pointer", color: "inherit", textAlign: "left",
                 textDecoration: "none",
               }}>
              <span className="navicon">{"</>"}</span> Code
            </a>
          )}
          {isAdmin && (
            <>
              <div className="navlabel">Admin</div>
              {ADMIN.map((t) => (
                <NavItem key={t.id} active={tab === t.id} onClick={() => setTab(t.id)}
                         icon={t.icon} label={t.label}
                         badge={t.id === "approvals" ? pendingCount : null} />
              ))}
            </>
          )}
        </nav>
        <div className="me">
          <span className="avatar sm">{sess.username.slice(0, 1).toUpperCase()}</span>
          <div className="meinfo">
            <div className="name">{sess.username}</div>
            <div className="muted small">{isAdmin ? "admin" : sess.roles.join(", ")}</div>
          </div>
          <button className="link" onClick={logout} title="Sign out">⏻</button>
        </div>
      </aside>
      <main>
        <header className="topbar">
          <h1>{TITLES[tab]}</h1>
        </header>
        <div className="page">
          {view}
        </div>
      </main>
      {isAdmin && <PendingPoll sess={sess} onCount={setPendingCount} />}
    </div>
  );
}

/** Hash routing: "" = Chat (exactly as before), "#code" = IDE page. No router library. */
function useHashRoute(): string {
  const [hash, setHash] = useState(() => window.location.hash.replace(/^#/, ""));
  useEffect(() => {
    const on = () => setHash(window.location.hash.replace(/^#/, ""));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}

function NavItem({ active, onClick, icon, label, badge }: {
  active: boolean; onClick: () => void; icon: string; label: string; badge?: number | null;
}) {
  return (
    <button className={active ? "active" : ""} onClick={onClick}>
      <span className="navicon">{icon}</span> {label}
      {badge != null && badge > 0 && <span className="badge">{badge}</span>}
    </button>
  );
}

/** Quietly refresh the approvals badge while an admin is signed in. */
function PendingPoll({ sess, onCount }: { sess: Session; onCount: (n: number) => void }) {
  useEffect(() => {
    let stop = false;
    async function poll() {
      try {
        const rows = await apiJson<unknown[]>("/approvals", sess);
        if (!stop) onCount(rows.length);
      } catch { /* badge is best-effort */ }
    }
    poll();
    const t = setInterval(poll, 15000);
    return () => { stop = true; clearInterval(t); };
  }, [sess, onCount]);
  return null;
}
