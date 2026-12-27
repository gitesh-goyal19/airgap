"""Audit chain verification tests — RED on current code.

Every test uses its OWN temp sqlite file with its own engine/sessionmaker
(timeout=30 so failures are forks, not "database is locked"). Never touches
the session test DB or airgap.db.
"""
import json
import os
import sqlite3
import tempfile
import multiprocessing
from threading import Thread

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from backend.app.audit.models import AuditLog, record, _hash
from backend.app.audit.verify import verify_chain


def _make_temp_engine():
    """Fresh temp sqlite file per test, 30s busy timeout."""
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    engine = create_engine(f"sqlite:///{path}", connect_args={"timeout": 30})
    SessionLocal = sessionmaker(bind=engine)
    return engine, SessionLocal, path


def _seed_schema(engine):
    from backend.app.audit.models import Base

    Base.metadata.create_all(bind=engine)


def _make_rows(db, count=20, user="tuser"):
    ids = []
    for i in range(count):
        record(db, user, f"action_{i}", {"seq": i})
        ids.append(db.query(AuditLog.id).order_by(AuditLog.id.desc()).first()[0])
    return ids


def _link_only_ok(db):
    """Old link-only check: prev_hash == previous row_hash, never recomputes."""
    rows = db.query(AuditLog).order_by(AuditLog.id).all()
    prev = "GENESIS"
    for row in rows:
        assert row.prev_hash == prev, f"link broken at row {row.id}"
        prev = row.row_hash
    return True


# ---------------------------------------------------------------------------
# Test 1: 8 threads x 50 record() calls, each thread its own session (RED now)
# ---------------------------------------------------------------------------
def test_concurrent_threads_record():
    engine, SessionLocal, path = _make_temp_engine()
    _seed_schema(engine)
    try:
        errors = []

        def worker():
            db = SessionLocal()
            try:
                for i in range(50):
                    record(db, "tuser", "thread_action", {"i": i})
            except Exception as exc:  # noqa: BLE001
                errors.append(str(exc))
            finally:
                db.close()

        threads = [Thread(target=worker) for _ in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        db = SessionLocal()
        try:
            rows = db.query(AuditLog).order_by(AuditLog.id).all()
            problems = verify_chain(rows)
            fork_count = sum(1 for _, reason in problems if reason == "link mismatch")
            print(f"\n[threads] rows={len(rows)} problems={len(problems)} "
                  f"forks={fork_count} errors={len(errors)}")
            assert len(problems) == 0, f"chain broken: {problems[:5]}"
        finally:
            db.close()
    finally:
        engine.dispose()
        os.unlink(path)


# ---------------------------------------------------------------------------
# Test 2: 4 processes x 50 record() calls on the same temp file (RED now)
# ---------------------------------------------------------------------------
def _process_worker(path, errors_queue):
    from backend.app.audit.models import record as _record
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    engine = create_engine(f"sqlite:///{path}", connect_args={"timeout": 30})
    SessionLocal = sessionmaker(bind=engine)
    db = SessionLocal()
    try:
        for i in range(50):
            try:
                _record(db, "puser", "process_action", {"i": i})
            except Exception as exc:  # noqa: BLE001
                errors_queue.put(str(exc))
    finally:
        db.close()
        engine.dispose()


def test_concurrent_processes_record():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    try:
        from backend.app.audit.models import Base
        engine = create_engine(f"sqlite:///{path}", connect_args={"timeout": 30})
        Base.metadata.create_all(bind=engine)
        engine.dispose()

        errors_queue = multiprocessing.Queue()
        procs = [
            multiprocessing.Process(target=_process_worker, args=(path, errors_queue))
            for _ in range(4)
        ]
        for p in procs:
            p.start()
        for p in procs:
            p.join()

        errors = []
        while not errors_queue.empty():
            errors.append(errors_queue.get())

        engine = create_engine(f"sqlite:///{path}", connect_args={"timeout": 30})
        SessionLocal = sessionmaker(bind=engine)
        db = SessionLocal()
        try:
            rows = db.query(AuditLog).order_by(AuditLog.id).all()
            problems = verify_chain(rows)
            fork_count = sum(1 for _, reason in problems if reason == "link mismatch")
            print(f"\n[processes] rows={len(rows)} problems={len(problems)} "
                  f"forks={fork_count} exceptions={len(errors)}")
            assert len(problems) == 0, f"chain broken: {problems[:5]}"
        finally:
            db.close()
            engine.dispose()
    finally:
        os.unlink(path)


# ---------------------------------------------------------------------------
# Test 3: tamper — clean 20-row chain, edit one middle row via raw SQL
# ---------------------------------------------------------------------------
def test_tamper_detected():
    engine, SessionLocal, path = _make_temp_engine()
    _seed_schema(engine)
    try:
        db = SessionLocal()
        try:
            _make_rows(db, 20)
            rows = db.query(AuditLog).order_by(AuditLog.id).all()
            middle = rows[10]
            middle_id = middle.id
            middle_details = middle.details
            # raw SQL tamper: change details of one middle row
            from sqlalchemy import text
            db.execute(
                text("UPDATE audit_logs SET details = :d WHERE id = :id"),
                {"d": '{"tampered": true}', "id": middle_id},
            )
            db.commit()

            # verify_chain must flag hash mismatch on the tampered row
            rows2 = db.query(AuditLog).order_by(AuditLog.id).all()
            problems = verify_chain(rows2)
            hash_mismatch_rows = [rid for rid, reason in problems if reason == "hash mismatch"]
            assert middle_id in hash_mismatch_rows, (
                f"tampered row {middle_id} not flagged: {problems}"
            )

            # old link-only check must still pass (the gap)
            _link_only_ok(db)
        finally:
            db.close()
    finally:
        engine.dispose()
        os.unlink(path)


# ---------------------------------------------------------------------------
# Test 4: clean chain of 50 sequential rows -> no problems
# ---------------------------------------------------------------------------
def test_clean_chain():
    engine, SessionLocal, path = _make_temp_engine()
    _seed_schema(engine)
    try:
        db = SessionLocal()
        try:
            _make_rows(db, 50)
            rows = db.query(AuditLog).order_by(AuditLog.id).all()
            problems = verify_chain(rows)
            assert problems == [], f"clean chain reported problems: {problems}"
        finally:
            db.close()
    finally:
        engine.dispose()
        os.unlink(path)


# ---------------------------------------------------------------------------
# Test 5a: 8 threads x 50 iterations; each iteration reads BEFORE record().
# On unfixed code this forks (read sees stale last row_hash). RED on current
# code before Fix B v3; GREEN after v3.
# ---------------------------------------------------------------------------
def test_concurrent_read_then_record():
    engine, SessionLocal, path = _make_temp_engine()
    _seed_schema(engine)
    try:
        errors = []

        def worker():
            db = SessionLocal()
            try:
                for i in range(50):
                    # read BEFORE record() — this is the race window on unfixed code
                    db.query(AuditLog).count()
                    record(db, "tuser", "read_then_record", {"i": i})
            except Exception as exc:  # noqa: BLE001
                errors.append(str(exc))
            finally:
                db.close()

        threads = [Thread(target=worker) for _ in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        db = SessionLocal()
        try:
            rows = db.query(AuditLog).order_by(AuditLog.id).all()
            problems = verify_chain(rows)
            fork_count = sum(1 for _, reason in problems if reason == "link mismatch")
            print(f"\n[read-then-record] rows={len(rows)} problems={len(problems)} "
                  f"forks={fork_count} errors={len(errors)}")
            assert len(problems) == 0, f"chain broken: {problems[:5]}"
        finally:
            db.close()
    finally:
        engine.dispose()
        os.unlink(path)


# ---------------------------------------------------------------------------
# Test 5: caller does db.add(...) flushed, then record(). Must not raise and
# produce a valid chain. record() commits the caller's pending add too.
# ---------------------------------------------------------------------------
def test_caller_pending_add_then_record():
    engine, SessionLocal, path = _make_temp_engine()
    _seed_schema(engine)
    try:
        db = SessionLocal()
        try:
            row = AuditLog(user_id="caller", action="caller_action", details="{}",
                           prev_hash="GENESIS",
                           row_hash=_hash("GENESIS", "caller", "caller_action", "{}"))
            db.add(row)
            db.flush()  # caller's pending write, not yet committed
            # record() now commits the caller's pending add too
            record(db, "tuser", "after_caller_add", {"i": 1})
            rows = db.query(AuditLog).order_by(AuditLog.id).all()
            problems = verify_chain(rows)
            assert problems == [], f"chain broken after caller add + record(): {problems}"
            assert any(r.action == "caller_action" for r in rows), \
                "caller's add was not committed by record()"
        finally:
            db.close()
    finally:
        engine.dispose()
        os.unlink(path)
