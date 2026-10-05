# Resume Project PRD (Plain-Language Edition)

**Project (working name):** RefineryLens, a private AI workbench that proves it is safe **Goal:** a portfolio project that shows measured engineering, not just "I connected an AI to a chat box" **Written for:** a B.Tech CSE student who knows React, JavaScript, Python, FastAPI, SQL/PostgreSQL, Docker basics

> Honesty note: hardware numbers and tool choices below are rules of thumb. Test them on your own machine before trusting them. Anything I am unsure about is marked **(verify)**.

---

## 1. What are you building? (the idea in simple words)

Imagine a company that cannot send its secret documents to ChatGPT. You build a **private AI assistant that runs only on their own computer**. It does three things most student projects skip:

1. **Shows proof for every answer.** Click an answer and the exact spot in the source page lights up.
2. **Proves nothing leaked.** A log and a network test show the AI never contacted the internet.
3. **Is tested by attacks.** You write attacks (like a poisoned PDF) and show how many your system blocked.

Everything else (chat window, file upload) is normal. These three things are your difference-maker.

## 2. Who is it for, and why does a recruiter care?

- **Imaginary user:** an engineer who searches manuals and reports all day, and a security person who must approve any AI tool.
- **Recruiter takeaway:** you can build full-stack systems, handle security, and *measure* quality. Numbers on a resume ("blocked 90 of 100 attacks", "citation precision 0.88") beat adjectives.

## 3. Key words you need to know (read this once)

| Word | Simple meaning |
| --- | --- |
| **Frontend** | The part the user sees and clicks (web page) |
| **Backend** | The hidden program that does the work and talks to the database |
| **API** | A set of doors the frontend knocks on to ask the backend for things |
| **Database** | Organised storage that survives restarts |
| **LLM** | A text AI model (answers questions, writes text) |
| **VLM** | An AI model that can also look at images |
| **Open-weight model** | A model whose files you can download and run yourself |
| **Inference** | Running the model to get an answer |
| **RAG** | "Look up relevant pieces of documents first, then let the AI answer using them" |
| **Embedding** | A list of numbers that captures a text's meaning, so similar texts can be found by math |
| **Vector database** | Storage that finds "similar meaning" texts using embeddings |
| **OCR** | Software that reads text from a scanned image |
| **Agent** | An AI that can plan steps and use tools (search, calculator, run code) |
| **Sandbox** | A locked room where risky code runs, with no access to anything important |
| **Container (Docker)** | A neat sealed box holding a program and everything it needs |
| **Egress** | Data leaving your system toward the outside world |
| **Audit log** | A diary of everything the system did |
| **Prompt injection** | Hidden instructions in a document that trick the AI |
| **Golden set** | A list of questions with known correct answers, used to grade your system |

## 4. Scope: what is IN and what is OUT

**In (must build)**

- Upload documents (PDF, Word, Excel, images, scans)
- Ask questions; get answers with clickable proof
- Agent that can plan steps and run a safe calculator/code tool
- Login and permissions (who can see which documents)
- Audit log and network lock-down
- Attack test suite and accuracy test suite with reports

**Out (do NOT build now, to avoid never finishing)**

- Fine-tuning your own models
- Connecting to company systems (SAP, email, etc.)
- Mobile app
- Reading engineering drawing structure fully (research-level)

## 5. Languages and why

| Language | Where | Why (simple) |
| --- | --- | --- |
| **Python** | Backend, AI, tests | AI libraries live here; you already know it |
| **TypeScript** (JavaScript with types) | Frontend | Catches mistakes before running; React works with it. If TS feels heavy, plain JavaScript is acceptable |
| **SQL** | Database queries | You already know it |
| **Bash/shell** | Scripts, network tests | Needed to run Docker and capture network traffic |
| **YAML** | Config files | Docker and settings files use it |

You do not need Rust, C++, or Go for this project.

## 6. Frontend: what screens exist

Tools: **React + Vite + TypeScript**, **Tailwind CSS** (quick styling), **PDF.js** (shows PDF pages in the browser so you can draw highlight rectangles over them).

Screens:

1. **Login page.**
2. **Documents page.** Upload files, see status (uploading, reading, ready, failed).
3. **Chat/Task page.** Ask a question; shows the AI's plan, tool steps, and the answer.
4. **Source viewer (split screen).** Answer on the left; the source page on the right with the proof highlighted.
5. **Audit and Egress page.** Shows the activity log, blocked connections, and a "nothing left the network" status.
6. **Evaluation page (admin).** Tables of accuracy scores and attack-test results.
7. **Admin page.** Users, permissions, which AI models are active.

Keep the design plain. Clarity matters more than pretty.

## 7. Backend: the parts and what each does

Tool: **FastAPI (Python)**. It runs these services:

1. **API service.** The front door. Checks who you are, applies permissions, answers the frontend.
2. **Ingestion worker.** Takes an uploaded file, extracts text, saves the *position* of each piece on the page (needed for highlights), splits it into chunks, makes embeddings, stores them.
3. **Retrieval service.** Given a question, finds the best chunks using both keyword search and meaning search, then re-sorts them with a small ranking model.
4. **Agent orchestrator.** The "brain loop": reads the question, makes a plan, picks tools, calls the AI model, collects results, writes the answer with citations.
5. **Model server.** Runs the AI models locally (see section 9).
6. **Sandbox runner.** Runs any AI-written code inside a locked container.
7. **Policy engine.** A simple rules checker: "Is this user allowed to read this document? Is this tool call allowed?"
8. **Audit ledger.** Writes a tamper-evident diary of everything.

Libraries to know (all free): **FastAPI, Pydantic** (data checking), **SQLAlchemy** (database access from Python), **PyMuPDF** (reads PDFs including text positions), **Tesseract or PaddleOCR** (reads scans) **(verify which works better on your files)**, **sentence-transformers** (embeddings), **pytest** (tests), **cryptography or PyNaCl** (signing log entries).

## 8. Database: what type and why

**Use PostgreSQL with the pgvector extension.** One database does three jobs:

| Job | How |
| --- | --- |
| Normal data (users, documents, permissions) | Regular tables |
| Meaning search | pgvector stores embeddings |
| Keyword search | Postgres built-in full-text search |
| Audit log | An append-only table where each row includes the hash of the previous row |

Why one database: fewer moving parts, you already know SQL, and it is easy to back up. A separate vector database (Qdrant, Milvus) is optional later; do not start there.

**Files** (the original PDFs/scans) go in a folder on disk (or MinIO, a local file store, if you want it neater). The database stores the file path and details.

**Hash-chain audit log in one line:** each log entry stores a fingerprint of itself plus the previous entry's fingerprint. If anyone edits or deletes an old entry, the chain breaks and you can detect it. Sign the latest fingerprint with a key to prove it is yours.

Optional: **Redis** for a job queue so uploads process in the background. Skip it at first; a simple queue table in Postgres works.

## 9. AI models: what you run and how

- **Text model (LLM):** an open-weight model in the "7–8 billion parameters" size class to start. **Pick one with a license that allows your use (verify).**
- **Vision model (VLM):** a small open-weight vision-language model for images and scans. Quality on engineering drawings is unproven; test early.
- **Embedding model:** a small one; runs fine on CPU.
- **Running them:** **Ollama** is the easiest to start. **vLLM** is faster for many users but needs Linux and a good NVIDIA GPU. Start with Ollama.
- **Design rule:** hide the model behind one interface in your code, so swapping models is a config change, not a rewrite. Your accuracy test then compares models fairly.

## 10. Hardware requirements (honest version)

**Rule of thumb (verify with your model):** a 7–8B model compressed to 4-bit needs roughly 5–6 GB of GPU memory (VRAM) just for the model, plus extra for conversation length. A vision model on top needs more.

| Setup | What you can do |
| --- | --- |
| **No GPU, 16 GB RAM** | Run tiny models slowly. Fine for building the pipeline, tests and UI. Not fun for demos |
| **GPU with 8 GB VRAM** | One small model at a time; slower swaps |
| **GPU with 12–16 GB VRAM** | Comfortable: LLM + embeddings, VLM swapped in as needed |
| **24 GB+ VRAM** | Run LLM and VLM together, test larger models |
| **No GPU but want one** | Rent a cloud GPU by the hour **only for experiments**. Remember: your final claim is "runs fully local", so demo on local hardware or a machine with no internet |

Other needs: **32 GB RAM is comfortable**, **100+ GB free SSD** (models are several GB each), **Linux or Windows with WSL2**, **Docker**.

Tell me your actual GPU and RAM and I will suggest exact model sizes.

## 11. Security design in simple terms

1. **Lock the network.** Put all services on a Docker network marked internal (no route to the internet). Only allow the specific connections you list.
2. **Run code in a sandbox.** Container with: no network, read-only files, limited memory and CPU, time limit, no admin rights.
3. **Never trust document text.** Treat text inside documents as data, not instructions. Tool calls the model asks for are checked by the policy engine, not obeyed blindly.
4. **Permissions at search time.** Filter retrieval by what the user may see *before* the AI ever receives the text.
5. **Log everything.** Every model call, tool call, file read, and blocked attempt.

## 12. Evidence suite (your difference-maker)

**A. Attack tests (red-team)**

- 40–100 scripted attacks in folders by type: hidden-instruction PDFs, permission tricks, sandbox escapes, data-sneaking attempts, resource abuse.
- A runner sends each, checks the result automatically, and creates a report: blocked / not blocked, per category.
- Keep failures visible and show your fixes.

**B. Network proof**

- Run a full workflow (upload, ask, agent task) while recording network traffic on the machine.
- Test passes only if zero packets reach outside addresses. Check cold start too (some libraries try to download things or "phone home").

**C. Accuracy tests (golden set)**

- 100–150 questions with correct answers and the correct source locations. Include unanswerable questions.
- Scores: correct answer rate, **citation precision** (cited sources really support the claim), **citation recall** (needed sources were cited), **abstention** (says "I can't find it" when it should), and speed.
- One command runs all and prints a comparison table between models/settings.
- Keep a hidden test split you never tune on.

## 13. Test data (documents)

You will not have real refinery data. Use:

- Public standards, manuals and technical documents (**check each license**)
- Documents you generate yourself (inspection reports, SOPs, maintenance logs, scanned by printing and photographing a few)
- A handful of drawings from public sources for the vision test

Be upfront in the README that data is public/synthetic.

## 14. Build plan: your next moves

| When | Do this | Done when |
| --- | --- | --- |
| **Days 1–2** | Check hardware. Install Docker, Ollama, Python env. Test a vision model on \~20 drawings | You know if drawing-reading is viable |
| **Week 1** | Basic pipeline: upload PDF, extract text with positions, store, retrieve, answer with a citation. Create golden set v1 (30 questions) | First cited answer with a highlight |
| **Week 2** | React UI: login, documents, chat, source viewer. Permissions. Evaluation script v1 | Two users with different access work correctly |
| **Week 3** | Agent loop and sandbox. First 20 attack tests | Tool call blocked and logged correctly |
| **Week 4** | Locked network, hash-chained audit log, network capture test | Zero-outbound test passes |
| **Week 5** | Grow test sets, compare 2–3 models, fix what fails | Before/after table exists |
| **Week 6** | README, architecture diagram, 2-minute demo video, reproducible `make test` command | A stranger can reproduce your numbers |

Adjust the pace to your college schedule; the order matters more than the dates.

## 15. How to know it is "done" (success measures)

- Every answer has a clickable source highlight (for text/tables)
- Attack suite report with per-category results and honest failures
- Network test passes; log chain verification command works
- Golden-set report comparing at least two models
- One-command setup with Docker Compose; README with reproduction steps
- You can explain every part in an interview, including limits

## 16. Risks and simple fixes

| Risk | Fix |
| --- | --- |
| Vision model misreads drawings | Limit claims to text and tables; show "low confidence, here is the raw region" for drawings |
| GPU too small | Use smaller/compressed models; test fewer things at once |
| Project becomes a skin over Open WebUI | Build your own sandbox, policy engine, audit log and tests |
| Scope grows forever | Re-read section 4; cut features before cutting tests |
| Slow answers | Use shorter context, smaller model, cache embeddings |
| Overclaiming | Say "blocked N of M known attacks", never "secure" |

## 17. Resume and portfolio output

- **GitHub repo** with clean README, diagram, and reproducible commands
- **Demo video** (2 minutes): upload, cited answer, attack blocked, network proof
- **Short write-up** (blog or README section): design choices, what failed, numbers
- **Resume bullets** written from your *real measured* results, for example: "Built a local-only agent runtime; blocked X of Y scripted attacks; citation precision Z on a N-question golden set"

## 18. Open questions to settle first

1. What GPU and RAM do you have?
2. Windows, Linux, or Mac? (affects Docker network testing and vLLM)
3. Which job roles are you aiming for? (security-leaning, backend, applied AI?)
4. How many hours per week can you give this?