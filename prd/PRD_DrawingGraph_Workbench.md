# PRD: DrawingGraph Workbench (working name)

**Direction:** SIH26117, Sovereign On-Premise Agentic AI Workbench, built as a *vertical wedge*: evidence-grounded intelligence over confidential engineering drawings and records, with governed agent execution.
**Status:** Pre-validation draft. Everything marked *(assumed)* or *(hypothesis)* must be validated before development.
**Basis:** Research scan of ~9 searches (Oct 2026). The generic on-prem workbench category is crowded (at least 14 platform-level products found), so this PRD deliberately does not compete on the platform.

---

## 1. Product Overview

A self-hosted AI workbench that lets plant engineers ask questions across scanned drawings (P&IDs, datasheets, inspection reports) and internal records, and returns answers that point to the exact drawing region and record they came from. Agent actions (calculations, code, document generation) run in an isolated sandbox with no network egress, and every step is logged for replay.

**One-line value proposition:** Ask questions across confidential drawings and records on your own hardware, with every answer traced to its source and every action sandboxed.

## 2. Problem Statement

Industrial knowledge is locked in scanned drawings and unstructured records. Engineers cross-reference them manually. Sending these files to public AI services is not allowed, and generic private RAG tools treat drawings as flat images or text, so they cannot reliably answer questions that depend on symbols, line connectivity and tags.

## 3. Target Users

- **Primary:** Maintenance and inspection engineers at process plants.
- **Secondary:** IT/security reviewers who must approve the system; plant managers who consume reports.
- **Buyer (hypothesis):** Plant IT or digital-transformation head at a regulated Indian industrial organization.

## 4. User Personas *(assumed, not interview-based)*

1. **Inspection Engineer.** Needs the inspection history and design limits for a specific line or valve. Distrusts unsourced answers.
2. **Security/IT Reviewer.** Needs evidence that data never leaves the network and that agents cannot run arbitrary actions.
3. **Reliability Manager.** Wants summaries and reports generated from records without manual compilation.

## 5. Jobs To Be Done

- When I need data about an asset, help me find the correct drawing region and linked records so I don't search manually.
- When I get an AI answer, let me verify it against the source in seconds so I can trust it.
- When AI runs calculations or code, let me confirm it stayed inside approved boundaries.

## 6. User Pain Points *(hypotheses until interviews)*

- Time spent cross-referencing drawings, tag lists and inspection reports.
- Scanned and legacy drawings are not searchable.
- Fluent but unsourced AI answers are unusable in safety-relevant work.
- Security teams cannot approve tools whose data flow they cannot inspect.

## 7. Existing Alternatives

Manual search; generic private RAG (Open WebUI, Onyx, AnythingLLM); commercial on-prem agent platforms (e.g. Cohere North); integrator-built solutions; internal assembly of Ollama/vLLM + vector DB + sandbox.

## 8. Competitive Landscape

See research report. Summary: platform layer is crowded; none of the sources I reviewed described drawing-aware reasoning as a feature of the generic platforms (Likely gap; not verified per product docs).

## 9. Market Gap

| Gap | Class |
|---|---|
| Drawing-aware retrieval (symbols, tags, connectivity) in private workbenches | Likely |
| Deterministic validation plus human review instead of free-form agents | Likely |
| Verifiable egress evidence as a product feature | Hypothesis |
| Integrated agent policy and audit in one workbench | Hypothesis |

## 10. Product Opportunity

A narrow vertical wedge inside a commoditized category. Realistic outcome: strong portfolio/SIH product and possibly a pilot, not a proven startup.

## 11. Value Proposition

Trustworthy, source-grounded answers over drawings, with provable containment.

## 12. Product Differentiation

1. Drawing-grounded provenance (answer to region to record).
2. Deterministic validators on extracted values and calculations.
3. Governed sandboxed execution with replayable audit.
4. Published evaluation versus an off-the-shelf baseline.

## 13. Unique Selling Proposition

"Every answer clickable back to the drawing region it came from."

## 14. Core User Journey

1. Admin deploys the stack on a local GPU server.
2. Engineer uploads drawings and records.
3. System extracts text, tags and structure, links tags to records.
4. Engineer asks a question in natural language.
5. System retrieves, reasons (optionally using sandboxed tools), validates, and answers with citations.
6. Engineer clicks a citation to see the highlighted drawing region.
7. Reviewer exports the audit log of the session.

## 15. Functional Requirements

Priority: P0 essential, P1 important, P2 optional.

| ID | Requirement | User | Priority | Reason | Acceptance criteria |
|---|---|---|---|---|---|
| F1 | Ingest PDF, scanned PDF, images, spreadsheets, text | Engineer | P0 | Core input | ≥95% of test corpus files ingested without manual fix |
| F2 | OCR and layout analysis (title block, tables, notes) | System | P0 | Foundation for retrieval | Title-block fields extracted; measured on test set |
| F3 | Hybrid retrieval (semantic plus keyword/tag) | Engineer | P0 | Tags are exact-match heavy | Tag lookup recall measured and reported |
| F4 | Cited answers linking to page and region | Engineer | P0 | Trust | Every factual claim links to a source; spot-check passes |
| F5 | Tag extraction and tag-to-record linking | Engineer | P0 | Wedge | Precision/recall reported on gold set |
| F6 | Source viewer highlighting cited region | Engineer | P0 | Verification | Click-through works for all citations |
| F7 | Sandboxed tool execution (calc, Python, document generation) | Engineer | P0 | PS requirement | Network egress blocked; automated test proves it |
| F8 | Step-level audit log (prompt, retrieval, tool calls, outputs) | Reviewer | P0 | Traceability | A run can be replayed from the log |
| F9 | Multi-model support and routing (text vs vision) | System | P1 | PS requirement | Router chooses per task type; configurable |
| F10 | Deterministic validators (units, tag existence, value ranges) | Engineer | P1 | Reduces errors | Violations flagged in the answer |
| F11 | Auth, RBAC, per-collection access control | Admin | P1 | Basic security | Role tests pass; no cross-role leakage in tests |
| F12 | Evaluation dashboard (workbench vs baseline) | Builder | P1 | Proof of value | Reproducible report from one command |
| F13 | Egress evidence report (network deny rules and test results) | Reviewer | P1 | Hypothesis gap | Report generated automatically |
| F14 | Report/document generation from answers | Manager | P2 | Convenience | Output opens in standard tools |
| F15 | Basic drawing connectivity graph (equipment to lines) | Engineer | P2 | Advanced wedge | Evaluated on a small hand-labelled set |

## 16. Non-Functional Requirements

- **Performance:** interactive answers; set latency targets after measuring on the target GPU (not assumed).
- **Scalability:** single server, single team; horizontal scale out of scope.
- **Reliability:** graceful degradation if the vision model is unavailable (text-only fallback with a visible notice).
- **Privacy:** no outbound calls in operation; offline install path.
- **Security:** sandbox isolation (container with user-space kernel or microVM), least-privilege tools, secrets not exposed to the model.
- **Observability:** structured logs, per-step timings, error tracking, all local.
- **Maintainability:** containerized services, model-agnostic interface, documented configuration.

## 17. AI/ML Requirements

- **Models:** open-weight vision-language model for pages and images, a text model for reasoning, an embedding model; licence checked before use.
- **Inference:** locally served; model choice driven by measured accuracy on the gold set.
- **Evaluation:** gold Q&A set built from the test corpus; metrics are answer correctness, citation correctness, tag extraction precision/recall, refusal correctness.
- **Accuracy targets:** set *after* the baseline run (no invented targets). Success means a clear, measured improvement over the baseline.
- **Latency:** report p50/p95 on target hardware.
- **Fallback:** if retrieval confidence is low, say so and show candidate sources instead of guessing.
- **Hallucination handling:** claims without a supporting source are flagged or withheld.
- **Explainability:** visible retrieved sources, tool calls and validator results.

## 18. Data Requirements

- Test corpus of realistic drawings and records (target 30 to 50 documents for the spike). Source and licence: **to be validated**; public P&ID datasets exist but provenance was not verified.
- Gold Q&A set with source pointers, labelled by you or a domain contact.
- No confidential MRPL data is available; the product must be developed on public or synthetic equivalents.

## 19. External Integrations

None required in operation. Optional: import from file shares or a document store.

## 20. Architecture Requirements

Keep it minimal:

- Model server (vLLM/Ollama-class)
- Ingestion pipeline (OCR, layout, tag extraction)
- Index (vector plus keyword, Postgres/pgvector is sufficient)
- Orchestrator (plans, calls tools, runs validators)
- Sandbox runner (egress denied)
- Audit store
- Web UI and API (FastAPI plus React)

Everything deploys via containers on one GPU host.

## 21. User Interface Requirements

- Chat panel with streaming answers and numbered citations.
- Source viewer with highlighted region and page navigation.
- Run inspector showing retrieval, tool calls and validation results.
- Admin pages for users, collections and model settings.

## 22. Analytics

Local only: query counts, citation click-through, validator flags, correction rate, latency. No telemetry leaves the system.

## 23. Success Metrics

| Metric | Measure | Target |
|---|---|---|
| Answer correctness | Gold set vs baseline | Clear improvement over baseline (value set after baseline) |
| Citation correctness | Share of citations that support the claim | Set after baseline |
| Tag extraction | Precision/recall | Set after baseline |
| Task time | Time to answer a defined task vs manual (small user test) | Reduction, measured |
| Sandbox containment | Egress and escape tests | 100% pass |
| Unsupported-claim rate | Claims without sources | Minimise, reported |
| Latency | p50/p95 | Reported on target hardware |

## 24. Competitive Advantage

Provenance plus measured accuracy plus containment evidence. **Defensibility is weak**: a larger vendor or open-source project could add similar features. Any durable advantage would come from curated drawing data, domain workflow and a track record of evaluation, none of which exist yet.

## 25. Risks

| Type | Risk |
|---|---|
| Technical | Drawing extraction is hard and varies by standard; accuracy may not beat the baseline |
| Market | Generic platforms keep improving; wedge may be absorbed |
| Data | No realistic drawings; thin evaluation corpus |
| Regulatory | Model licence terms; use of any real plant data |
| Operational | GPU availability for the demo; sandbox misconfiguration |
| Adoption | Procurement cycles at industrial PSUs; trust-building |

## 26. Open Questions

- What do the official PS text and judging criteria require (hardware, deliverables)?
- Does an off-the-shelf Onyx/Open WebUI + vision model baseline already answer drawing questions well enough?
- Where can a legal, realistic drawing corpus come from?
- Which open-weight VLM performs best on these drawings on available hardware?
- Is a domain expert reachable to validate the gold set and personas?

## 27. Research Required Before Development

1. Official PS text review for evaluation criteria and constraints.
2. Build a 30 to 50 document test set and gold Q&A set.
3. Run the baseline (off-the-shelf private RAG plus an open-weight VLM) and record scores.
4. Prototype drawing-aware extraction on 5 to 10 drawings and measure the gain.
5. Interview at least 2 to 3 engineers or domain contacts about the pain points above.
6. Check model and dataset licences.

**Kill criteria:** if after steps 2 to 4 (about 3 to 4 days) you cannot show a clear, measurable improvement over the baseline, stop and evaluate SIH26158 instead.

## Scope

**In scope:** F1 to F13 (P0 and P1), local deployment, evaluation harness.
**Out of scope:** multi-site scale, cloud features, full P&ID-to-process-graph digitization at industrial accuracy, fine-tuning large models, integrations with plant systems.

## Sources

Research report sources apply (Cohere North, Onyx, Open WebUI docs, BLUEPRINT arXiv 2602.13345, LAPSE P&ID paper, Azati case study, AerolVM, Qwen3-VL listing). See the earlier research report for links.
