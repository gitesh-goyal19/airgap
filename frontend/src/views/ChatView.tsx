import { useState } from "react";
import { api, sseEvents, type Session } from "../api";

interface Msg {
  role: string;
  content: string;
}

export default function ChatView({ sess }: { sess: Session }) {
  const [input, setInput] = useState("");
  const [chatId, setChatId] = useState<number | null>(null);
  const [streaming, setStreaming] = useState("");
  const [history, setHistory] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    if (!input.trim() || busy) return;
    setBusy(true);
    setError("");
    setStreaming("");
    try {
      const res = await api("/chat", sess, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: input, chat_id: chatId }),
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
      const h = await api(`/chats/${cid ?? 1}`, sess).then((r: Response) => r.json());
      setHistory(h.messages as Msg[]);
      setInput("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "chat failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h2>Chat</h2>
      <div className="row">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          rows={3}
          placeholder="Ask something… (works offline via echo fallback)"
        />
      </div>
      <div className="row">
        <button onClick={send} disabled={busy || !input.trim()}>
          {busy ? "Streaming…" : "Send"}
        </button>
        {chatId && <span className="muted">chat #{chatId}</span>}
      </div>
      {error && <p className="error">{error}</p>}
      {streaming && <pre className="stream">{streaming}</pre>}
      {history.length > 0 && (
        <>
          <h3>Saved history</h3>
          <ul className="list">
            {history.map((m, i) => (
              <li key={i}>
                <b>{m.role}:</b> {m.content.slice(0, 500)}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
