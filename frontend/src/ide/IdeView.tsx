/* Stage 2+3: Code workspace — FULL-WINDOW IDE page (no main airGap sidebar).
   Own top bar, explorer | editor | chat grid with draggable splitters, tabs,
   save with base_hash (409 conflict UI), slim status bar. Chat is a placeholder
   until Stage 4. All styles come from ./ide.css (ide- prefix); theme tokens are
   read-only. File contents NEVER touch localStorage/sessionStorage. */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, apiJson, type Session } from "../api";
import Explorer from "./Explorer";
import CodeEditor, { type EditorApi } from "./CodeEditor";
import { languageFor } from "./languages";
import "./ide.css";

interface Ws {
  id: string;
  owner: string;
  name: string;
  owner_exists?: boolean;
}

interface OpenTab {
  path: string;
  sha256: string;        // hash of the last SAVED version we know about (base_hash)
  content: string | null; // null = error tab (413/415): never put bytes in the editor
  error: string | null;
}

const EXPLORER_MIN = 200, EXPLORER_MAX = 400, EXPLORER_DEFAULT = 260;
const CHAT_MIN = 340, CHAT_MAX = 640, CHAT_DEFAULT = 420;
const CODE_MAX_MESSAGE_CHARS = 8000;
const LAST_WS_KEY = "ide.lastWorkspace";

interface CodeChatMessage {
  role: string;
  content: string;
  partial: boolean;
}

interface CodeChatProposal {
  path: string;
  code: string;
  lineCount: number;
  preview: string;
  status: "pending" | "created" | "rejected" | "exists";
  error: string;
}

// Language hint -> file extension for default proposal paths.
const LANG_EXT: Record<string, string> = {
  cpp: "cpp", c: "c", h: "h", py: "py", python: "py", js: "js", ts: "ts", jsx: "jsx", tsx: "tsx",
  json: "json", html: "html", css: "css", go: "go", rs: "rs", java: "java", sh: "sh",
  bash: "sh", javascript: "js", typescript: "ts", cplusplus: "cpp", python3: "py",
  rb: "rb", php: "php", sql: "sql", txt: "txt", md: "md",
};

function guessLangFromExt(ext: string): string {
  for (const [lang, e2] of Object.entries(LANG_EXT)) {
    if (e2 === ext) return lang;
  }
  return "txt";
}

function loadInt(key: string, fallback: number): number {
  try {
    const raw = localStorage.getItem(key);
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) && n > 0 ? n : fallback;
  } catch {
    return fallback;
  }
}

function basename(path: string): string {
  const i = path.lastIndexOf("/");
  return i === -1 ? path : path.slice(i + 1);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export default function IdeView({ sess }: { sess: Session }) {
  const [workspaces, setWorkspaces] = useState<Ws[] | null>(null);
  const [wsId, setWsId] = useState<string>("");
  const [grantOk, setGrantOk] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [explorerW, setExplorerW] = useState(() =>
    clamp(loadInt("ide.explorerW", EXPLORER_DEFAULT), EXPLORER_MIN, EXPLORER_MAX));
  const [chatW, setChatW] = useState(() =>
    clamp(loadInt("ide.chatW", CHAT_DEFAULT), CHAT_MIN, CHAT_MAX));
  const [showExplorerNarrow, setShowExplorerNarrow] = useState(false);
  const [chatCollapsed, setChatCollapsed] = useState(false);
  const drag = useRef<{ kind: "explorer" | "chat" } | null>(null);

  // Stage 3: open tabs + editing state (memory only)
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [dirtyPaths, setDirtyPaths] = useState<Set<string>>(new Set());
  const [saveNote, setSaveNote] = useState("");
  const [conflict, setConflict] = useState<{ path: string; currentHash: string | null } | null>(null);
  const [pendingClose, setPendingClose] = useState<string | null>(null);
  const [cursor, setCursor] = useState({ line: 1, col: 1, sel: 0 });
  const editorApiRef = useRef<EditorApi | null>(null);
  const savingRef = useRef(false);
  const [codeChatMessages, setCodeChatMessages] = useState<CodeChatMessage[]>([]);
  const [codeChatInput, setCodeChatInput] = useState("");
  const [codeChatSending, setCodeChatSending] = useState(false);
  const [codeChatFirstToken, setCodeChatFirstToken] = useState(false);
  const [codeChatTruncated, setCodeChatTruncated] = useState(false);
  const [codeChatError, setCodeChatError] = useState("");
  const [codeChatLoading, setCodeChatLoading] = useState(false);
  const codeChatMessagesRef = useRef<HTMLDivElement>(null);
  const codeChatInputRef = useRef<HTMLTextAreaElement | null>(null);
  const codeChatStreamRef = useRef<AbortController | null>(null);
  const [codeChatChatId, setCodeChatChatId] = useState<number | null>(null);
  const [codeChatHistory, setCodeChatHistory] = useState<Array<{id: number, name: string}>>([]);
  const [codeChatHistoryOpen, setCodeChatHistoryOpen] = useState(false);
  const [codeChatContext, setCodeChatContext] = useState<Set<string>>(new Set());
  const [codeChatMentionOpen, setCodeChatMentionOpen] = useState(false);
  const [codeChatModels, setCodeChatModels] = useState<string[]>([]);
  const [codeChatModel, setCodeChatModel] = useState("");
const [codeChatProposals, setCodeChatProposals] = useState<Record<string, CodeChatProposal>>({});
const [treeKey, setTreeKey] = useState(0);
const [runResult, setRunResult] = useState<{stdout: string; stderr: string; exit_code: number; duration_ms: number; truncated: boolean; language: string} | null>(null);
const [outputCollapsed, setOutputCollapsed] = useState(false);
const [runSending, setRunSending] = useState(false);
const runAbortRef = useRef<AbortController | null>(null);

  // In-app dialogs replace window.prompt/confirm/alert everywhere on this page.
  const [confirmState, setConfirmState] = useState<{ message: string; resolve: (v: boolean) => void } | null>(null);
  const [newWsOpen, setNewWsOpen] = useState(false);
  const [newWsName, setNewWsName] = useState("");
  const [newWsError, setNewWsError] = useState("");
  const [creatingWs, setCreatingWs] = useState(false);
  const [firstWsName, setFirstWsName] = useState("");
  const [firstWsError, setFirstWsError] = useState("");
  const [firstWsBusy, setFirstWsBusy] = useState(false);

  const askConfirm = useCallback((message: string) =>
    new Promise<boolean>((resolve) => setConfirmState({ message, resolve })), []);

  function resolveConfirm(v: boolean) {
    confirmState?.resolve(v);
    setConfirmState(null);
  }

  useEffect(() => {
    if (!confirmState && !newWsOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (confirmState) resolveConfirm(false);
      else setNewWsOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmState, newWsOpen]);

  const ws = workspaces?.find((w) => w.id === wsId) ?? null;

  const refresh = useCallback(() => {
    apiJson<Ws[]>("/workspaces", sess)
      .then((rows) => {
        setWorkspaces(rows);
        setWsId((cur) => {
          if (rows.some((r) => r.id === cur)) return cur;
          let last = "";
          try { last = localStorage.getItem(LAST_WS_KEY) ?? ""; } catch { /* ignore */ }
          return rows.some((r) => r.id === last) ? last : rows[0]?.id ?? "";
        });
      })
      .catch((e) => setError(e instanceof Error ? e.message : "failed to load workspaces"));
  }, [sess]);

  useEffect(() => {
    apiJson<{ code_workspace: boolean }>("/features/me", sess)
      .then((f) => setGrantOk(f.code_workspace))
      .catch(() => setGrantOk(true)); // let the API responses speak for themselves
    refresh();
  }, [sess, refresh]);

  // Remember the last workspace so a reload lands where the user left off.
  useEffect(() => {
    try {
      if (wsId) localStorage.setItem(LAST_WS_KEY, wsId);
      else localStorage.removeItem(LAST_WS_KEY);
    } catch { /* ignore */ }
  }, [wsId]);

  useEffect(() => {
    apiJson<{ models: string[]; default: string }>("/chat/models", sess)
      .then((m) => {
        setCodeChatModels(m.models);
        setCodeChatModel((cur) => cur || m.default);
      })
      .catch(() => null);
  }, [sess]);

  // Workspace switch closes every tab (models are disposed by CodeEditor sync).
  useEffect(() => {
    setTabs([]);
    setActive(null);
    setDirtyPaths(new Set());
    setConflict(null);
    setPendingClose(null);
  }, [wsId]);

  // ----- splitter dragging (widths persist as ide.* localStorage UI prefs) -----
  useEffect(() => {
    function onMove(e: MouseEvent) {
      if (!drag.current) return;
      const body = document.querySelector<HTMLElement>(".ide-body");
      if (!body) return;
      const rect = body.getBoundingClientRect();
      if (drag.current.kind === "explorer") {
        const w = clamp(e.clientX - rect.left, EXPLORER_MIN, EXPLORER_MAX);
        setExplorerW(w);
        localStorage.setItem("ide.explorerW", String(w));
      } else {
        const w = clamp(rect.right - e.clientX, CHAT_MIN, CHAT_MAX);
        setChatW(w);
        localStorage.setItem("ide.chatW", String(w));
      }
    }
    function onUp() { drag.current = null; }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  function startDrag(kind: "explorer" | "chat") {
    drag.current = { kind };
  }

  function resetSplit(which: "explorer" | "chat") {
    if (which === "explorer") {
      setExplorerW(EXPLORER_DEFAULT);
      localStorage.setItem("ide.explorerW", String(EXPLORER_DEFAULT));
    } else {
      setChatW(CHAT_DEFAULT);
      localStorage.setItem("ide.chatW", String(CHAT_DEFAULT));
    }
  }

  async function createWorkspace(name: string): Promise<Ws> {
    const created = await apiJson<Ws>("/workspaces", sess, {
      method: "POST",
      body: JSON.stringify({ name: name.trim() }),
    });
    setWorkspaces((cur) => [created, ...(cur ?? [])]);
    setWsId(created.id);
    return created;
  }

  async function submitNewWorkspace(e?: React.FormEvent) {
    e?.preventDefault();
    const name = newWsName.trim();
    if (!name) { setNewWsError("Enter a workspace name."); return; }
    if (name.length > 60) { setNewWsError("Name must be 1–60 characters."); return; }
    setCreatingWs(true);
    setNewWsError("");
    try {
      await createWorkspace(name);
      setNewWsOpen(false);
      setNewWsName("");
    } catch (err) {
      setNewWsError(err instanceof Error ? err.message : "create failed");
    } finally {
      setCreatingWs(false);
    }
  }

  async function submitFirstWorkspace(e?: React.FormEvent) {
    e?.preventDefault();
    const name = firstWsName.trim();
    if (!name) { setFirstWsError("Enter a workspace name."); return; }
    if (name.length > 60) { setFirstWsError("Name must be 1–60 characters."); return; }
    setFirstWsBusy(true);
    setFirstWsError("");
    try {
      await createWorkspace(name);
      setFirstWsName("");
    } catch (err) {
      setFirstWsError(err instanceof Error ? err.message : "create failed");
    } finally {
      setFirstWsBusy(false);
    }
  }

  async function deleteWorkspace() {
    if (!ws) return;
    const ok = await askConfirm(
      `Delete workspace "${ws.name}" and ALL its files? This cannot be undone.`);
    if (!ok) return;
    setError("");
    try {
      await apiJson(`/workspaces/${ws.id}`, sess, { method: "DELETE" });
      setSelected(null);
      setTabs([]);
      setActive(null);
      setCodeChatMessages([]);
      setCodeChatChatId(null);
      setCodeChatHistory([]);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "delete failed");
    }
  }

  // ---------- Stage 3: open / close / save ----------

  async function openFile(path: string) {
    if (!ws) return;
    if (tabs.some((t) => t.path === path)) { setActive(path); return; }
    setError("");
    try {
      const res = await api(`/workspaces/${ws.id}/file?path=${encodeURIComponent(path)}`, sess);
      if (res.status === 413) {
        setTabs((ts) => [...ts, { path, sha256: "", content: null, error: "too large" }]);
        setActive(path);
        return;
      }
      if (res.status === 415) {
        setTabs((ts) => [...ts, { path, sha256: "", content: null, error: "binary" }]);
        setActive(path);
        return;
      }
      if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
      const d = (await res.json()) as { content: string; sha256: string };
      setTabs((ts) => [...ts, { path, sha256: d.sha256, content: d.content, error: null }]);
      setActive(path);
    } catch (e) {
      setError(e instanceof Error ? e.message : "failed to open file");
    }
  }

  function onSelectEntry(path: string | null, isFolder: boolean) {
    setSelected(path);
    if (!isFolder && path) void openFile(path);
  }

  function actuallyClose(path: string) {
    setTabs((ts) => ts.filter((t) => t.path !== path));
    setDirtyPaths((s) => {
      const n = new Set(s);
      n.delete(path);
      return n;
    });
    setActive((cur) => (cur === path ? null : cur));
    setPendingClose(null);
    setConflict((c) => (c?.path === path ? null : c));
  }

  function requestClose(path: string) {
    if (editorApiRef.current?.isDirty(path)) setPendingClose(path);
    else actuallyClose(path);
  }

  const save = useCallback(async (path: string): Promise<void> => {
    if (!ws || savingRef.current) return;
    const tab = tabs.find((t) => t.path === path);
    if (!tab || tab.content == null) return;
    const content = editorApiRef.current?.getContent(path);
    if (content == null) return;
    savingRef.current = true; // block double-saves while one is in flight
    setSaveNote("Saving…");
    try {
      const res = await api(`/workspaces/${ws.id}/file`, sess, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, content, base_hash: tab.sha256 }),
      });
      if (res.status === 409) {
        const d = await res.json().catch(() => null);
        const cur = d?.detail?.current_hash ?? null;
        setConflict({ path, currentHash: cur });
        setSaveNote("Conflict — file changed on the server");
        return;
      }
      if (!res.ok) {
        setSaveNote(`Save failed (${res.status})`);
        return;
      }
      const d = (await res.json()) as { sha256: string };
      setTabs((ts) => ts.map((t) => (t.path === path ? { ...t, sha256: d.sha256 } : t)));
      editorApiRef.current?.markSaved(path);
      setSaveNote("Saved");
    } catch (e) {
      setSaveNote(`Save failed: ${e instanceof Error ? e.message : "network error"}`);
    } finally {
      savingRef.current = false;
    }
  }, [ws, tabs, sess]);

  const saveRef = useRef(save);
  saveRef.current = save;

  // ---------- Stage 3: run file in sandbox ----------
  async function runFile(path: string) {
    if (!ws || runSending || !path) return;
    const tab = tabs.find((t) => t.path === path);
    if (!tab || tab.content == null) return;

    // Check for unsaved changes
    if (dirtyPaths.has(path)) {
      const ok = await askConfirm(
        `"${path}" has unsaved changes. Save before running?`
      );
      if (!ok) return;
      await saveRef.current(path);
      const content = editorApiRef.current?.getContent(path);
      if (content == null) return;
      setTabs((ts) => ts.map((t) => t.path === path ? {...t, content} : t));
    }

    setRunSending(true);
    setRunResult(null);
    const controller = new AbortController();
    runAbortRef.current = controller;

    try {
      const res = await api(`/workspaces/${ws.id}/run`, sess, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({path}),
        signal: controller.signal,
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        setRunResult({
          stdout: "",
          stderr: `Run failed (${res.status})${txt ? ` — ${txt}` : ""}`,
          exit_code: -1,
          duration_ms: 0,
          truncated: false,
          language: "",
        });
        return;
      }
      const d = (await res.json()) as {
        stdout: string; stderr: string; exit_code: number;
        duration_ms: number; truncated: boolean; language: string;
      };
      setRunResult(d);
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError")) {
        setRunResult({
          stdout: "",
          stderr: `Run failed: ${e instanceof Error ? e.message : "unknown error"}`,
          exit_code: -1,
          duration_ms: 0,
          truncated: false,
          language: "",
        });
      }
    } finally {
      setRunSending(false);
      runAbortRef.current = null;
    }
  }

  function stopRun() {
    runAbortRef.current?.abort();
    setRunSending(false);
  }

  // --- Code chat (Stage 4) ---

  async function codeChatSend(message: string) {
    if (!ws || codeChatSending || !message.trim()) return;
    const trimmed = message.trim().substring(0, CODE_MAX_MESSAGE_CHARS);
    setCodeChatInput("");
    setCodeChatSending(true);
    setCodeChatFirstToken(false);
    setCodeChatTruncated(false);
    setCodeChatError("");
    window.setTimeout(growComposer, 0);
    setCodeChatMessages((cur) => [...cur, {role: "user", content: trimmed, partial: false}]);
    if (codeChatStreamRef.current) {
      codeChatStreamRef.current.abort();
      codeChatStreamRef.current = null;
    }
    const controller = new AbortController();
    codeChatStreamRef.current = controller;
    let assistantAdded = false;
    function pushDelta(delta: string) {
      setCodeChatFirstToken(true);
      setCodeChatMessages((cur) => {
        if (!assistantAdded) {
          assistantAdded = true;
          return [...cur, {role: "assistant", content: delta, partial: true}];
        }
        const last = cur[cur.length - 1];
        if (!last || last.role !== "assistant") {
          return [...cur, {role: "assistant", content: delta, partial: true}];
        }
        return cur.map((m, i) => (i === cur.length - 1 ? {...m, content: m.content + delta} : m));
      });
    }
    try {
      const res = await api(`/code/chat`, sess, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({content: trimmed, partial: false,
                              code_chat_id: codeChatChatId,
                              workspace_id: ws.id,
                              model: codeChatModel || undefined,
                              mentions: Array.from(codeChatContext)}),
        signal: controller.signal,
      });
      if (res.status === 413) {
        setCodeChatTruncated(true);
        setCodeChatError("Message exceeds the 8000-character chat limit.");
        setCodeChatInput(message);
        return;
      }
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        const reason = res.status === 429
          ? "Another code chat stream is active for your account — wait for it to finish or press Stop there."
          : `Code chat error: ${res.status}${txt ? " — " + txt : ""}`;
        setCodeChatError(reason);
        setCodeChatInput(message);
        return;
      }
      const reader = res.body?.getReader();
      if (!reader) { setCodeChatError("The server returned an empty stream."); return; }
      const decoder = new TextDecoder();
      let buf = "";
      let doneSeen = false;
      while (!doneSeen) {
        const {value, done} = await reader.read();
        if (done) break;
        buf += decoder.decode(value, {stream: true});
        let cut = buf.indexOf("\n\n");
        while (cut !== -1) {
          const event = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          for (const line of event.split("\n")) {
            if (!line.startsWith("data: ")) continue;
            const payload = line.slice(6).trim();
            if (payload === "[DONE]") { doneSeen = true; break; }
            try {
              const j = JSON.parse(payload) as {token?: string; meta?: string};
              if (j.meta === "truncated") setCodeChatTruncated(true);
              if (j.token) pushDelta(j.token);
            } catch {
              // Ignore malformed events; the next buffered event is still parsed.
            }
          }
          if (doneSeen) break;
          cut = buf.indexOf("\n\n");
        }
      }
      setCodeChatMessages((cur) => cur.map((m, i) =>
        i === cur.length - 1 && m.role === "assistant" ? {...m, partial: false} : m));
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError")) {
        setCodeChatError(e instanceof Error ? `Code chat failed: ${e.message}` : "Code chat failed.");
        setCodeChatInput(message);
      }
    } finally {
      codeChatStreamRef.current = null;
      setCodeChatSending(false);
    }
  }

  function codeChatSendClick() {
    void codeChatSend(codeChatInput);
  }

  function growComposer() {
    const el = codeChatInputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }

  // Load (or create) the single chat bound to the current workspace
  const loadChatForWorkspace = useCallback(async (wid: string) => {
    const chats = await apiJson<Array<{id: number, name: string, workspace_id: string | null}>>(
      `/code/chats?workspace_id=${encodeURIComponent(wid)}`, sess);
    setCodeChatHistory(chats.map((c) => ({id: c.id, name: c.name})));
    if (chats.length > 0) {
      const full = await apiJson<{id: number, messages: CodeChatMessage[]}>(
        `/code/chats/${chats[0].id}`, sess);
      setCodeChatChatId(full.id);
      setCodeChatMessages((full.messages ?? []).filter((m) =>
        m.role === "user" || m.content.trim().length > 0));
      return;
    }
    const created = await apiJson<{id: number, name: string}>("/code/chats", sess, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({workspace_id: wid}),
    });
    setCodeChatChatId(created.id);
    setCodeChatMessages([]);
  }, [sess]);

  useEffect(() => {
    const current = workspaces?.find((w) => w.id === wsId) ?? null;
    if (!current) {
      setCodeChatMessages([]);
      setCodeChatChatId(null);
      setCodeChatHistory([]);
      setCodeChatError("");
      return;
    }
    setCodeChatLoading(true);
    setCodeChatError("");
    loadChatForWorkspace(current.id)
      .catch((e) => setCodeChatError(e instanceof Error ? `Could not load code chat: ${e.message}` : "Could not load code chat."))
      .finally(() => setCodeChatLoading(false));
  }, [wsId, loadChatForWorkspace, workspaces]);

  useEffect(() => {
    const el = codeChatMessagesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [codeChatMessages, codeChatSending]);

  async function handleNewChatClick() {
    if (!ws) return;
    setCodeChatError("");
    try {
      const created = await apiJson<{id: number, name: string}>("/code/chats", sess, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({workspace_id: ws.id}),
      });
      setCodeChatChatId(created.id);
      setCodeChatMessages([]);
      setCodeChatProposals({});
      setCodeChatHistory((h) => [{id: created.id, name: created.name}, ...h]);
      setCodeChatHistoryOpen(false);
      setCodeChatTruncated(false);
    } catch (e) {
      setCodeChatError(e instanceof Error ? e.message : "could not start a new chat");
    }
  }

  async function handleHistorySelect(id: number) {
    setCodeChatError("");
    try {
      const full = await apiJson<{id: number, messages: CodeChatMessage[]}>(
        `/code/chats/${id}`, sess);
      setCodeChatChatId(full.id);
      setCodeChatMessages((full.messages ?? []).filter((m) =>
        m.role === "user" || m.content.trim().length > 0));
      setCodeChatHistoryOpen(false);
    } catch (e) {
      setCodeChatError(e instanceof Error ? e.message : "could not load that chat");
    }
  }

  function toggleContext(path: string) {
    setCodeChatContext((cur) => {
      const next = new Set(cur);
      if (next.has(path)) next.delete(path); else next.add(path);
      return next;
    });
  }

  function pickMention(path: string) {
    setCodeChatContext((cur) => new Set(cur).add(path));
    setCodeChatMentionOpen(false);
    setCodeChatInput((cur) => cur.replace(/@[^\s@]*$/, `@${basename(path)} `));
    codeChatInputRef.current?.focus();
  }

  function applySuggestion(kind: "explain" | "bugs" | "docstrings") {
    const file = active;
    if (file) setCodeChatContext((cur) => new Set(cur).add(file));
    const ref = file ? `@${basename(file)} ` : "";
    setCodeChatInput(
      kind === "explain" ? `${ref}Explain what this file does.` :
      kind === "bugs" ? `${ref}Find bugs in this file.` :
      `${ref}Add docstrings to this file.`);
    codeChatInputRef.current?.focus();
  }

  function handleStopClick() {
    codeChatStreamRef.current?.abort();
    codeChatStreamRef.current = null;
    setCodeChatSending(false);
    setCodeChatMessages((cur) => cur.map((m, i) =>
      i === cur.length - 1 && m.role === "assistant" ? {...m, partial: false} : m));
    // The backend saves the partial reply when the connection drops; reload it
    // so what the user sees matches what a page reload will show.
    const wid = ws?.id;
    if (wid) {
      window.setTimeout(() => {
        loadChatForWorkspace(wid).catch(() => null);
      }, 700);
    }
  }

  // Safe render: React automatically escapes text nodes; do not use dangerouslySetInnerHTML.
  // For code blocks we manually render a <span> with the text plus Copy/Insert buttons.
  function renderCodeChatCodeBlock(codeContent: string) {
    return (
      <span className="code-chat-codeblock">
        <span className="code-chat-code">code:</span>
        <span className="code-chat-code-content">{codeContent}</span>
        <div className="code-chat-codebuttons">
          <button className="code-chat-copy" onClick={() => navigator.clipboard.writeText(codeContent)}>
            Copy
          </button>
          <button className="code-chat-insert"
                  disabled={!active}
                  title={active ? "Insert into the open editor (not saved until Cmd/Ctrl+S)" : "Open a file first"}
                  onClick={() => {
                    if (editorApiRef.current && active) {
                      editorApiRef.current.replaceContent(active, codeContent);
                    }
                  }}>
            Insert into editor
          </button>
        </div>
      </span>
    );
  }

  function renderCodeChatMessage(msg: {role: string, content: string, partial: boolean}, i: number) {
    const cls = `code-chat-message${msg.partial ? " partial" : ""}`;
    if (msg.role === "user") {
      return (
        <div key={i} className={cls}>
          <span className="code-chat-user">You:</span>
          <span className="code-chat-bubble">{msg.content}</span>
        </div>
      );
    }
    // Assistant message — split on ``` fences (inline or multi-line); even
    // segments are plain text (React escapes text nodes), odd ones are code blocks.
    const parts: React.ReactNode[] = [];
    const segments = msg.content.split("```");
    for (let si = 0; si < segments.length; si++) {
      if (si % 2 === 1) {
        parts.push(
          <span key={`c${si}`} className="code-chat-codewrap">
            {renderCodeChatCodeBlock(segments[si].replace(/\n$/, ""))}
          </span>
        );
      } else if (segments[si]) {
        parts.push(<span key={`t${si}`}>{segments[si]}</span>);
      }
    }
    return (
      <div key={i} className={cls}>
        <span className="code-chat-assistant">Assistant:</span>
        {parts}
        {msg.content && (
          <button className="code-chat-msgcopy"
                  onClick={() => navigator.clipboard.writeText(msg.content)}
                  title="Copy full reply">Copy</button>
        )}
      </div>
    );
  }

  // Parse fenced code blocks from an assistant message into file proposals.
  // A block whose first content line is "// path: rel/path.ext" (or the
  // language's comment style) declares the target path; otherwise defaults to
  // untitled.<ext> guessed from the fence language. Text between < > and <<
  // is rendered as plain text by React — never as raw HTML.
  function parseCodeBlocks(content: string): Array<{lang: string; path: string; code: string}> {
    console.log("parseCodeBlocks: LANG_EXT=", JSON.stringify(LANG_EXT), "cpp key exists=", "cpp" in LANG_EXT, "LANG_EXT.cpp=", LANG_EXT["cpp"]);
    const out: Array<{lang: string; path: string; code: string}> = [];
    const segments = content.split("```");
    for (let si = 1; si < segments.length; si += 2) {
      const lines = segments[si].split("\n");
      let lang = "txt";
      let start = 0;
      // Skip empty lines at the beginning (from leading \n after \`\`\`)
      while (start < lines.length && lines[start].trim() === "") {
        start++;
      }
      const first = (lines[start] ?? "").trim();
      if (first && first.length <= 12 && /^[A-Za-z0-9_+.#-]+$/.test(first) && LANG_EXT[first.toLowerCase()]) {
        lang = first.toLowerCase();
        start++;
      } else if (first && /^(code|filename|file):\s*$/i.test(first)) {
        // Drop label lines like "code:", "filename:", "file:" from saved content
        start++;
      }
      let path: string | null = null;
      const codeLines: string[] = [];
      const pathRe = /^\s*(?:\/\/|#|--|<!--)\s*path:\s*(\S+)\s*$/;
      for (let i = start; i < lines.length; i++) {
        const m = lines[i].match(pathRe);
        if (m && path === null) {
          path = m[1];
        } else {
          codeLines.push(lines[i]);
        }
      }
      let code = codeLines.join("\n").trimEnd();
      console.log("parseCodeBlocks: content=", JSON.stringify(content), "lang=", lang, "path=", path, "code=", JSON.stringify(code));
      if (!path) {
        path = `untitled.${LANG_EXT[lang] ?? "txt"}`;
      } else {
        lang = guessLangFromExt(path.split(".").pop() ?? "") || lang;
      }
      out.push({lang, path, code});
      console.log("parseCodeBlocks BLOCK: lang=", lang, "path=", path, "code=", JSON.stringify(code));
    }
    console.log("parseCodeBlocks FINAL OUT:", JSON.stringify(out.map(b => ({lang: b.lang, path: b.path, code: b.code.slice(0, 80)}))));
    return out;
  }

  // Register fresh proposals from completed (non-partial) assistant messages.
  useEffect(() => {
    setCodeChatProposals((cur) => {
      const next = {...cur};
      let changed = false;
      codeChatMessages.forEach((msg, mi) => {
        if (msg.role !== "assistant" || msg.partial) return;
        parseCodeBlocks(msg.content).forEach((block, bi) => {
          const key = `${mi}-${bi}`;
          if (key in cur) {
            // Update existing proposal if code changed (partial → complete)
            if (cur[key].code !== block.code) {
              next[key] = {...cur[key], code: block.code};
              changed = true;
            }
            return;
          }
          next[key] = {
            path: block.path,
            code: block.code,
            lineCount: block.code.split("\n").length,
            preview: (block.code.split("\n")[0] ?? ""),
            status: "pending",
            error: "",
          };
          changed = true;
        });
      });
      return changed ? next : cur;
    });
  }, [codeChatMessages]);

  async function createProposalFile(key: string) {
    const p = codeChatProposals[key];
    console.log("createProposalFile: key=", key, "p.code=", JSON.stringify(p ? p.code : null), "p.path=", p ? p.path : null);
    if (!p || !ws || p.status !== "pending") return;
    setCodeChatProposals((cur) => ({...cur, [key]: {...cur[key], status: "pending"}}));
    try {
      const res = await api(`/workspaces/${ws.id}/file?from_proposal=1`, sess, {
        method: "PUT",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({path: p.path, content: p.code}),
      });
      if (res.status === 409) {
        setCodeChatProposals((cur) => ({...cur, [key]: {...cur[key], status: "exists", error: "already exists"}}));
        return;
      }
      if (!res.ok) {
        await res.text().catch(() => "");
        let msg = `create failed (${res.status})`;
        if (res.status === 400) msg = "invalid path";
        else if (res.status === 413) msg = "file too large";
        else if (res.status === 415) msg = "binary or non-UTF-8 file";
        setCodeChatProposals((cur) => ({...cur, [key]: {...cur[key], status: "pending", error: msg}}));
        return;
      }
      await res.json();
      setCodeChatProposals((cur) => ({...cur, [key]: {...cur[key], status: "created"}}));
      setTreeKey((k) => k + 1);
      void refresh();
      void openFile(p.path);
    } catch (e) {
      setCodeChatProposals((cur) => ({...cur, [key]: {...cur[key], status: "pending", error: (e as Error).message}}));
    }
  }

  function rejectProposal(key: string) {
    setCodeChatProposals((cur) => ({...cur, [key]: {...cur[key], status: "rejected"}}));
  }

  // Cmd/Ctrl+S anywhere on the IDE page (editor has its own command too).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault(); // browser Save dialog must never appear
        if (active) void saveRef.current(active);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);

  // Warn before leaving while any tab is dirty.
  useEffect(() => {
    if (dirtyPaths.size === 0) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [dirtyPaths]);

  async function conflictReload() {
    if (!conflict || !ws) return;
    const { path } = conflict;
    try {
      const res = await api(`/workspaces/${ws.id}/file?path=${encodeURIComponent(path)}`, sess);
      if (!res.ok) { setSaveNote(`Reload failed (${res.status})`); return; }
      const d = (await res.json()) as { content: string; sha256: string };
      editorApiRef.current?.replaceContent(path, d.content);
      setTabs((ts) => ts.map((t) => (t.path === path ? { ...t, sha256: d.sha256 } : t)));
      setConflict(null);
      setSaveNote("Reloaded from server (your edits discarded)");
    } catch (e) {
      setSaveNote(`Reload failed: ${e instanceof Error ? e.message : "network error"}`);
    }
  }

  async function conflictOverwrite() {
    if (!conflict || !ws) return;
    const { path, currentHash } = conflict;
    const content = editorApiRef.current?.getContent(path);
    if (content == null || currentHash == null) return;
    savingRef.current = true;
    setSaveNote("Overwriting…");
    try {
      const res = await api(`/workspaces/${ws.id}/file`, sess, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, content, base_hash: currentHash }), // re-read hash, then save
      });
      if (res.status === 409) {
        const d = await res.json().catch(() => null);
        setConflict({ path, currentHash: d?.detail?.current_hash ?? null });
        setSaveNote("Changed on the server again");
        return;
      }
      if (!res.ok) { setSaveNote(`Overwrite failed (${res.status})`); return; }
      const d = (await res.json()) as { sha256: string };
      setTabs((ts) => ts.map((t) => (t.path === path ? { ...t, sha256: d.sha256 } : t)));
      editorApiRef.current?.markSaved(path);
      setConflict(null);
      setSaveNote("Saved (overwrote the server copy)");
    } catch (e) {
      setSaveNote(`Overwrite failed: ${e instanceof Error ? e.message : "network error"}`);
    } finally {
      savingRef.current = false;
    }
  }

  // ---------- Explorer rename/delete integration ----------

  /** Explorer asks BEFORE deleting when the file/folder has dirty open tabs. */
  function confirmDirtyDelete(path: string): Promise<boolean> {
    const affected = tabs
      .filter((t) => t.path === path || t.path.startsWith(path + "/"))
      .map((t) => t.path)
      .filter((p) => dirtyPaths.has(p));
    if (affected.length === 0) return Promise.resolve(true);
    return askConfirm(
      `${affected.join(", ")} ${affected.length === 1 ? "has" : "have"} unsaved changes. ` +
      "Delete it on the server anyway?");
  }

  function handleRenamed(oldPath: string, newPath: string) {
    const wasDirty = dirtyPaths.has(oldPath);
    editorApiRef.current?.renameModel(oldPath, newPath, wasDirty);
    setTabs((ts) => ts.map((t) => (t.path === oldPath ? { ...t, path: newPath } : t)));
    setDirtyPaths((s) => {
      const n = new Set(s);
      if (n.delete(oldPath)) n.add(newPath);
      return n;
    });
    if (selected === oldPath) setSelected(newPath);
    setActive((cur) => (cur === oldPath ? newPath : cur));
  }

  function handleDeleted(path: string, isFolder: boolean) {
    const affected = (isFolder
      ? tabs.filter((t) => t.path === path || t.path.startsWith(path + "/"))
      : tabs.filter((t) => t.path === path)).map((t) => t.path);
    affected.forEach((p) => actuallyClose(p));
    if (affected.includes(selected ?? "")) setSelected(null);
  }

  async function leaveToChat() {
    if (dirtyPaths.size > 0) {
      const plural = dirtyPaths.size === 1 ? "file" : "files";
      const ok = await askConfirm(
        `You have unsaved changes (${dirtyPaths.size} ${plural}). Leave the code workspace?`);
      if (!ok) return;
    }
    window.location.hash = "";
  }

  function resetLayout() {
    setExplorerW(EXPLORER_DEFAULT);
    setChatW(CHAT_DEFAULT);
    try {
      localStorage.setItem("ide.explorerW", String(EXPLORER_DEFAULT));
      localStorage.setItem("ide.chatW", String(CHAT_DEFAULT));
    } catch { /* ignore */ }
  }

  if (!grantOk) {
    return (
      <div className="ide-root">
        <div className="ide-state" style={{ margin: "auto" }}>
          <p>Ask an admin to enable Code workspace for your account.</p>
          <button className="ide-back" onClick={leaveToChat}>
            ← Back to chat
          </button>
        </div>
      </div>
    );
  }

  const activeTab = tabs.find((t) => t.path === active) ?? null;
  const anyDirty = dirtyPaths.size > 0;
  const bodyClasses = [
    "ide-body",
    showExplorerNarrow ? "show-explorer" : "",
    chatCollapsed ? "no-chat" : "",
  ].filter(Boolean).join(" ");
  const noWorkspacesYet = workspaces !== null && workspaces.length === 0;
  const offlineEcho = codeChatMessages.some((m) =>
    m.role === "assistant" && m.content.startsWith("[offline echo]"));

  return (
    <div className="ide-root">
      <header className="ide-topbar">
        <button className="ide-back" onClick={() => void leaveToChat()}>
          ← Back to chat
        </button>
        <button className="ide-explorer-toggle" title="Toggle file explorer"
                onClick={() => setShowExplorerNarrow((v) => !v)}>☰</button>
        <h1 className="ide-title">Code</h1>
        <div className="ide-wspicker">
          <select
            value={wsId}
            onChange={(e) => { setWsId(e.target.value); setSelected(null); }}
            aria-label="Workspace"
            disabled={workspaces !== null && workspaces.length === 0}
          >
            {workspaces?.length ? (
              workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)
            ) : (
              <option value="">no workspace</option>
            )}
          </select>
          <button className="ide-collapse-btn" onClick={() => {
            setNewWsError("");
            setNewWsName("");
            setNewWsOpen(true);
          }}>+ New workspace</button>
          {ws && (
            <>
              <button className="ide-collapse-btn ide-dangerbtn" onClick={() => void deleteWorkspace()}
                      title="Delete this workspace">Delete</button>
              <button className="ide-collapse-btn" onClick={() => runSending ? stopRun() : void runFile(active || "")}
                      disabled={runSending || !active}
                      title={runSending ? "Stop run" : "Run open file"}>
                {runSending ? "Stop" : "▶ Run"}
              </button>
            </>
          )}
        </div>
        <span className="ide-spacer" />
        {error && <span className="ide-error ide-small">{error}</span>}
        <span className="ide-me">{sess.username}</span>
      </header>

      <div className={bodyClasses}
           style={{ "--ide-explorer-w": `${explorerW}px`, "--ide-chat-w": `${chatW}px` } as React.CSSProperties}>
        <Explorer sess={sess} ws={ws} selected={selected} onSelect={onSelectEntry}
                  onRenamed={handleRenamed} onDeleted={handleDeleted}
                  onConfirmDirtyDelete={confirmDirtyDelete}
                  onCreateWorkspace={() => { setNewWsError(""); setNewWsName(""); setNewWsOpen(true); }}
                  treeKey={treeKey} />
        <div className="ide-split" role="separator" aria-orientation="vertical"
             title="Drag to resize · double-click to reset"
             onMouseDown={() => startDrag("explorer")}
             onDoubleClick={() => resetSplit("explorer")} />
        <div className="ide-editor-pane">
          {noWorkspacesYet ? (
            <div className="ide-firstrun">
              <form className="ide-firstrun-card" onSubmit={(e) => void submitFirstWorkspace(e)}>
                <h2>Create your first workspace</h2>
                <p className="ide-muted">A workspace is a private folder for code. You can create more later.</p>
                <label className="ide-firstrun-label" htmlFor="ide-first-ws-name">Workspace name</label>
                <input
                  id="ide-first-ws-name"
                  value={firstWsName}
                  onChange={(e) => { setFirstWsName(e.target.value); setFirstWsError(""); }}
                  placeholder="e.g. airgap-notes"
                  maxLength={60}
                  autoFocus
                />
                <button type="submit" disabled={firstWsBusy || !firstWsName.trim()}>
                  {firstWsBusy ? "Creating…" : "Create workspace"}
                </button>
                {firstWsError && <p className="ide-error ide-small">{firstWsError}</p>}
              </form>
            </div>
          ) : workspaces === null ? (
            <div className="ide-editor-empty">Loading workspaces…</div>
          ) : (
          <>
          {conflict && (
            <div className="ide-conflict" role="alert">
              <span>File changed on the server — your copy is based on an older version.</span>
              <button onClick={() => void conflictReload()}>Reload (discard my edits)</button>
              <button onClick={() => void conflictOverwrite()}>Overwrite server copy</button>
              <button onClick={() => setConflict(null)}>Cancel</button>
            </div>
          )}
          {pendingClose && (
            <div className="ide-conflict" role="alert">
              <span>"{pendingClose}" has unsaved changes.</span>
              <button onClick={() => {
                const p = pendingClose;
                setPendingClose(null);
                void saveRef.current(p).then(() => {
                  if (!editorApiRef.current?.isDirty(p)) actuallyClose(p);
                });
              }}>Save</button>
              <button onClick={() => actuallyClose(pendingClose)}>Discard</button>
              <button onClick={() => setPendingClose(null)}>Cancel</button>
            </div>
          )}
          {tabs.length > 0 && (
            <div className="ide-tabs" role="tablist">
              {tabs.map((t) => (
                <div key={t.path} className={`ide-tab${t.path === active ? " active" : ""}`}>
                  <button className="ide-tabname" role="tab"
                          aria-selected={t.path === active}
                          onClick={() => setActive(t.path)} title={t.path}>
                    {t.path.split("/").pop()}
                    {dirtyPaths.has(t.path) && <span className="ide-dirty-dot" title="Unsaved changes" />}
                  </button>
                  <button className="ide-tabclose" onClick={() => requestClose(t.path)}
                          title="Close tab" aria-label={`Close ${t.path}`}>×</button>
                </div>
              ))}
            </div>
          )}
          {activeTab?.error ? (
            <div className="ide-editor-empty ide-readonly-msg">
              <p>This file can't be opened in the editor.</p>
              <p className="ide-small">
                {activeTab.error === "too large"
                  ? "It is over the size limit (WORKSPACE_MAX_FILE_KB)."
                  : "Binary and non-UTF-8 files are not supported (text only)."}
              </p>
              <p className="ide-small">{activeTab.path}</p>
            </div>
          ) : activeTab ? (
            <CodeEditor ref={editorApiRef} wsId={wsId} active={active} tabs={tabs}
                        onDirty={(p, dirty) => setDirtyPaths((s) => {
                          const n = new Set(s);
                          if (dirty) n.add(p); else n.delete(p);
                          return n;
                        })}
                        onCursor={setCursor}
                        onSave={() => { if (active) void saveRef.current(active); }} />
          ) : (
            <div className="ide-editor-empty">Open a file to begin</div>
          )}
          {runResult && (
            <div className="ide-output-pane">
              <div className="ide-output-header">
                <span className="ide-output-path">{active}</span>
                <span className="ide-output-exit">exit {runResult.exit_code}</span>
                <span className="ide-output-duration">{runResult.duration_ms}ms</span>
                {runResult.truncated && (
                  <span className="ide-output-truncated">truncated</span>
                )}
                <button className="ide-output-collapse" onClick={() => setOutputCollapsed(!outputCollapsed)}
                        title={outputCollapsed ? "Expand output" : "Collapse output"}>
                  {outputCollapsed ? "\u25BE" : "\u25B2"}
                </button>
              </div>
              {!outputCollapsed && (
                <div className="ide-output-content">
                  <div className="ide-output-stdout">{runResult.stdout}</div>
                  <div className="ide-output-stderr">{runResult.stderr}</div>
                </div>
              )}
              <div className="ide-output-stdin">
                <input
                  className="ide-output-input"
                  placeholder="stdin…"
                  title="stdin is not supported in this version"
                  readOnly
                />
              </div>
            </div>
          )}
        </>
        )}
        </div>
        <div className="ide-split" role="separator" aria-orientation="vertical"
             title="Drag to resize · double-click to reset"
             onMouseDown={() => startDrag("chat")}
             onDoubleClick={() => resetSplit("chat")} />
        <div className="ide-chatpane">
          <div className="code-chat-view">
            <div className="code-chat-header">
              <span className="code-chat-title" title={ws ? `Code chat — ${ws.name}` : "Code chat"}>
                Code chat{ws ? ` — ${ws.name}` : ""}
              </span>
              <span className="ide-spacer" />
              {(codeChatModel || offlineEcho) && (
                <span className="code-chat-modelbadge" title="Reply model">
                  {offlineEcho ? "offline echo" : codeChatModel}
                </span>
              )}
              <button className="code-chat-history-btn"
                      disabled={!ws}
                      onClick={() => setCodeChatHistoryOpen((o) => !o)}>History</button>
              <button className="code-chat-new" disabled={!ws}
                      onClick={() => void handleNewChatClick()}>New chat</button>
              <button className="code-chat-collapse" title="Collapse chat panel"
                      onClick={() => setChatCollapsed(true)}>»</button>
            </div>
            {codeChatHistoryOpen && (
              <div className="code-chat-history">
                {codeChatHistory.length === 0 && <span className="code-chat-histempty">No earlier chats</span>}
                {codeChatHistory.map((c) => (
                  <button key={c.id} className="code-chat-histitem"
                          onClick={() => void handleHistorySelect(c.id)}>{c.name}</button>
                ))}
              </div>
            )}
            {tabs.length > 0 && (
              <div className="code-chat-context" title="Open files — click to include/exclude as context">
                {tabs.map((t) => (
                  <button key={t.path}
                          className={`code-chat-chip${codeChatContext.has(t.path) ? " on" : ""}`}
                          onClick={() => toggleContext(t.path)}>
                    {codeChatContext.has(t.path) ? "• " : ""}{basename(t.path)}
                  </button>
                ))}
              </div>
            )}
            <div className="code-chat-messages" ref={codeChatMessagesRef}>
              {!ws ? (
                <p className="code-chat-hint">Select or create a workspace to start a code chat.</p>
              ) : codeChatLoading ? (
                <p className="code-chat-hint">Loading chat…</p>
              ) : codeChatMessages.length === 0 ? (
                <div className="code-chat-welcome">
                  <p className="code-chat-hint">
                    Ask about the code in this workspace. Open a file to add it as context.
                  </p>
                  <div className="code-chat-suggestions">
                    <button onClick={() => applySuggestion("explain")}>Explain this file</button>
                    <button onClick={() => applySuggestion("bugs")}>Find bugs in the selection</button>
                    <button onClick={() => applySuggestion("docstrings")}>Add docstrings</button>
                  </div>
                </div>
              ) : (
                codeChatMessages.map((msg, i) => renderCodeChatMessage(msg, i))
              )}
            </div>
            {Object.entries(codeChatProposals).map(([key, p]) => (
              <div key={key} className="code-chat-proposal">
                {p.status === "pending" ? (
                  <>
                    <div className="code-chat-proposal-head">
                      <span className="code-chat-proposal-label">Create file</span>
                      <input className="code-chat-proposal-path"
                             value={p.path}
                             onChange={(e) => {
                               setCodeChatProposals((cur) => ({...cur, [key]: {...cur[key], path: e.target.value}}));
                             }}
                             placeholder="path/to/file.ext"
                             title="Edit the target path before creating"/>
                    </div>
                    <div className="code-chat-proposal-meta">
                      {p.lineCount} lines · {p.preview}
                    </div>
                    <div className="code-chat-proposal-actions">
                      <button className="code-chat-btn-create" onClick={() => void createProposalFile(key)}>
                        Create file
                      </button>
                      <button className="code-chat-btn-reject" onClick={() => rejectProposal(key)}>
                        Reject
                      </button>
                    </div>
                    {p.error && <div className="code-chat-proposal-error">{p.error}</div>}
                  </>
                ) : (
                  <>
                    <div className="code-chat-proposal-head">
                      <span className="code-chat-proposal-label">{p.status === "created" ? "Created" : p.status === "exists" ? "Already exists" : "Rejected"}</span>
                      <span className="code-chat-proposal-path" title={p.path}>{p.path}</span>
                    </div>
                    <div className="code-chat-proposal-meta">
                      {p.status === "exists" ? "Not overwritten." : p.status === "rejected" ? "Rejected." : p.error || "Saved."}
                    </div>
                  </>
                )}
              </div>
            ))}
            {codeChatTruncated && (
              <div className="code-chat-truncated">
                Context trimmed — only the most relevant parts were sent.
              </div>
            )}
            {codeChatError && (
              <div className="code-chat-error" role="alert">
                <span>{codeChatError}</span>
                <button onClick={() => setCodeChatError("")} title="Dismiss">×</button>
              </div>
            )}
            <div className="code-chat-composer">
              {codeChatMentionOpen && (
                <div className="code-chat-mentions">
                  {tabs
                    .filter((t) => !codeChatContext.has(t.path))
                    .filter((t) => basename(t.path).toLowerCase().includes(
                      (codeChatInput.match(/@([^\s@]*)$/)?.[1] ?? "").toLowerCase()))
                    .map((t) => (
                      <button key={t.path} className="code-chat-mentionitem"
                              onClick={() => pickMention(t.path)}>
                        @{basename(t.path)}
                      </button>
                    ))}
                </div>
              )}
              <textarea
                ref={codeChatInputRef}
                rows={1}
                placeholder={ws ? "Message code chat…  Enter to send, Shift+Enter for a new line, @ to mention an open file" : "Select a workspace first"}
                value={codeChatInput}
                onChange={(e) => {
                  const v = e.target.value;
                  setCodeChatInput(v);
                  growComposer();
                  setCodeChatMentionOpen(/(^|\s)@[^\s@]*$/.test(v) && tabs.length > 0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    if (!codeChatSending) void codeChatSend(codeChatInput);
                  }
                  if (e.key === "Escape") setCodeChatMentionOpen(false);
                }}
                maxLength={CODE_MAX_MESSAGE_CHARS}
                disabled={!ws}
                aria-label="Code chat input"
              />
              <div className="code-chat-toolbar">
                <span className="code-chat-char-count">
                  {codeChatInput.length}/{CODE_MAX_MESSAGE_CHARS}
                  {codeChatSending && (
                    <span className="code-chat-status">
                      {" · "}{codeChatFirstToken ? "receiving…" : "thinking…"}
                    </span>
                  )}
                </span>
                <span className="ide-spacer" />
                {codeChatModels.length > 0 && (
                  <select className="code-chat-model"
                          value={codeChatModel}
                          onChange={(e) => setCodeChatModel(e.target.value)}
                          title="Model for code chat">
                    {codeChatModels.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                )}
                {codeChatSending ? (
                  <button className="code-chat-send stop" onClick={handleStopClick}>Stop</button>
                ) : (
                  <button className="code-chat-send"
                          disabled={!ws || !codeChatInput.trim()}
                          onClick={codeChatSendClick}>Send</button>
                )}
              </div>
              {!ws && (
                <p className="code-chat-disablednote">
                  Code chat is disabled until you select or create a workspace.
                </p>
              )}
            </div>
          </div>
        </div>
</div>

      <footer className="ide-statusbar">
        {chatCollapsed && (
          <button className="ide-collapse-btn" onClick={() => setChatCollapsed(false)}
                  title="Show chat panel">« Code chat</button>
        )}
        <span className="ide-status-item">{ws ? ws.name : "no workspace selected"}</span>
        <span className="ide-status-item">
          {active ? languageFor(active) : "no file open"}
        </span>
        <span className="ide-status-item">
          {active ? `Ln ${cursor.line}, Col ${cursor.col}` : ""}
          {cursor.sel > 0 ? ` · ${cursor.sel} selected` : ""}
        </span>
        <span className="ide-status-item">
          {active ? (dirtyPaths.has(active) ? "unsaved" : "saved") : ""}
          {saveNote && <span>{" — " + saveNote}</span>}
        </span>
        <span className="ide-spacer" />
        {anyDirty && <span className="ide-status-item ide-error">{dirtyPaths.size} unsaved</span>}
        <span className="ide-status-item">explorer {explorerW}px · chat {chatW}px</span>
        <button className="ide-statusbtn" onClick={resetLayout}
                title="Restore the default explorer and chat widths">Reset layout</button>
      </footer>

      {confirmState && (
        <div className="ide-modal-backdrop" onMouseDown={() => resolveConfirm(false)}>
          <div className="ide-modal" role="dialog" aria-modal="true"
               onMouseDown={(e) => e.stopPropagation()}>
            <p>{confirmState.message}</p>
            <div className="ide-modal-actions">
              <button className="ide-dangerbtn" onClick={() => resolveConfirm(true)}>Confirm</button>
              <button onClick={() => resolveConfirm(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {newWsOpen && (
        <div className="ide-modal-backdrop" onMouseDown={() => setNewWsOpen(false)}>
          <form className="ide-modal" role="dialog" aria-modal="true"
                onSubmit={(e) => void submitNewWorkspace(e)}
                onMouseDown={(e) => e.stopPropagation()}>
            <h2>New workspace</h2>
            <label className="ide-firstrun-label" htmlFor="ide-new-ws-name">Workspace name</label>
            <input id="ide-new-ws-name" value={newWsName}
                   onChange={(e) => { setNewWsName(e.target.value); setNewWsError(""); }}
                   placeholder="1–60 characters" maxLength={60} autoFocus />
            {newWsError && <p className="ide-error ide-small">{newWsError}</p>}
            <div className="ide-modal-actions">
              <button type="submit" disabled={creatingWs || !newWsName.trim()}>
                {creatingWs ? "Creating…" : "Create workspace"}
              </button>
              <button type="button" onClick={() => setNewWsOpen(false)}>Cancel</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
