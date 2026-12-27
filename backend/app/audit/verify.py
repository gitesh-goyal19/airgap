"""Audit chain verification (read-only). Recomputes every row hash and checks links."""

from backend.app.audit.models import _hash


def verify_chain(rows):
    """Recompute every audit row hash and verify the chain.

    Args:
        rows: iterable of audit row objects with attributes id, user_id, action,
              details, prev_hash, row_hash, ordered by id ascending.

    Returns:
        list of (row_id, reason) problems. reason is "link mismatch" when a row's
        prev_hash != the previous row's row_hash, or "hash mismatch" when the
        recomputed hash != the stored row_hash. Empty list means the chain is valid.
    """
    problems = []
    prev_row_hash = "GENESIS"
    for row in rows:
        expected = _hash(row.prev_hash, row.user_id, row.action, row.details)
        if row.prev_hash != prev_row_hash:
            problems.append((row.id, "link mismatch"))
        if row.row_hash != expected:
            problems.append((row.id, "hash mismatch"))
        prev_row_hash = row.row_hash
    return problems
