# Notes Query Assistant — Architecture & Build Plan

## 1. System Architecture

Notes Query Assistant is a three-tier Retrieval-Augmented Generation (RAG) web application where users upload PDF notes and ask questions answered strictly from their own uploaded documents, complete with page-level citations.

```text
+-------------------------------------------------------------------------+
|                        Browser (React + Vite SPA)                       |
|  - Auth, Upload w/ Progress, Document List, Chat (SSE), PDF Viewer      |
+------------------------------------+------------------------------------+
                                     | HTTPS / REST + SSE (JWT Bearer + Cookie/Refresh)
                                     v
+-------------------------------------------------------------------------+
|                   Node.js + Express API Gateway (Port 5000)             |
|  - Auth (JWT Access + Refresh, bcrypt), Zod validation, Rate Limiting   |
|  - Multer PDF upload (<=20MB, MIME + %PDF- magic bytes)                 |
|  - Owns MongoDB state, enforces userId isolation, proxies SSE to client |
+--------------------+-----------------------------------+----------------+
                     | Mongoose                          | Internal HTTP (X-Internal-Key)
                     v                                   v
+-----------------------------------+   +---------------------------------+
|         MongoDB (Atlas/Local)     |   | Python FastAPI AI Service (8000)|
|  - Users, Documents               |   | - Private, internal-only        |
|  - Conversations, Messages        |   | - PyMuPDF + Tesseract OCR       |
+-----------------------------------+   | - Chunking + SentenceTransformers
                                        | - ChromaDB (PersistentClient)   |
                                        | - Gemini LLM (wrapped in llm.py)|
                                        +----------------+----------------+
                                                         |
                                                         v
                                        +---------------------------------+
                                        |     Local Disk & ChromaDB       |
                                        |  - Uploaded PDFs                |
                                        |  - Persistent vector collection |
                                        +---------------------------------+
```

### Architectural Principles & Security Boundaries
- **User Isolation:** Every protected Node route extracts `userId` strictly from the verified JWT (`req.user.id`), never from request bodies or query parameters. Every query and ingestion call to the Python AI service passes server-verified `userId` and allowed `documentIds` in scope. ChromaDB queries always enforce `where: { $and: [{ userId }, { documentId: { $in: scopeIds } }] }`.
- **Internal AI Service:** FastAPI binds only for backend-to-service communication and rejects any request lacking a matching `X-Internal-Key` header (`hmac.compare_digest`). The browser never communicates directly with FastAPI.
- **Strict Grounding:** Answers are generated exclusively from retrieved chunks passing the similarity threshold. If zero chunks pass the threshold, the pipeline bypasses/overrides generation and returns the exact string: `"I couldn't find this in your notes."`
- **Asynchronous Ingestion:** `POST /api/documents/upload` validates and saves the PDF, creates a `Document` record with `status: "processing"`, triggers background processing in FastAPI, and returns immediately (`202 Accepted` / `201 Created`). FastAPI extracts text/OCR, chunks, embeds, stores in ChromaDB, and reports completion/failure back to Node (or Node updates `Document` upon async job completion) so the UI can reflect `processing | ready | failed`.
- **Cascade Delete:** Deleting a document removes its MongoDB `Document` record (and updates conversation scopes), deletes the physical PDF file from disk, and calls FastAPI `/delete-document` to purge all ChromaDB vectors matching `{ userId, documentId }`.
- **Resilience & Error Handling:** Central Express error middleware maps Zod validation errors, Multer errors, Mongoose disconnects, FastAPI unavailability (`ECONNREFUSED`), and LLM timeouts into clean, consistent JSON error responses (`{ error: { code, message, details? } }`).

---

## 2. Folder Structure

```text
Notes-Query-Assistant/                # Repo root (Notes_Query/)
├── PLAN.md
├── README.md
├── frontend/
│   ├── .env.example
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js
│   └── src/
│       ├── components/               # Reusable UI (Navbar, UploadModal, StatusBadge, ChatMessage, CitationChip, PdfViewerModal, etc.)
│       ├── pages/                    # Route views (Login, Signup, Dashboard/Documents, Chat, Stats)
│       ├── services/                 # Axios instance w/ refresh interceptor, API modules (auth, documents, chat, conversations)
│       ├── context/                  # AuthContext, ThemeContext
│       ├── hooks/                    # useAuth, useSSEChat, useDocumentPolling, etc.
│       ├── styles/                   # Plain CSS modules / variables / dark mode theme tokens
│       ├── App.jsx
│       └── main.jsx
├── backend/
│   ├── .env.example
│   ├── package.json
│   ├── server.js                     # Express app bootstrap, middleware, routes, central error handler
│   ├── config/                       # env validation, db connection, multer config
│   ├── models/                       # User.js, Document.js, Conversation.js, Message.js
│   ├── controllers/                  # authController, documentController, conversationController, chatController, messageController
│   ├── routes/                       # authRoutes, documentRoutes, conversationRoutes, chatRoutes, messageRoutes
│   ├── middleware/                   # authMiddleware, validateMiddleware (Zod), errorMiddleware, uploadMiddleware, rateLimiter
│   ├── services/                     # aiServiceClient (internal HTTP + SSE proxy), documentIngestionService, cascadeDeleteService
│   ├── utils/                        # jwt.js, fileValidation.js (magic bytes), logger.js, AppError.js
│   └── tests/                        # Integration & security tests (auth, isolation, cascade delete, not-found behavior)
└── ai-service/
    ├── .env.example
    ├── requirements.txt
    ├── main.py                       # FastAPI app, routes, exception handlers
    ├── config.py                     # Settings from .env (LLM_MODEL, INTERNAL_API_KEY, CHROMA_DIR, thresholds)
    ├── security.py                   # X-Internal-Key dependency verification
    ├── pdf_processor.py              # PyMuPDF page-by-page extraction + fallback detection
    ├── ocr.py                        # Tesseract OCR fallback for scanned/empty pages
    ├── chunking.py                   # Text cleaning + 500-800 token chunking with 10-15% overlap
    ├── embeddings.py                 # sentence-transformers singleton wrapper
    ├── vector_store.py               # ChromaDB PersistentClient CRUD & strict metadata filtering
    ├── llm.py                        # Provider-agnostic LLM interface + Google Gemini SDK implementation
    ├── prompts.py                    # Query rewrite, strict RAG QA, summary, quiz, suggested questions prompts
    ├── rag_pipeline.py               # Orchestration: ingest, rewrite -> retrieve -> threshold -> stream, summarize, quiz
    └── tests/                        # Unit & integration tests (chunking, threshold fallback, isolation filter)
```

---

## 3. Data Models (MongoDB / Mongoose)

### `User`
| Field | Type | Constraints / Notes |
| --- | --- | --- |
| `_id` | ObjectId | Auto-generated |
| `name` | String | Required, trimmed |
| `email` | String | Required, unique, lowercase, indexed |
| `passwordHash` | String | Required (bcrypt hash, excluded from default JSON serialization) |
| `role` | String | Enum: `["user", "admin"]`, default `"user"` |
| `refreshTokenHashes` | `[String]` | Hashed active refresh tokens for rotation & `/logout` revocation |
| `createdAt` | Date | Default `Date.now` |

### `Document`
| Field | Type | Constraints / Notes |
| --- | --- | --- |
| `_id` | ObjectId | Auto-generated |
| `userId` | ObjectId | Ref `User`, required, indexed |
| `originalName` | String | Required, sanitized original filename |
| `filePath` | String | Required, unique server storage path |
| `pageCount` | Number | Default `0`, updated after PDF processing |
| `size` | Number | File size in bytes (max 20 MB) |
| `status` | String | Enum: `["processing", "ready", "failed"]`, default `"processing"` |
| `errorMessage` | String | Nullable, populated on `failed` |
| `tags` | `[String]` | Default `[]` |
| `suggestedQuestions` | `[String]` | Default `[]` (populated in Phase 4 after upload/ingestion) |
| `uploadedAt` | Date | Default `Date.now` |

### `Conversation`
| Field | Type | Constraints / Notes |
| --- | --- | --- |
| `_id` | ObjectId | Auto-generated |
| `userId` | ObjectId | Ref `User`, required, indexed |
| `title` | String | Required, default `"New Chat"` |
| `documentIds` | `[ObjectId]` | Ref `Document`, empty array `[]` or explicit list representing scope |
| `createdAt` | Date | Timestamps enabled |
| `updatedAt` | Date | Timestamps enabled |

### `Message`
| Field | Type | Constraints / Notes |
| --- | --- | --- |
| `_id` | ObjectId | Auto-generated |
| `conversationId` | ObjectId | Ref `Conversation`, required, indexed |
| `role` | String | Enum: `["user", "assistant"]`, required |
| `content` | String | Required |
| `sources` | `[{ documentId, page, snippet }]` | `documentId` Ref `Document`, `page` Number, `snippet` String |
| `feedback` | String | Enum: `["up", "down", null]`, default `null` |
| `createdAt` | Date | Default `Date.now` |

---

## 4. API Specification

### 4.1 Node.js Public & Protected Endpoints
*All endpoints except `POST /api/auth/signup`, `POST /api/auth/login`, and `POST /api/auth/refresh` (which validates a refresh token) require a valid `Authorization: Bearer <accessToken>` header.*

| Method | Endpoint | Purpose | Auth |
| --- | --- | --- | --- |
| `POST` | `/api/auth/signup` | Register user, hash password, issue access + refresh tokens | Public |
| `POST` | `/api/auth/login` | Verify credentials, issue access + refresh tokens | Public |
| `POST` | `/api/auth/logout` | Revoke current refresh token | Protected |
| `POST` | `/api/auth/refresh` | Validate & rotate refresh token, return new access token | Refresh Token |
| `GET` | `/api/auth/profile` | Return authenticated user's profile (`name`, `email`, `role`, `createdAt`) | Protected |
| `POST` | `/api/documents/upload` | Upload PDF (<=20MB, MIME + magic bytes), save disk/DB, trigger async ingestion | Protected |
| `GET` | `/api/documents` | List current user's documents (with status, pageCount, tags, etc.) | Protected |
| `GET` | `/api/documents/:id/file` | Stream original PDF file for the authenticated owner (supports range requests) | Protected |
| `POST` | `/api/documents/:id/summary` | Generate structured summary of a ready document via AI service | Protected |
| `POST` | `/api/documents/:id/quiz` | Generate quiz questions / flashcards from a ready document | Protected |
| `DELETE` | `/api/documents/:id` | Cascade delete: MongoDB record + disk file + ChromaDB vectors | Protected |
| `POST` | `/api/conversations` | Create a new conversation with optional title & `documentIds` scope | Protected |
| `GET` | `/api/conversations` | List current user's conversations ordered by `updatedAt` desc | Protected |
| `GET` | `/api/conversations/:id` | Get conversation details and ordered messages | Protected |
| `PATCH` | `/api/conversations/:id` | Rename conversation or update `documentIds` scope | Protected |
| `DELETE` | `/api/conversations/:id` | Delete conversation and its messages | Protected |
| `POST` | `/api/chat/ask` | Save user message, call AI `/query`, stream answer via SSE (`token`, `sources`, `done`, `error`), save assistant message | Protected |
| `PATCH` | `/api/messages/:id/feedback` | Set `feedback` (`"up"`, `"down"`, or `null`) on an assistant message owned by user | Protected |

*(Note: Phase 6 dashboard stats and chat export will either compose existing `/api/documents` & `/api/conversations` data or add a clean `GET /api/stats` / `GET /api/conversations/:id/export` helper if needed—kept minimal and documented.)*

### 4.2 Python FastAPI Internal Endpoints
*Every endpoint requires `X-Internal-Key` matching `.env` `INTERNAL_API_KEY`. Never exposed to the browser.*

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Internal health check (ChromaDB & model readiness) |
| `POST` | `/process-pdf` | Extract pages (PyMuPDF + Tesseract fallback), clean, chunk (500-800 tokens, 10-15% overlap), embed, upsert to ChromaDB `{userId, documentId, page, chunkIndex}`, return `pageCount` |
| `POST` | `/query` | Rewrite follow-up question from recent history, embed, filter ChromaDB (`userId` + `documentIds`), take top 5-8 chunks, apply similarity threshold, stream SSE answer or return `"I couldn't find this in your notes."` + citations |
| `POST` | `/summarize` | Retrieve/assemble document chunks for `{userId, documentId}` and generate summary (and optional suggested questions) via Gemini |
| `POST` | `/quiz` | Generate quiz / flashcards strictly from `{userId, documentId}` chunks via Gemini |
| `POST` | `/delete-document` | Delete all ChromaDB vectors matching `{userId, documentId}` |

---

## 5. Build Phases

### Phase 1: Foundation, Authentication, PDF Upload & Async Ingestion Pipeline
- Scaffold `frontend/`, `backend/`, and `ai-service/` directory structures, `.env.example` files, and core configs.
- Implement MongoDB connection, `User` & `Document` models, Zod validation, central error handler, rate limiting, `helmet`, `cors`.
- Implement Auth API (`/signup`, `/login`, `/logout`, `/refresh`, `/profile`) with JWT access/refresh rotation and bcrypt.
- Implement PDF upload middleware (20 MB limit, PDF MIME + `%PDF-` magic-byte check) and `GET /api/documents`, `POST /api/documents/upload`, `DELETE /api/documents/:id` (with full cascade delete to disk + ChromaDB).
- Implement Python FastAPI internal security (`X-Internal-Key`), PyMuPDF extractor, Tesseract OCR fallback, text cleaner, 500-800 token chunker (10-15% overlap), `sentence-transformers` embeddings, ChromaDB persistent store, `/process-pdf`, and `/delete-document`.
- Build React Auth pages (Login/Signup), protected routes, Document Dashboard with upload progress bar, status polling (`processing | ready | failed`), empty/loading/error states, and delete button.
- Write Phase 1 tests (auth flow, upload validation, user isolation on documents, cascade delete).

### Phase 2: RAG Chat with Streaming, Citations & Scope Selector
- Implement `llm.py` (abstract interface + Google Gemini SDK via `LLM_MODEL` from `.env`) and `prompts.py`.
- Implement FastAPI `/query` pipeline: query rewriting using last few turns, embedding, ChromaDB query with mandatory `{userId, documentId}` filter, top 5-8 chunks, similarity threshold filtering, exact `"I couldn't find this in your notes."` fallback, and SSE token + citation streaming.
- Implement Node `Conversation` & `Message` models and `POST /api/chat/ask` SSE proxy (persisting user & assistant messages, gracefully handling LLM timeouts & Python downtime).
- Build React Chat UI: streaming token display, source citation badges (`docName + page`), document scope selector (All ready PDFs vs. selected PDFs), loading/empty/error states.
- Write Phase 2 tests (RAG "not found in notes" threshold behavior, cross-user query isolation).

### Phase 3: Multi-Conversation Management & History Sidebar
- Implement full `CRUD /api/conversations` endpoints (`POST`, `GET` list, `GET :id`, `PATCH :id` rename/scope, `DELETE :id` cascading messages).
- Build Conversation History Sidebar in React: create new chat, switch active conversation, inline rename, delete confirmation, persist selected document scope per conversation, mobile-responsive drawer.

### Phase 4: Document Summary, Quiz/Flashcards & Suggested Questions
- Implement FastAPI `/summarize` and `/quiz` endpoints grounded strictly in the user's document chunks, plus automatic generation of 3-5 suggested starter questions on upload completion (or via `/summarize`).
- Implement Node `POST /api/documents/:id/summary` and `POST /api/documents/:id/quiz` with ownership checks and `status === "ready"` guards.
- Build React Summary Modal/Panel, Interactive Quiz/Flashcard view, and clickable Suggested Question chips in the Document/Chat UI.

### Phase 5: Integrated PDF Viewer with Page Jump
- Implement `GET /api/documents/:id/file` in Node with ownership verification, proper `Content-Type: application/pdf`, and HTTP Range support.
- Build React PDF Viewer panel/modal (`react-pdf` / `pdfjs-dist` or clean embedded viewer supporting `#page=N` + page controls) triggered directly when clicking any citation chip (`Document Name • Page X`), jumping straight to the cited page.

### Phase 6: Export, Feedback, Dashboard Stats, Dark Mode & Final Verification
- Implement `PATCH /api/messages/:id/feedback` and thumbs up/down UI controls.
- Add Chat Export (Markdown `.md` download and clean print/PDF export).
- Add Dashboard Stats (total documents, total pages indexed, ready/failed counts, conversations count, helpful feedback ratio).
- Implement responsive Dark Mode toggle with persisted preference via CSS custom properties.
- Finalize `README.md` with complete setup/run instructions for MongoDB, Python AI service, Node backend, and React frontend; run the full automated test suite across backend and AI service.
