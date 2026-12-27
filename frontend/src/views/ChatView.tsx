import { useEffect, useRef, useState } from "react";
import { api, apiJson, sseEvents, type Session } from "../api";
import { CheckIcon, CopyIcon, PaperclipIcon, PencilIcon, PlusIcon, SendIcon, StopIcon } from "../icons";

interface Msg {
  role: string;
  content: string;
  at: string;
}

interface AgentOpt {
  id: string;
  tools: string[];
  allowed: boolean;
}

const AGENT_NAMES: Record<string, string> = {
  docs: "Docs",
  code: "Code",
  files: "Files",
};

const AGENT_TEMPLATE: Record<string, string> = {
  docs: "/search ",
  code: "/run ",
  files: "/write <path>\n",
};

const SUGGESTIONS = [
  "What can you help me with?",
  "/search project overview",
  "/run print('hello from sandbox')",
  "Draft a short project status update",
];

function now(): string {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function ChatView({ sess, onNewChat }: { sess: Session; onNewChat: () => void }) {
  const [input, setInput] = useState("");
  const [chatId, setChatId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [streaming, setStreaming] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [agents, setAgents] = useState<AgentOpt[]>([]);
  const [agent, setAgent] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState("");
  const [copied, setCopied] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stopRef = useRef<AbortController | null>(null);
  const flightRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    apiJson<AgentOpt[]>("/agents/catalog", sess).then(setAgents).catch(() => null);
    apiJson<{ models: string[]; default: string }>("/chat/models", sess)
      .then((m) => {
        setModels(m.models);
        setModel(m.default);
      })
      .catch(() => null);
  }, [sess]);

  // Restore the last thread after a page reload, only for the same logged-in user.
  // New chat remounts start empty because App.newChat() clears the stored id.
  useEffect(() => {
    let storedId: number | null = null;
    try {
      const raw = localStorage.getItem("airgap.chatId");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.user === sess.username && Number.isInteger(parsed.id)) {
          storedId = parsed.id;
        }
      }
    } catch {
      /* ignore malformed storage */
    }
    if (storedId == null) return;
    let live = true;
    apiJson<{ chat_id: number; messages: { role: string; content: string }[] }>(
      `/chats/${storedId}`, sess
    )
      .then((d) => {
        if (!live) return;
        setChatId(d.chat_id);
        setMessages(
          d.messages
            .filter((m) => m.role === "user" || m.role === "assistant")
            .map((m) => ({ role: m.role as "user" | "assistant", content: m.content, at: now() })),
        );
      })
      .catch(() => {
        // 403/404/error: drop the stored id and start an empty new chat silently
        try { localStorage.removeItem("airgap.chatId"); } catch { /* ignore */ }
      });
    return () => {
      live = false;
    };
  }, [sess]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, streaming]);

  const allowedAgents = agents.filter((a) => a.allowed);

  function pickAgent(id: string) {
    setAgent(id);
    if (id && AGENT_TEMPLATE[id]) {
      setInput((cur) => (cur.trim() ? cur : AGENT_TEMPLATE[id]));
      inputRef.current?.focus();
    }
  }

  function attach() {
    fileRef.current?.click();
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    const text = (await f.text()).slice(0, 20000);
    setInput((cur) => `${cur}${cur.trim() ? "\n\n" : ""}\`\`\`${f.name}\n${text}\n\`\`\`\n`);
    inputRef.current?.focus();
  }

  async function send(text?: string, replaceIdx?: number, pushUser: boolean = true) {
    if (busy) return;
    const task = runSend(text, replaceIdx, pushUser);
    flightRef.current = task;
    try {
      await task;
    } finally {
      if (flightRef.current === task) flightRef.current = null;
    }
  }

  async function runSend(text?: string, replaceIdx?: number, pushUser: boolean = true) {
    const content = (text ?? input).trim();
    if (!content) return;
    setBusy(true);
    setError("");
    if (replaceIdx == null && pushUser) {
      setInput("");
      setMessages((m) => [...m, { role: "user", content, at: now() }]);
    } else if (replaceIdx == null) {
      setInput("");
    }
    setStreaming("");
    const ctrl = new AbortController();
    stopRef.current = ctrl;
    let out = "";
    try {
      const res = await api("/chat", sess, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: content, chat_id: chatId, model: model || undefined }),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
      let cid = chatId;
      for await (const payload of sseEvents(res)) {
        if (payload === "[DONE]") continue;
        const j = JSON.parse(payload) as { chat_id?: number; token?: string };
        if (j.chat_id) {
          cid = j.chat_id;
          setChatId(j.chat_id);
          try {
            localStorage.setItem(
              "airgap.chatId",
              JSON.stringify({ id: j.chat_id, user: sess.username }),
            );
          } catch { /* ignore */ }
          continue;
        }
        if (j.token) {
          out += j.token;
          setStreaming(out);
        }
      }
      const reply: Msg = { role: "assistant", content: out || "…", at: now() };
      setMessages((m) => (replaceIdx != null ? m.map((msg, i) => (i === replaceIdx ? reply : msg)) : [...m, reply]));
      setStreaming("");
      // refresh persisted history silently
      api(`/chats/${cid ?? 1}`, sess)
        .then((r) => r.json())
        .catch(() => null);
    } catch (err) {
      if (ctrl.signal.aborted) {
        // stopped by user: keep whatever streamed so far, no error
        if (out.trim()) {
          const partial: Msg = { role: "assistant", content: out, at: now() };
          setMessages((m) =>
            replaceIdx != null ? m.map((msg, i) => (i === replaceIdx ? partial : msg)) : [...m, partial],
          );
        }
        setStreaming("");
      } else {
        setError(err instanceof Error ? err.message : "chat failed");
        const fail: Msg = { role: "assistant", content: "⚠️ Request failed — check the model server and try again.", at: now() };
        setMessages((m) => (replaceIdx != null ? m.map((msg, i) => (i === replaceIdx ? fail : msg)) : [...m, fail]));
        setStreaming("");
      }
    } finally {
      stopRef.current = null;
      setBusy(false);
    }
  }

  function stop() {
    stopRef.current?.abort();
  }

  /** Send while a reply is streaming: abort it first, wait for the partial
      to settle (keeps message order), then send the new message. */
  async function interrupt() {
    const content = input.trim();
    if (!content || !busy) return;
    stopRef.current?.abort();
    const f = flightRef.current;
    if (f) {
      try {
        await f;
      } catch {
        /* runSend already handled its own errors */
      }
    }
    send(content);
  }

  function submit() {
    if (busy) interrupt();
    else send();
  }

  async function copy(i: number, text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(i);
    setTimeout(() => setCopied((c) => (c === i ? null : c)), 1500);
  }

  function rewrite(idx: number) {
    if (busy) return;
    const prevUser = [...messages.slice(0, idx)].reverse().find((m) => m.role === "user");
    if (prevUser) send(prevUser.content, idx);
  }

  function editUser(idx: number, text: string) {
    if (busy) return;
    setEditing(idx);
    setDraft(text);
  }

  function cancelEdit() {
    setEditing(null);
    setDraft("");
  }

  async function saveEdit(idx: number) {
    const content = draft.trim();
    if (!content || busy) return;
    // editing rewrites history from this point: drop everything after it,
    // update the message in place, then get a fresh reply (no new bubble)
    setMessages((m) => [...m.slice(0, idx), { role: "user", content, at: now() }]);
    setEditing(null);
    setDraft("");
    await send(content, undefined, false);
  }

  const empty = messages.length === 0 && !streaming;

  return (
    <div className="chatwrap">
      <div className="thread">
        {empty && (
          <div className="hero">
            <div className="herologo">◼</div>
            <h2>What can I help with?</h2>
            <p className="muted">Runs on this machine only — nothing leaves the building.</p>
            <div className="chips">
              {SUGGESTIONS.map((s) => (
                <button key={s} className="chip" onClick={() => send(s)} disabled={busy}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>
            <span className="avatar" aria-hidden>
              {m.role === "user" ? sess.username.slice(0, 1).toUpperCase() : "◼"}
            </span>
            <div className="msgbody">
              {m.role === "user" && editing === i ? (
                <div className="editbox">
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    rows={3}
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        saveEdit(i);
                      }
                      if (e.key === "Escape") cancelEdit();
                    }}
                  />
                  <div className="editrow">
                    <button onClick={() => saveEdit(i)} disabled={busy || !draft.trim()}>
                      Save &amp; resend
                    </button>
                    <button className="ghost" onClick={cancelEdit}>Cancel</button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="content">{m.content}</div>
                  <div className="muted small ts">{m.at}</div>
                </>
              )}
              {editing !== i && (m.role === "assistant" ? (
                <div className="msgactions">
                  <button className="actionbtn" onClick={() => copy(i, m.content)} title="Copy" aria-label="Copy message">
                    {copied === i ? <CheckIcon /> : <CopyIcon />}
                  </button>
                  {i === messages.length - 1 && !busy && (
                    <button className="actionbtn" onClick={() => rewrite(i)} title="Rewrite response" aria-label="Rewrite response">
                      <PencilIcon />
                    </button>
                  )}
                </div>
              ) : (
                <div className="msgactions">
                  <button className="actionbtn" onClick={() => copy(i, m.content)} title="Copy" aria-label="Copy message">
                    {copied === i ? <CheckIcon /> : <CopyIcon />}
                  </button>
                  {!busy && (
                    <button className="actionbtn" onClick={() => editUser(i, m.content)} title="Edit message" aria-label="Edit message">
                      <PencilIcon />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}
        {streaming && (
          <div className="bubble assistant">
            <span className="avatar" aria-hidden>◼</span>
            <div className="msgbody">
              <div className="content">{streaming}<span className="caret">▍</span></div>
            </div>
          </div>
        )}
        {busy && !streaming && <p className="muted small">thinking…</p>}
        {error && <p className="error">{error}</p>}
        <div ref={bottomRef} />
      </div>
      <div className="composerbox">
        <div className="composer composerbar">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            rows={2}
            placeholder={busy ? "Type a follow-up to interrupt…" : "Message airGap…  (/search, /run, /write, /delete or plain chat)"}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <div className="composertools">
            <div className="menuwrap">
              <button className="toolbtn" onClick={() => setMenuOpen((o) => !o)}
                      title="Add files" aria-label="Add files"
                      aria-haspopup="menu" aria-expanded={menuOpen}>
                <PlusIcon />
              </button>
              {menuOpen && (
                <>
                  <div className="menubackdrop" onClick={() => setMenuOpen(false)} />
                  <div className="toolmenu" role="menu"
                       onKeyDown={(e) => { if (e.key === "Escape") setMenuOpen(false); }}>
                    <button role="menuitem" onClick={() => { setMenuOpen(false); onNewChat(); }}>
                      <PlusIcon /> New chat
                    </button>
                    <button role="menuitem" onClick={() => { setMenuOpen(false); attach(); }}>
                      <PaperclipIcon /> Upload or add files
                    </button>
                  </div>
                </>
              )}
            </div>
            <input ref={fileRef} type="file" className="hidden" accept=".txt,.md,.py,.json,.csv,.log"
                   onChange={onFile} aria-hidden tabIndex={-1} />
            <select
              className="pick"
              value={agent}
              onChange={(e) => pickAgent(e.target.value)}
              title={allowedAgents.length ? "Pick an agent (inserts its command)" : "No agents enabled for you — ask an admin"}
              disabled={allowedAgents.length === 0}
            >
              <option value="">{allowedAgents.length ? "Agent" : "No agents enabled"}</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id} disabled={!a.allowed}>
                  {AGENT_NAMES[a.id] ?? a.id}{a.allowed ? "" : " (disabled)"}
                </option>
              ))}
            </select>
            {models.length > 0 && (
              <select className="pick" value={model} onChange={(e) => setModel(e.target.value)} title="Choose model">
                {models.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            )}
            <span className="spacer" />
            {busy && (
              <button className="sendbtn stop" onClick={stop} title="Stop generating" aria-label="Stop generating">
                <StopIcon />
              </button>
            )}
            {(!busy || input.trim()) && (
              <button
                className="sendbtn"
                onClick={submit}
                disabled={!input.trim()}
                title={busy ? "Send anyway (stops current reply)" : "Send"}
                aria-label="Send"
              >
                <SendIcon />
              </button>
            )}
          </div>
        </div>
        <p className="muted small center-text">
          {chatId ? `chat #${chatId} · saved on this server` : "local-only · history saved server-side"}
        </p>
      </div>
    </div>
  );
}
