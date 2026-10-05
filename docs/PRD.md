# airGap: Product Requirements Document (PRD)

*A PRD says what you are building, for whom, and how you will know it works. Terms in **bold** are explained in the glossary at the end.*

## 1. One-line summary

airGap is a self-hosted platform where a company's employees use AI agents on the company's own hardware, with **permissions, sandboxing, approvals, and a full audit trail**, and with no data leaving the building.

**Problem:** companies want AI agents but can't paste confidential data into cloud AI. Personal tools (like Odysseus) give a private chat, but not the *control and proof* a company needs.

**Not building:** our own AI model, or our own agent "brain". We wire up existing open-source pieces and build the **governance layer** around them.

## 2. Users

| Role | Can do |
| --- | --- |
| **Admin** | Manage users, roles, models, agents, tools; view all audit logs; turn cloud models on or off |
| **Manager** | Use agents; approve risky actions from their team |
| **Employee** | Use only the agents and documents their role allows |

## 3. Scope

**MVP (build this):** the 5 core features below, one local model, 2 to 3 simple agents, web UI.

**Later (roadmap only):** router/orchestrator, SSO, desktop wrapper, optional cloud-model mode, encrypted storage, multi-server.

## 4. Core features and "done" criteria

1. **Login and roles (RBAC).** Done when: an employee gets "403 Forbidden" calling an admin endpoint, and sees only permitted agents.
2. **Local-only mode.** Done when: with the setting on, any attempt to call an outside address fails, and the app works with Wi-Fi off.
3. **Sandboxed code execution.** Done when: agent-written code runs in a throwaway container with no network, memory/CPU/time limits, and cannot read host files.
4. **Approval for risky actions.** Done when: a risky tool call pauses as "pending" until a manager clicks approve or reject, and both outcomes are logged.
5. **Audit log + viewer.** Done when: every login, prompt, tool call, approval, and permission change appears in a searchable, filterable page, and rows cannot be edited or deleted by the app.

**Supporting features:** chat with streaming replies, agent list, document upload with **RAG**, admin "Models" page.

## 4a. Starter agents (keep it to 3)

- **Docs agent:** answers from uploaded documents (RAG). Low risk.
- **Code agent:** writes and runs Python in the sandbox. Medium risk.
- **Files agent:** can write or delete files in a workspace folder. High risk, so it needs approval.

## 5. Architecture

```
Browser (React) --HTTPS--> Reverse proxy --> FastAPI backend
                                              |-- PostgreSQL (+ pgvector): users, roles, chats, docs, audit_logs
                                              |-- Agent runner (framework + tools)
                                              |-- Sandbox containers (no network)
                                              '-- LLM server (Ollama or vLLM) -> local model
```

| Layer | Choice | Why |
| --- | --- | --- |
| Frontend | React + Vite + Tailwind | You already know React |
| Backend | FastAPI (Python) | You know it; async and streaming support |
| Database | PostgreSQL + pgvector | One database for normal data and vector search |
| Model server | Ollama (laptop), vLLM optional (NVIDIA GPU server) | Both expose an OpenAI-style API, so the backend code stays the same |
| Agents | One existing framework (e.g. PydanticAI or LangGraph) | Don't hand-build agent logic |
| Sandbox | Docker containers via the Docker SDK | Simple and well understood |
| Packaging | Docker Compose | One command to start everything |

**Models:** start with a small one (about 8B parameters, **quantized**), e.g. Qwen3 8B or Llama 3.1 8B. **Check that the model supports tool calling** in Ollama, because not all do.

## 6. How the server works

A "server" is just *a computer that runs your backend and waits for requests*. It is a role, not special hardware. Your laptop can play both server and client.

### Mode A: single laptop (your development setup)

You are both server and employee. Open `http://localhost:3000`.

- **Ollama:** install it natively on macOS so it uses the Apple GPU (Docker on Mac cannot use the GPU).
- **PostgreSQL:** run in Docker.
- **Backend and frontend:** run natively (`uvicorn`, `npm run dev`) during development. This avoids Docker-to-host networking problems and lets the backend start sandbox containers easily.
- **Sandbox:** each task starts a short-lived container. Core flags: `--network none --memory 512m --cpus 1 --pids-limit 100 --read-only --cap-drop ALL --security-opt no-new-privileges --user 1000`, plus a timeout enforced by your code.
- **Test the offline claim:** turn Wi-Fi off and run the full demo.
- **Pretend to be a company:** from a phone or second laptop on the same Wi-Fi, open `http://<your-laptop-IP>:3000`. Use this for demos only (plain HTTP, no real security).

### Mode B: company (one server, many laptops)

```
Laptop 1 ┐
Laptop 2 ├-- office network or VPN --> https://airgap.company.local --> SERVER
Laptop N ┘                                  (runs everything in Docker Compose)
```

- **Server hardware:** a Linux machine (ideal: NVIDIA GPU, 32 GB+ RAM) or a Mac with lots of unified memory. Employees need nothing but a browser.
- **Start it:** `docker compose up -d` runs reverse proxy, backend, database, model server, and sandbox runner.
- **Address:** the IT team gives the server an internal name (internal DNS), e.g. `airgap.company.local`.
- **HTTPS:** a reverse proxy (e.g. Caddy) with a certificate from the company's internal certificate authority.
- **Network lockdown:** services sit on a Docker network marked `internal: true` (no route outside). Only the reverse proxy is exposed to the office network.
- **Models:** download once on the server, or carry model files in on a USB drive for fully air-gapped sites, and place them in the model volume.
- **Many users at once:** Ollama queues requests. For heavy use on NVIDIA GPUs, vLLM handles concurrency better.
- **Backups:** nightly database dump plus the models/uploads volumes.

**Important caution:** a backend that controls Docker can effectively control the whole server. In company mode, put sandbox launching in a small separate "runner" service with minimal permissions rather than giving the main backend broad Docker access.

## 7. Security design

- Passwords hashed (argon2 or bcrypt); short-lived **JWT** tokens; role check on every endpoint.
- API keys (if cloud mode is ever added) stored encrypted server-side, visible to admins only, never sent to the browser.
- Audit table is **append-only**: the app's database user gets INSERT and SELECT only. Optional: each row stores a hash of the previous row, so tampering is detectable.
- Documents are filtered by the user's role *before* the model sees them.
- Retrieved documents are untrusted: they can contain **prompt injection**, so tools still go through permissions and approvals.
- No external scripts, fonts, or analytics in the frontend.

## 8. Data model (tables)

`users`, `roles`, `user_roles`, `agents`, `agent_permissions`, `tools`, `documents`, `document_chunks` (with vector column), `chats`, `messages`, `runs`, `tool_calls`, `approvals` (pending/approved/rejected), `audit_logs` (time, user, action, details, optional prev_hash).

## 9. Build or research? Verdict

**Do a short research spike (3 to 4 days), then build.** The idea is already clear, so don't research for weeks. Answer only the questions that could break the plan:

1. **Tool calling test (1 day):** does your chosen model reliably call tools through Ollama? If not, try another model.
2. **Competitor scan (1 day):** read Odysseus's Security and Agent Security pages and Open WebUI's roles/permissions docs. Write down what they already do and what they don't.
3. **Sandbox prototype (1 day):** run a script in a locked-down container and confirm: no network, timeout works, host files unreadable.
4. **Network test (half day):** confirm an `internal: true` Docker network blocks outbound traffic.
5. **Decide the agent framework** and write a half-page note on why.

If 1 or 3 fail badly, change the plan before writing the app.

## 10. Workflow and milestones

| Phase | Goal | Deliverable |
| --- | --- | --- |
| 0. Spike | Answer the research questions | 1-page findings |
| 1. Chat | FastAPI + Ollama streaming + React chat | Working local chat |
| 2. Auth | Login, JWT, roles, protected endpoints | Admin vs employee demo |
| 3. Audit | `audit_logs` + viewer page | Every action logged |
| 4. Agents + sandbox | 2 to 3 agents, tools, sandbox runner | Code agent runs safely |
| 5. Approvals | Pending/approve/reject flow | Risky action blocked until approved |
| 6. Documents | Upload, embeddings, RAG with role filtering | Docs agent works |
| 7. Air-gap packaging | Docker Compose, internal network, offline test, README, demo video | One-command install |
| 8. Optional | Router agent, desktop wrapper | Extras |

Work rule: finish one phase, commit to GitHub, record a 30-second clip. Don't start the next phase with the last one half-broken.

## 11. Risks

| Risk | Plan |
| --- | --- |
| Small model is unreliable at tool use | Few tools, clear descriptions, validate outputs in code, test a few models |
| Scope grows | MVP is the 5 features only |
| Docker control is a security risk | Separate sandbox runner; never give agents the Docker socket |
| Docker on Mac can't use the GPU | Ollama native on Mac; containerized Ollama on Linux |
| Licensing | Check each model's license; avoid copying AGPL code from other projects |

## 12. Resume wording (when built)

> **airGap: Self-hosted Agentic AI Platform** | *FastAPI, React, PostgreSQL/pgvector, Docker, Ollama*
> 
> - Built an offline-capable AI agent platform with role-based access control, human approval for risky actions, and an append-only audit log.
> - Isolated agent-generated code in network-disabled, resource-limited Docker sandboxes.
> - Implemented private RAG with role-filtered document retrieval; packaged as a one-command Docker Compose install.

Add real numbers only after you measure them.

## 13. Glossary (learn these first)

- **Air-gapped:** a system with no connection to the internet or outside networks.
- **On-prem (on-premises):** software running on the customer's own hardware, not a vendor's cloud.
- **LLM:** a large language model, the AI that generates text.
- **Inference:** running a trained model to get answers (as opposed to training it).
- **Quantization:** shrinking a model (e.g. to 4-bit numbers) so it fits in less memory, with a small quality loss. "Q4" means 4-bit.
- **Unified memory / VRAM:** the memory the model lives in. Macs share one pool between CPU and GPU; PCs use separate GPU memory (VRAM).
- **Container / image:** an image is a packaged blueprint of an app; a container is a running copy of it, isolated from the rest of the machine.
- **Volume:** storage that survives when a container is deleted (used for models and the database).
- **Docker Compose:** a file describing several containers that start together.
- **Reverse proxy:** the front door server that receives browser requests, adds HTTPS, and forwards them to the right service.
- **TLS / HTTPS:** encryption between the browser and server. An **internal CA** is a company-run authority that issues certificates for internal addresses.
- **API / REST endpoint:** a URL your code can call to ask the backend to do something, e.g. `POST /chat`.
- **Streaming (SSE):** sending the reply piece by piece so text appears as it is generated.
- **JWT:** a signed token proving who you are after login, sent with each request.
- **RBAC:** role-based access control; permissions come from your role, not your name.
- **SSO:** single sign-on; log in with the company account instead of a new password.
- **Sandbox:** a locked-down area where untrusted code can run without harming the host.
- **Egress:** traffic leaving your system toward the outside. "Block egress" means no outbound connections.
- **Embedding:** a list of numbers representing the meaning of text, so similar texts are close together.
- **Vector database / pgvector:** storage that finds the closest embeddings quickly; pgvector adds this to PostgreSQL.
- **RAG:** retrieval-augmented generation. Find relevant document pieces first, then give them to the model so it answers from your data.
- **Tool calling:** the model asks your code to run a function (search files, run code) and receives the result.
- **Agent:** an LLM in a loop that can use tools to complete a task.
- **Orchestrator / router:** an agent or piece of code that picks which agent handles a request.
- **Prompt injection:** hidden instructions inside content (a document, a web page) that try to hijack the model.
- **Audit log:** a permanent record of who did what, and when.
- **Append-only:** data can be added but never edited or deleted.
- **MCP:** Model Context Protocol, a standard way for agents to connect to tools and data sources.
- **Air-gap mode (airGap's setting):** an admin switch that blocks cloud models and all outside traffic.