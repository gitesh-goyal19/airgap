from fastapi import FastAPI, Request, Response, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from .db.models import init_db, SessionLocal
from .auth.models import User, Role  # noqa: F401 register tables
from .audit.models import AuditLog  # noqa: F401 register tables
from .audit.verify import verify_chain
from .agents.models import Run, ToolCall, AgentGrant  # noqa: F401 register tables
from .auth.router import _NO_PASSWORD_CHANGE_REQUIRED, router as auth_router
from .auth.security import current_user
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
import jwt, os
from .audit.router import router as audit_router
from .sandbox.router import router as sandbox_router
from .agents.router import router as agents_router
from .approvals.router import router as approvals_router
from .approvals.models import Approval  # noqa: F401 register tables
from .documents.models import Document, Chunk  # noqa: F401 register tables
from .documents.router import router as docs_router
from .gateway.router import router as gateway_router
from .gateway.models import ApiToken  # noqa: F401 register tables
from .workspaces.router import router as workspaces_router
from .workspaces.models import Workspace, FeatureGrant  # noqa: F401 register tables
from .codechat.router import router as codechat_router
from .features.router import router as features_router
from .chat.router import router as chat_router

app = FastAPI(title="airGap API (Phase 5)")
init_db()

# --- Startup audit chain verification ---
db = SessionLocal()
try:
    rows = db.query(AuditLog).order_by(AuditLog.id.asc()).all()
    problems = verify_chain(rows)
    if problems:
        print(f"AUDIT CHAIN: {len(problems)} problem(s) detected",
              flush=True)
        for pid, reason in problems[:10]:
            print(f"  row {pid}: {reason}", flush=True)
    else:
        print("AUDIT CHAIN: verified (0 problems)", flush=True)
finally:
    db.close()

MAX_BODY_BYTES = 2 * 1024 * 1024  # 2 MB

# CORS limited to app origin (no "*")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Requested-With"],
)

SECRET = os.environ.get("JWT_SECRET", "dev-secret-change-me")
ALGO = "HS256"


@app.middleware("http")
async def auth_and_security_middleware(request: Request, call_next):
    # --- must_change_password enforcement ---
    path = request.url.path
    if path not in _NO_PASSWORD_CHANGE_REQUIRED:
        # Try to get user from bearer token
        auth = request.headers.get("authorization", "")
        user = None
        if auth.startswith("Bearer "):
            try:
                payload = jwt.decode(auth[7:], SECRET, algorithms=[ALGO])
                if payload.get("typ") == "access":
                    user = payload
            except Exception:
                user = None
        if user and user.get("must_change_password"):
            return Response(
                content='{"code":"password_change_required"}',
                status_code=403,
                media_type="application/json",
            )

    response: Response = await call_next(request)

    # --- Security headers ---
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self'; "
        "style-src 'self' 'unsafe-inline'; "
        "worker-src 'self' blob:; "
        "connect-src 'self'; "
        "img-src 'self' data:; "
        "frame-ancestors 'none'"
    )
    return response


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
app.include_router(workspaces_router)
app.include_router(features_router)
app.include_router(codechat_router)
