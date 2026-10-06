"""Seed admin/employee. Run: .venv/bin/python scripts/seed.py"""
from backend.app.db.models import SessionLocal, init_db
from backend.app.auth.models import User, Role, user_roles  # noqa: F401 (register tables)
from backend.app.auth.security import hash_pw

SEEDS = [("admin", "admin123", ["admin"]),
         ("employee", "employee123", ["employee"])]


def main():
    init_db()
    db = SessionLocal()
    for name in ("admin", "employee"):
        if not db.query(Role).get(name):
            db.add(Role(name=name))
    db.commit()
    # retire the removed "manager" role and user, if present from older seeds
    mgr = db.query(User).filter(User.username == "manager").first()
    if mgr:
        db.delete(mgr)
        db.commit()
    if db.query(Role).get("manager"):
        db.execute(user_roles.delete().where(user_roles.c.role == "manager"))
        db.query(Role).filter(Role.name == "manager").delete()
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
    print("seeded admin/employee")


if __name__ == "__main__":
    main()
