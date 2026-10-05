from fastapi import FastAPI
from .db.models import init_db
from .chat.router import router as chat_router

app = FastAPI(title="airGap API (Phase 1)")
init_db()


@app.get("/health")
def health():
    return {"status": "ok", "phase": 1}


app.include_router(chat_router)
