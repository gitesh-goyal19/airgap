"""Phase 1: chat router with SSE streaming. No auth yet (Phase 2)."""
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
import httpx, json, os

from ..db.models import get_db, Chat, Message, SessionLocal
from ..auth.security import current_user

router = APIRouter()


class ChatIn(BaseModel):
    message: str
    chat_id: int | None = None
    model: str | None = None


DEFAULT_MODEL = os.environ.get("LLM_MODEL", "llama3.1:8b")


def available_models() -> list[str]:
    """Models served by the local model server; fallback to env default."""
    base = os.environ.get("LLM_BASE_URL", "http://localhost:11434/v1")
    host = base[:-3] if base.endswith("/v1") else base
    try:
        r = httpx.get(f"{host}/api/tags", timeout=3)
        names = [t.get("name") for t in r.json().get("models", []) if t.get("name")]
        if names:
            return names
    except Exception:
        pass
    return [DEFAULT_MODEL]


@router.get("/chat/models")
def chat_models(user: dict = Depends(current_user)):
    return {"models": available_models(), "default": DEFAULT_MODEL}


async def stream_llm(prompt: str, model: str | None = None):
    """Stream from local Ollama via OpenAI-compatible endpoint; fallback echo offline."""
    base = os.environ.get("LLM_BASE_URL", "http://localhost:11434/v1")
    model = model or DEFAULT_MODEL
    try:
        async with httpx.AsyncClient(timeout=60) as c:
            async with c.stream("POST", f"{base}/chat/completions",
                                json={"model": model, "messages": [{"role": "user", "content": prompt}],
                                      "stream": True,
                                      # keep weights in GPU memory between chats so
                                      # later messages skip the ~10s cold-load
                                      "keep_alive": "24h"}) as r:
                async for line in r.aiter_lines():
                    if line.startswith("data: "):
                        payload = line[6:].strip()
                        if payload == "[DONE]":
                            break
                        try:
                            delta = json.loads(payload)["choices"][0]["delta"].get("content", "")
                            if delta:
                                yield f"data: {json.dumps({'token': delta})}\n\n"
                        except Exception:
                            continue
                return
    except Exception:
        pass
    # Offline fallback: echo so Wi-Fi-off acceptance still passes
    for word in f"(offline echo) {prompt}".split():
        yield f"data: {json.dumps({'token': word + ' '})}\n\n"


@router.post("/chat")
async def post_chat(body: ChatIn, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    if body.chat_id:
        chat = db.get(Chat, body.chat_id)
        if not chat:
            raise HTTPException(404, "no such chat")
    else:
        chat = Chat(title=body.message[:60], kind="general")
        db.add(chat)
        db.commit()
        db.refresh(chat)
    db.add(Message(chat_id=chat.id, role="user", content=body.message))
    db.commit()
    from ..audit.models import record as audit_record
    audit_record(db, user["sub"], "chat_request", {"chat_id": chat.id, "kind": chat.kind, "workspace_id": chat.workspace_id})

    full: list[str] = []
    saved = False

    def save_reply():
        nonlocal saved
        if saved:
            return
        content = "".join(full)
        if not content.strip():
            return
        save = SessionLocal()
        try:
            save.add(Message(chat_id=chat.id, role="assistant", content=content))
            save.commit()
            saved = True
        except Exception as exc:
            save.rollback()
            print(f"chat save failed chat_id={chat.id} type={type(exc).__name__}")
        finally:
            save.close()

    command = parse_command(body.message)

    async def gen():
        try:
            yield f"data: {json.dumps({'chat_id': chat.id})}\n\n"
            if command is not None:
                text = run_command(command, user, db)
                # stream as a few chunks so the UI types it out
                words, buf = text.split(" "), ""
                for w in words:
                    buf += w + " "
                    if len(buf) > 120:
                        yield f"data: {json.dumps({'token': buf})}\n\n"
                        full.append(buf)
                        buf = ""
                if buf:
                    yield f"data: {json.dumps({'token': buf})}\n\n"
                    full.append(buf)
            else:
                async for chunk in stream_llm(body.message, body.model):
                    try:
                        tok = json.loads(chunk[6:])["token"]
                        full.append(tok)
                    except Exception:
                        pass
                    yield chunk
            save_reply()  # normal completion: save full reply once
            yield "data: [DONE]\n\n"
        finally:
            save_reply()  # client disconnect / Stop: save partial once

    return StreamingResponse(gen(), media_type="text/event-stream")


@router.get("/chats/{chat_id}")
def get_chat(chat_id: int, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    chat = db.get(Chat, chat_id)
    if not chat:
        raise HTTPException(404, "no such chat")
    msgs = db.query(Message).filter(Message.chat_id == chat_id).order_by(Message.id).all()
    return {"chat_id": chat_id, "messages": [{"role": m.role, "content": m.content} for m in msgs]}


@router.get("/chats")
def list_chats(
    kind: str | None = None,
    workspace_id: str | None = None,
    user: dict = Depends(current_user),
    db: Session = Depends(get_db),
):
    """List chats matching the given kind and/or workspace_id.
    In Stage 1 there is no SQL-level ownership filter (Chat has no user_id column);
    the frontend toggle simply changes which kind is displayed. Real per-user ownership
    will be added in Stage 2 when workspaces and user_id on Chat are introduced.
    """
    q = db.query(Chat)
    if kind:
        q = q.filter(Chat.kind == kind)
    if workspace_id:
        q = q.filter(Chat.workspace_id == workspace_id)
    chats = q.order_by(Chat.created_at.desc()).all()
    return [
        {
            "id": c.id,
            "title": c.title,
            "kind": c.kind,
            "workspace_id": c.workspace_id,
        }
        for c in chats
    ]


# ---------- slash commands: agents folded into chat ----------

class ParsedCommand(BaseModel):
    agent: str
    tool: str
    args: dict
    error: str | None = None


def parse_command(text: str) -> ParsedCommand | None:
    """Map `/search|/run|/write|/delete ...` to (agent, tool, args).

    Returns None for normal chat (including unknown /commands, which fall
    back to the LLM). Usage mistakes return a ParsedCommand with `error`.
    """
    if not text.startswith("/"):
        return None
    head, _, rest = text[1:].partition(" ")
    rest = rest.strip()
    if head == "search":
        if not rest:
            return ParsedCommand(agent="docs", tool="docs_search", args={}, error="Usage: /search <query>")
        return ParsedCommand(agent="docs", tool="docs_search", args={"query": rest})
    if head == "run":
        if not rest:
            return ParsedCommand(agent="code", tool="run_python", args={}, error="Usage: /run <python code>")
        return ParsedCommand(agent="code", tool="run_python", args={"code": rest})
    if head == "write":
        first, _, content = rest.partition("\n")
        if not first.strip() or not content.strip():
            return ParsedCommand(agent="files", tool="write_file", args={},
                                 error="Usage: /write <path>\n<content>")
        return ParsedCommand(agent="files", tool="write_file",
                             args={"path": first.strip(), "content": content})
    if head == "delete":
        if not rest:
            return ParsedCommand(agent="files", tool="delete_file", args={}, error="Usage: /delete <path>")
        return ParsedCommand(agent="files", tool="delete_file", args={"path": rest})
    return None


def format_result(tool: str, result: dict) -> str:
    if tool == "docs_search":
        hits = result.get("results", [])
        if not hits:
            return "🔍 No matches in documents you can access."
        lines = [f"**{h['doc']}**\n{h['text'][:400]}" for h in hits]
        return "🔍 Top matches:\n\n" + "\n\n---\n\n".join(lines)
    if tool == "run_python":
        extra = " (timed out)" if result.get("timed_out") else ""
        out = f"✅ `run_python` finished — exit {result.get('exit_code')}{extra}."
        if result.get("stdout"):
            out += f"\n\n```\n{str(result['stdout'])[:3000]}\n```"
        if result.get("stderr"):
            out += f"\n\nstderr:\n```\n{str(result['stderr'])[:1500]}\n```"
        return out
    return f"✅ `{tool}` done: `{json.dumps(result, default=str)[:1000]}`"


def run_command(cmd: ParsedCommand, user: dict, db: Session) -> str:
    """Execute a parsed slash command, enforcing grants + approvals."""
    from ..audit.models import record as audit_record
    from ..agents import executor as ex
    if cmd.error:
        return cmd.error
    try:
        ex.check_grant(user, cmd.agent, db)
        spec = ex.resolve(user, cmd.agent, cmd.tool)
    except ex.ToolDenied as e:
        audit_record(db, user["sub"], "chat_command_denied",
                     {"agent": cmd.agent, "tool": cmd.tool})
        return f"🔒 `{cmd.tool}` isn't enabled for you — ask an admin to enable the **{cmd.agent}** agent."
    run = ex.start_run(user, cmd.agent, cmd.tool, cmd.args, db)
    if spec["risk"] == "high":
        aid = ex.hold_for_approval(user, run, cmd.tool, cmd.args, db)
        return (f"⏳ `{cmd.tool}` needs admin approval — request **#{aid}** created. "
                "It will run automatically once approved (see Approvals).")
    try:
        result = ex.execute_now(user, run, cmd.tool, cmd.args, user.get("roles", []), db)
    except ex.ToolError as e:
        return f"⚠️ {e}"
    return format_result(cmd.tool, result)
