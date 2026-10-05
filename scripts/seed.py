"""Seed admin/manager/employee. Run: .venv/bin/python scripts/seed.py"""
from backend.app.db.models import SessionLocal, init_db
from backend.app.auth.models import User, Role  # noqa: F401 (register tables)
from backend.app.auth.security import hash_pw

SEEDS = [("admin", "admin123", ["admin"]),
         ("manager", "manager123", ["manager"]),
         ("employee", "employee123", ["employee"])]


def main():
    init_db()
    db = SessionLocal()
    for name in ("admin", "manager", "employee"):
        if not db.query(Role).get(name):
            db.add(Role(name=name))
    db.commit()
    for username, pw, roles in SEEDS:
        u = db.query(User).filter(User.username == username).first()
        if not u:
            u = User(username=username, password_hash=hash_pw(pw))
            db.add(u)
            db.commit()
            db.refresh(u)
        u.roles = [db.query(Role).get(r) for r in roles]
        db.commit()
    db.close()
    print("seeded admin/manager/employee")


if __name__ == "__main__":
    main()
