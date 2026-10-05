from fastapi import FastAPI
from .db.models import init_db
from .auth.models import User, Role  # noqa: F401 register tables
from .audit.models import AuditLog  # noqa: F401 register tables
from .agents.models import Run, ToolCall  # noqa: F401 register tables
from .chat.router import router as chat_router
from .auth.router import router as auth_router
from .audit.router import router as audit_router
from .sandbox.router import router as sandbox_router
from .agents.router import router as agents_router
from .approvals.router import router as approvals_router
from .approvals.models import Approval  # noqa: F401 register tables
from .documents.models import Document, Chunk  # noqa: F401 register tables
from .documents.router import router as docs_router
from .gateway.router import router as gateway_router
from .gateway.models import ApiToken  # noqa: F401 register tables

app = FastAPI(title="airGap API (Phase 5)")
init_db()


@app.get("/health")
def health():
    return {"status": "ok", "phase": 2}


app.include_router(auth_router)
app.include_router(audit_router)
app.include_router(sandbox_router)
app.include_router(agents_router)
app.include_router(approvals_router)
app.include_router(docs_router)
app.include_router(gateway_router)
app.include_router(chat_router)
