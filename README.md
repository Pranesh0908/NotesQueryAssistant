# Notes Query Assistant

A full-stack Retrieval-Augmented Generation (RAG) web application where users upload PDF notes and ask questions answered strictly from their own uploaded documents, complete with page-level citations and an integrated PDF viewer.

---

## Architecture & Tech Stack

- **Frontend (`frontend/`):** React (Vite), React Router, Axios (with automatic JWT refresh), `pdfjs-dist` viewer, plain responsive CSS with Light/Dark mode.
- **Backend (`backend/`):** Node.js + Express, Mongoose, JWT (access + rotating refresh tokens), `bcrypt`, Zod validation, `helmet`, `cors`, `express-rate-limit`, `multer`.
- **Database:** MongoDB (local or Atlas).
- **AI Service (`ai-service/`):** Private internal Python FastAPI service, PyMuPDF (`fitz`), Tesseract OCR fallback for scanned pages, 500–800 token chunking (10–15% overlap), Gemini Embeddings API (`gemini-embedding-001`), persistent ChromaDB vector store, and Google Gemini via the official `google-genai` SDK wrapped in `llm.py`.

---

## Prerequisites

1. **Node.js** v18+ (tested on v26.13.1)
2. **Python** 3.10–3.12 (tested setup on Python 3.12)
3. **MongoDB** (local service or MongoDB Atlas connection URI)
4. **Tesseract OCR** (required only for OCR fallback on scanned PDFs)
   - Windows: `winget install UB-Mannheim.TesseractOCR` (default path `C:\Program Files\Tesseract-OCR\tesseract.exe`)
   - macOS: `brew install tesseract`
   - Ubuntu/Debian: `sudo apt-get install tesseract-ocr`
5. **Google Gemini API Key** (`GEMINI_API_KEY`)

---

## Setup & Run Instructions

### Option A: Docker Compose (Recommended on Windows / Zero Native Binary Issues)
Ensure `.env` files exist in `ai-service/` and `backend/` (copied from `.env.example` with `GEMINI_API_KEY`, matching `INTERNAL_API_KEY`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET` configured), then run:

```bash
docker compose up --build
```

- Frontend: `http://localhost:5173`
- Backend API: `http://localhost:5000`
- Internal AI Service & MongoDB: private on the Docker network (not exposed externally)

To run the Python unit tests inside the Docker container:
```bash
docker compose exec ai-service python -m pytest -v
```

### Option B: Manual Local Setup

#### 1. Python AI Service (`ai-service/`)
```bash
cd ai-service
python -m venv .venv
```
Activate the virtual environment:
- **Windows PowerShell:** `.\.venv\Scripts\Activate.ps1`
- **macOS/Linux:** `source .venv/bin/activate`

Install dependencies and configure `.env`:
```bash
python -m pip install -r requirements.txt
cp .env.example .env
```
Edit `ai-service/.env` and set:
- `INTERNAL_API_KEY` (must match `backend/.env`)
- `GEMINI_API_KEY`
- `LLM_MODEL` (e.g., `gemini-3.5-flash-lite`)
- `TESSERACT_CMD` (optional if `tesseract` is not on your `PATH`, e.g., `C:\Program Files\Tesseract-OCR\tesseract.exe`)

Start the internal AI service (bound to localhost only):
```bash
python -m uvicorn main:app --host 127.0.0.1 --port 8000
```

#### 2. Node.js Backend (`backend/`)
```bash
cd backend
npm install
cp .env.example .env
```
Edit `backend/.env` and configure:
- `MONGO_URI`
- `JWT_ACCESS_SECRET` & `JWT_REFRESH_SECRET` (strong random strings)
- `INTERNAL_API_KEY` (must match `ai-service/.env`)
- `AI_SERVICE_URL=http://127.0.0.1:8000`
- `CORS_ORIGIN=http://localhost:5173`

Start the backend API server:
```bash
npm run dev
```

#### 3. React Frontend (`frontend/`)
```bash
cd frontend
npm install
cp .env.example .env
npm run dev
```
Open `http://localhost:5173` in your browser.

---

## Running Automated Tests

### Backend Integration & Security Tests
Runs against `mongodb-memory-server` (no external MongoDB required for tests):
```bash
cd backend
npm test
```
Covers:
- Auth signup, login, profile, refresh-token rotation, and logout revocation
- PDF-only 20 MB upload validation (MIME + `%PDF-` magic bytes) and async ingestion status transitions
- Strict per-user isolation across documents, conversations, messages, PDF streaming, summaries, quizzes, feedback, and stats
- Cascade delete across MongoDB records, local PDF files, conversation scopes, and ChromaDB vectors
- SSE streaming chat, `"I couldn't find this in your notes."` fallback, and graceful AI service timeout/outage handling

### Python AI Service Unit Tests
```bash
cd ai-service
python -m pytest -v
```
Covers text cleaning, 500–800 token chunking with overlap, `X-Internal-Key` authentication, similarity threshold `"I couldn't find this in your notes."` behavior, query rewriting, `LLM_MODEL` env loading, summarization, and quiz JSON parsing.

---

## Key Security & RAG Guarantees

- **Strict User Isolation:** Every protected Node route uses `req.user.id` from the verified JWT. Every ChromaDB query and delete enforces `{ userId, documentId }` metadata filters.
- **Internal-Only AI Service:** FastAPI endpoints reject requests without a matching `X-Internal-Key` header (`hmac.compare_digest`).
- **Grounded Answers Only:** If zero retrieved chunks meet `SIMILARITY_THRESHOLD`, the pipeline returns `"I couldn't find this in your notes."` without invoking LLM generation.
- **Upload Protection:** Enforces `.pdf` extension, `application/pdf` MIME type, 20 MB limit, and `%PDF-` magic-byte verification before saving.
