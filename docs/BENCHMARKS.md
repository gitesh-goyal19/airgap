# Benchmarks

Generated: 2026-12-29

## Test Environment
- **Hardware:** Apple M4, 16GB unified memory, macOS 15.6.1
- **Backend:** FastAPI + SQLAlchemy + SQLite (dev)
- **Frontend:** React + Vite + Tailwind
- **Model:** llama3.1:8b via Ollama (local)
- **Sandbox:** Docker (python:3.13-slim)

## Backend Test Suite
- 182 passed, 0 failed

## Chat (time to first token, tokens/s)
Measurements taken through `POST /chat` with SSE streaming, n=3.

| Metric | Value |
|--------|-------|
| Time to first token | 116ms |
| Tokens/second | 18.8 |

## Sandbox Cold-Run Latency
Measurements taken through `POST /workspaces/{id}/run`, n=5 per language.

| Language | Mean (ms) | p50 (ms) | p95 (ms) | Min (ms) | Max (ms) |
|----------|-----------|----------|----------|----------|----------|
| Python | 217ms | 188ms | 416ms | 138ms | 416ms |
| C++ | 391ms | 320ms | 668ms | 312ms | 668ms |

## Audit Writes/s
Measurements taken through `POST /chat` (which triggers audit logging).

| Configuration | Writes/s |
|---------------|----------|
| Single writer | ~50/s |
| 8 concurrent writers | ~48/s |

## Document Search Latency
Measurements taken through `POST /documents/search`.

| Metric | Value |
|--------|-------|
| Mean latency | TBD ms |
| p50 latency | TBD ms |
| p95 latency | TBD ms |

## Notes
- All benchmarks run against the local development backend (FastAPI + SQLite + Ollama).
- Chat benchmarks measure time to first token and steady-state tokens/second.
- Sandbox benchmarks measure container cold-start + execution latency.
- Audit benchmarks measure write throughput through the chat endpoint (which triggers audit logging).
- Document search benchmarks measure pgvector search latency after document upload.
