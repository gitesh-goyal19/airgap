# Architecture

## Overview

airGap is a self-hosted AI agent platform with a Python/FastAPI backend, React/Vite frontend, PostgreSQL database, Ollama/vLLM model server, and Docker sandbox.

## Architecture Diagram

```mermaid
graph TD
    User[User Browser] -->|HTTPS| Caddy[Caddy Reverse Proxy]
    Caddy -->|HTTP| Frontend[Frontend (React/Vite)]
    Caddy -->|HTTP| Backend[Backend (FastAPI)]
    
    Backend -->|HTTP| Ollama[(Ollama/vLLM Model Server)]
    Backend -->|Docker API| Docker[Docker Sandbox]
    Backend -->|SQL| Postgres[(PostgreSQL + pgvector)]
    
    Frontend -->|API Calls| Backend
```

## Components

### Frontend (React + Vite)
- Single-page application
- Pages: Login, Chat, Documents, Sandbox, Approvals, Audit, Users, Code (IDE)
- State management: React hooks + context
- Code editor: Monaco Editor (local, no CDN)

### Backend (FastAPI)
- Authentication: JWT access tokens + HttpOnly refresh cookies
- Chat: SSE streaming with local model
- Agents: Docs, Code, Files with per-user grants
- Approvals: High-risk tool approvals
- Documents: Upload, chunk, embed, search (pgvector)
- Sandbox: Docker container execution
- Audit: Append-only hash-chained log
- Gateway: OpenAI-compatible API

### Database (PostgreSQL + pgvector)
- Users, roles, permissions
- Chats, messages
- Workspaces, files
- Agents, tools, runs, tool calls
- Approvals
- Documents, chunks
- API tokens
- Audit logs

### Model Server (Ollama/vLLM)
- Local model serving
- OpenAI-compatible API

### Sandbox (Docker)
- Isolated container execution
- No network, read-only filesystem
- Non-root, dropped capabilities

## Data Flow

### Chat Flow
1. User sends message via frontend
2. Backend receives message, saves to database
3. Backend streams response from Ollama via SSE
4. Frontend displays streamed response
5. Assistant message saved to database

### Sandbox Run Flow
1. User writes code in editor
2. User clicks Run
3. Backend creates Docker container
4. Code executes in container (no network, read-only FS)
5. Output captured and returned
6. Container removed after run

### Approval Flow
1. User attempts high-risk action
2. Backend creates approval row (awaiting_approval)
3. Manager/admin approves or rejects
4. If approved, action executes; if rejected, run stops

## Security Boundaries

- Frontend ↔ Backend: HTTPS (Caddy reverse proxy)
- Backend → Model: HTTP (local Ollama/vLLM)
- Backend → Sandbox: Docker API (local)
- Backend → Database: SQL (local)
- Sandbox → Outside: None (network_mode=none)
