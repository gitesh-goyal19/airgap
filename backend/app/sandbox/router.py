from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session
from ..db.models import get_db
from ..auth.security import current_user
from ..audit.models import record
from .run_code import run_code

router = APIRouter()


class RunIn(BaseModel):
    code: str
    timeout_s: int = 10


@router.post("/sandbox/run")
def sandbox_run(body: RunIn, user: dict = Depends(current_user),
                db: Session = Depends(get_db)):
    timeout = max(1, min(body.timeout_s, 30))
    res = run_code(body.code, timeout)
    record(db, user["sub"], "sandbox_run",
           {"timed_out": res["timed_out"], "exit_code": res["exit_code"],
            "backend": res.get("backend", "?")})
    return res
