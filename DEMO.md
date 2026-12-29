# airGap Demo Script (3 Minutes)

## Overview
A 3-minute demonstration of airGap's core features: login, chat, code workspace, sandbox execution, approvals, and audit log.

## Demo Script (3 Minutes)

### 0:00-0:30 — Introduction & Login
- Open the app in a browser
- Log in as admin (admin/admin123)
- Show the dashboard with navigation tabs: Chat, Documents, Sandbox, Approvals, Audit, Users, Code

### 0:30-1:00 — Chat with Local Model
- Navigate to Chat page
- Send a message: "What is airGap?"
- Observe streamed response from local model (llama3.1:8b)
- Demonstrate that the model runs locally (no internet required)

### 1:00-2:00 — Code Workspace & Sandbox
- Navigate to Code page (IDE)
- Create a workspace
- Create a Python file: `print("Hello from airGap sandbox!")`
- Click Run button
- Show output panel with execution result
- Demonstrate that the code ran in a sandboxed container (no network, isolated)

### 2:00-2:30 — Approvals & Audit
- Navigate to Approvals page
- Show pending approvals (if any)
- Navigate to Audit page
- Show audit log with hash chain verification
- Click "Chain verify" to demonstrate integrity verification

### 2:30-3:00 — Documents & RAG (Optional)
- Navigate to Documents page
- Upload a document
- Search for content in the document
- Show search results with source attribution

## Key Points to Emphasize
- **No internet required:** Everything runs locally
- **Sandboxed execution:** Code runs in isolated containers
- **Audit trail:** Every action is logged and hash-chained
- **Roles & approvals:** High-risk actions require manager approval
