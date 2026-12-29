"""Phase 1: models + session. Postgres-ready, SQLite default until Docker lands."""
from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey, Boolean, create_engine, event
from sqlalchemy.orm import declarative_base, sessionmaker
from datetime import datetime, timezone
import os
import sqlite3

Base = declarative_base()

DATABASE_URL = os.environ.get("DATABASE_URL", "sqlite:///./airgap.db")
connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}
engine = create_engine(DATABASE_URL, connect_args=connect_args)
SessionLocal = sessionmaker(bind=engine)


def _sqlite_db_path() -> str:
    """Extract the SQLite file path from DATABASE_URL env var."""
    import os
    url = os.environ.get("DATABASE_URL", "sqlite:///./airgap.db")
    if url.startswith("sqlite:///"):
        return url[len("sqlite:///"):]
    return "./airgap.db"


def _migrate_chat_kind_workspace():
    """Add kind, workspace_id and owner columns to existing chats table (SQLite only).
    Backfills existing rows as 'general'. Safe to call on every app start; ALTER TABLE is
    idempotent if columns already exist."""
    if not DATABASE_URL.startswith("sqlite"):
        return
    db_path = _sqlite_db_path()
    try:
        conn = sqlite3.connect(db_path)
        cursor = conn.cursor()
        # Add kind column (default 'general')
        try:
            cursor.execute(
                "ALTER TABLE chats ADD COLUMN kind TEXT NOT NULL DEFAULT 'general'"
            )
        except sqlite3.OperationalError:
            pass  # column already exists
        # Add workspace_id column (nullable)
        try:
            cursor.execute(
                "ALTER TABLE chats ADD COLUMN workspace_id TEXT"
            )
        except sqlite3.OperationalError:
            pass  # column already exists
        # Add owner column (nullable initially, backfilled below)
        try:
            cursor.execute("ALTER TABLE chats ADD COLUMN owner TEXT")
        except sqlite3.OperationalError:
            pass  # column already exists
        # Backfill owner for pre-existing rows (legacy chats have no owner -> invisible to all)
        cursor.execute(
            "UPDATE chats SET owner = '' WHERE owner IS NULL"
        )
        conn.commit()
        conn.close()
    except Exception:
        pass  # best-effort; never block app startup


def _migrate_users_must_change_password():
    """Add must_change_password column to users table (SQLite only)."""
    if not DATABASE_URL.startswith("sqlite"):
        return
    db_path = _sqlite_db_path()
    try:
        conn = sqlite3.connect(db_path)
        cursor = conn.cursor()
        try:
            cursor.execute(
                "ALTER TABLE users ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT 0"
            )
        except sqlite3.OperationalError:
            pass  # column already exists
        conn.commit()
        conn.close()
    except Exception:
        pass  # best-effort; never block app startup


class Chat(Base):
    __tablename__ = "chats"
    id = Column(Integer, primary_key=True)
    title = Column(String(200), default="New chat")
    owner = Column(String(100), nullable=False, index=True)  # username who created the chat
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    kind = Column(String(20), nullable=False, server_default="general")
    workspace_id = Column(String(100), nullable=True)


class Message(Base):
    __tablename__ = "messages"
    id = Column(Integer, primary_key=True)
    chat_id = Column(Integer, ForeignKey("chats.id"), nullable=False)
    role = Column(String(20), nullable=False)
    content = Column(Text, nullable=False)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class CodeChat(Base):
    __tablename__ = "code_chats"
    id = Column(Integer, primary_key=True)
    owner = Column(String(100), nullable=False)  # username, FK to users.username indirectly
    name = Column(String(200), default="New code chat")
    workspace_id = Column(String(32), nullable=True)  # workspaces.id when bound (per-workspace history)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class CodeMessage(Base):
    __tablename__ = "code_messages"
    id = Column(Integer, primary_key=True)
    code_chat_id = Column(Integer, ForeignKey("code_chats.id"), nullable=False)
    role = Column(String(20), nullable=False)
    content = Column(Text, nullable=False)
    partial = Column(Boolean, nullable=False, default=False)  # True = saved mid-stream (Stop/disconnect)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


def init_db():
    Base.metadata.create_all(bind=engine)
    # Best-effort migrations for SQLite databases that already have tables
    if DATABASE_URL.startswith("sqlite"):
        _migrate_chat_kind_workspace()
        _migrate_code_messages_partial()
        _migrate_users_must_change_password()


def _migrate_code_messages_partial():
    """Stage 4: add partial column to code_messages (table is new this stage).
    Idempotent; safe on every start."""
    if not DATABASE_URL.startswith("sqlite"):
        return
    db_path = _sqlite_db_path()
    try:
        conn = sqlite3.connect(db_path)
        cursor = conn.cursor()
        try:
            cursor.execute(
                "ALTER TABLE code_messages ADD COLUMN partial BOOLEAN NOT NULL DEFAULT 0"
            )
        except sqlite3.OperationalError:
            pass  # column already exists
        try:
            cursor.execute(
                "ALTER TABLE code_chats ADD COLUMN workspace_id VARCHAR(32)"
            )
        except sqlite3.OperationalError:
            pass  # column already exists
        conn.commit()
        conn.close()
    except sqlite3.OperationalError:
        pass  # table does not exist yet


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
