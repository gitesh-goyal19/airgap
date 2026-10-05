"""Phase 7: documents + private RAG. Local hashing embed (no downloads);
role filter applied in SQL before the model sees text. pgvector-ready schema."""
from sqlalchemy import Column, Integer, String, Text, DateTime
from datetime import datetime, timezone
from ..db.models import Base
import hashlib, math


class Document(Base):
    __tablename__ = "documents"
    id = Column(Integer, primary_key=True)
    name = Column(String(200), nullable=False)
    allowed_roles = Column(String(200), default="admin,manager,employee")
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class Chunk(Base):
    __tablename__ = "document_chunks"
    id = Column(Integer, primary_key=True)
    document_id = Column(Integer, nullable=False)
    text = Column(Text, nullable=False)
    embedding = Column(Text, nullable=False)  # space-separated floats; pgvector in prod


DIM = 128


def embed(text: str) -> list[float]:
    """Deterministic local embedding (char-trigram hashing). Swap for a real
    embed model via EMBED_MODEL without changing callers."""
    v = [0.0] * DIM
    t = text.lower()
    for i in range(len(t) - 2):
        h = int(hashlib.md5(t[i:i + 3].encode()).hexdigest(), 16)
        v[h % DIM] += 1.0
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / n for x in v]


def cosine(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b))
