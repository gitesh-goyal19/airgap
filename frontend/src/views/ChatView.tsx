import { useState } from "react";
import { api, sseEvents, type Session } from "../api";

interface Msg {
  role: string;
  content: string;
}

export default function ChatView({ sess }: { sess: Session }) {
  const [input, setInput] = useState("");
  const [chatId, setChatId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [streaming, setStreaming] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    setBusy(true);
    setError("");
    setInput("");
    setMessages((m) => [...m, { role: "user", content: text }]);
    setStreaming("");
    try {
      const res = await api("/chat", sess, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, chat_id: chatId }),
      });
      if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
      let out = "";
      let cid = chatId;
      for await (const payload of sseEvents(res)) {
        if (payload === "[DONE]") continue;
        const j = JSON.parse(payload) as { chat_id?: number; token?: string };
        if (j.chat_id) {
          cid = j.chat_id;
          setChatId(j.chat_id);
          continue;
        }
        if (j.token) {
          out += j.token;
          setStreaming(out);
        }
      }
      setMessages((m) => [...m, { role: "assistant", content: out }]);
      setStreaming("");
      // refresh persisted history silently
      api(`/chats/${cid ?? 1}`, sess)
        .then((r) => r.json())
        .catch(() => null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "chat failed");
      setMessages((m) => [...m, { role: "assistant", content: "⚠️ request failed — try again." }]);
      setStreaming("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chatwrap">
      <div className="thread">
        {messages.length === 0 && !streaming && (
          <div className="hero">
            <h2>What can I help with?</h2>
            <p className="muted">Runs on this machine only — nothing leaves the building.</p>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>
            <span className="avatar">{m.role === "user" ? "🧑" : "🤖"}</span>
            <div className="content">{m.content}</div>
          </div>
        ))}
        {streaming && (
          <div className="bubble assistant">
            <span className="avatar">🤖</span>
            <div className="content">{streaming}<span className="caret">▍</span></div>
          </div>
        )}
        {error && <p className="error">{error}</p>}
      </div>
      <div className="composer">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          rows={2}
          placeholder="Message airGap…"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button onClick={send} disabled={busy || !input.trim()} aria-label="Send">
          {busy ? "…" : "↑"}
        </button>
      </div>
      {chatId && <p className="muted small center-text">chat #{chatId} · history saved server-side</p>}
    </div>
  );
}
