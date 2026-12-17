import os
import tempfile
from fastapi import Depends, FastAPI, HTTPException, Request, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from config import get_settings
from rag_pipeline import (
    delete_document_vectors,
    generate_quiz,
    ingest_pdf,
    query_notes_sse,
    summarize_document,
)
from security import verify_internal_key

app = FastAPI(
    title="Notes Query Assistant - Internal AI Service",
    docs_url=None,
    redoc_url=None,
)


class ProcessPdfRequest(BaseModel):
    userId: str = Field(..., min_length=1)
    documentId: str = Field(..., min_length=1)
    filePath: str = Field(..., min_length=1)


class DocumentActionRequest(BaseModel):
    userId: str = Field(..., min_length=1)
    documentId: str = Field(..., min_length=1)


class QuizRequest(DocumentActionRequest):
    count: int = Field(default=5, ge=3, le=10)


class HistoryMessage(BaseModel):
    role: str = Field(..., pattern="^(user|assistant)$")
    content: str = Field(..., min_length=1)


class QueryRequest(BaseModel):
    userId: str = Field(..., min_length=1)
    question: str = Field(..., min_length=1, max_length=4000)
    documentIds: list[str] = Field(default_factory=list)
    history: list[HistoryMessage] = Field(default_factory=list)


@app.get("/health")
async def health():
    settings = get_settings()
    return {
        "status": "ok",
        "embeddingModel": settings.embedding_model,
        "llmModel": settings.llm_model,
    }


@app.post("/process-pdf", dependencies=[Depends(verify_internal_key)])
async def process_pdf(request: Request):
    content_type = (request.headers.get("content-type") or "").lower()
    temp_path: str | None = None

    try:
        if "multipart/form-data" in content_type:
            form = await request.form()
            user_id = str(form.get("userId") or "").strip()
            document_id = str(form.get("documentId") or "").strip()
            upload = form.get("file")

            if not user_id or not document_id or not hasattr(upload, "read"):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="userId, documentId, and PDF file are required.",
                )

            data = await upload.read()
            if not data:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Uploaded PDF file is empty.",
                )

            with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
                tmp.write(data)
                temp_path = tmp.name

            result = ingest_pdf(
                user_id=user_id,
                document_id=document_id,
                file_path=temp_path,
            )
        else:
            raw_json = await request.json()
            payload = ProcessPdfRequest.model_validate(raw_json)
            result = ingest_pdf(
                user_id=payload.userId,
                document_id=payload.documentId,
                file_path=payload.filePath,
            )

        return {
            "status": "ready",
            "pageCount": result.page_count,
            "chunkCount": result.chunk_count,
            "suggestedQuestions": result.suggested_questions,
        }
    except HTTPException:
        raise
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"PDF processing failed: {exc}",
        ) from exc
    finally:
        if temp_path and os.path.exists(temp_path):
            try:
                os.remove(temp_path)
            except OSError:
                pass


@app.post("/query", dependencies=[Depends(verify_internal_key)])
async def query_notes(payload: QueryRequest):
    history_dicts = [m.model_dump() for m in payload.history]
    return StreamingResponse(
        query_notes_sse(
            user_id=payload.userId,
            question=payload.question,
            history=history_dicts,
            document_ids=payload.documentIds,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/summarize", dependencies=[Depends(verify_internal_key)])
async def summarize(payload: DocumentActionRequest):
    try:
        return summarize_document(
            user_id=payload.userId,
            document_id=payload.documentId,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Summarization failed: {exc}",
        ) from exc


@app.post("/quiz", dependencies=[Depends(verify_internal_key)])
async def quiz(payload: QuizRequest):
    try:
        return generate_quiz(
            user_id=payload.userId,
            document_id=payload.documentId,
            count=payload.count,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Quiz generation failed: {exc}",
        ) from exc


@app.post("/delete-document", dependencies=[Depends(verify_internal_key)])
async def delete_document(payload: DocumentActionRequest):
    try:
        delete_document_vectors(
            user_id=payload.userId,
            document_id=payload.documentId,
        )
        return {"status": "deleted"}
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Vector deletion failed: {exc}",
        ) from exc
