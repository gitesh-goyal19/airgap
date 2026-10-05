import { useState } from "react";

export default function Chat() {
  const [input, setInput] = useState("");
  const [chatId, setChatId] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [history, setHistory] = useState<{ role: string; content: string }[]>([]);

  async function send() {
    setText("");
    const res = await fetch("http://localhost:8000/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: input, chat_id: chatId }),
    });
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "", out = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const parts = buf.split("\n\n");
      buf = parts.pop() ?? "";
      for (const p of parts) {
        if (!p.startsWith("data: ")) continue;
        const payload = p.slice(6).trim();
        if (payload === "[DONE]") continue;
        try {
          const j = JSON.parse(payload);
          if (j.chat_id) { setChatId(j.chat_id); continue; }
          if (j.token) { out += j.token; setText(out); }
        } catch { /* keep */ }
      }
    }
    const h = await fetch(`http://localhost:8000/chats/${chatId ?? 1}`).then(r => r.json()).catch(() => null);
    if (h) setHistory(h.messages);
    setInput("");
  }

  return (
    <div style={{ padding: 24, fontFamily: "system-ui" }}>
      <h1>airGap chat (Phase 1)</h1>
      <textarea value={input} onChange={e => setInput(e.target.value)} rows={3} style={{ width: "100%" }} />
      <button onClick={send}>Send</button>
      <pre style={{ whiteSpace: "pre-wrap", border: "1px solid #ccc", padding: 12 }}>{text}</pre>
      {history.length > 0 && (
        <>
          <h3>Saved history (reload-proof)</h3>
          <ul>{history.map((m, i) => <li key={i}><b>{m.role}:</b> {m.content.slice(0, 200)}</li>)}</ul>
        </>
      )}
    </div>
  );
}
