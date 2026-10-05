from fastapi import FastAPI
from .db.models import init_db
from .auth.models import User, Role  # noqa: F401 register tables
from .chat.router import router as chat_router
from .auth.router import router as auth_router

app = FastAPI(title="airGap API (Phase 2)")
init_db()


@app.get("/health")
def health():
    return {"status": "ok", "phase": 2}


app.include_router(auth_router)
app.include_router(chat_router)
