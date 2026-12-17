from collections.abc import Iterator
from dataclasses import dataclass, field
import json
import logging
import re
from typing import Any

from chunking import chunk_pages
from config import get_settings
from embeddings import embed_query, embed_texts
from llm import BaseLLMProvider, get_llm_provider
from pdf_processor import extract_pdf_pages
from prompts import (
    NOT_FOUND_MESSAGE,
    QUERY_REWRITE_SYSTEM_PROMPT,
    QUIZ_SYSTEM_PROMPT,
    STRICT_QA_SYSTEM_PROMPT,
    SUGGESTED_QUESTIONS_SYSTEM_PROMPT,
    SUMMARY_SYSTEM_PROMPT,
    build_quiz_prompt,
    build_rag_prompt,
    build_rewrite_prompt,
    build_suggested_questions_prompt,
    build_summary_prompt,
)
from vector_store import ChromaVectorStore

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class IngestionResult:
    page_count: int
    chunk_count: int
    suggested_questions: list[str] = field(default_factory=list)


def _sse_event(event: str, payload: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(payload)}\n\n"


def _parse_json_array(raw_text: str) -> list[Any]:
    cleaned = raw_text.strip()
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned)
    if fence_match:
        cleaned = fence_match.group(1).strip()
    parsed = json.loads(cleaned)
    if not isinstance(parsed, list):
        raise ValueError("Expected a JSON array from LLM output.")
    return parsed


def generate_suggested_questions_from_chunks(
    chunks: list[dict[str, Any]],
    llm: BaseLLMProvider,
) -> list[str]:
    if not chunks:
        return []
    raw = llm.generate(
        prompt=build_suggested_questions_prompt(chunks[:8]),
        system_instruction=SUGGESTED_QUESTIONS_SYSTEM_PROMPT,
        temperature=0.3,
    )
    items = _parse_json_array(raw)
    return [str(item).strip() for item in items if str(item).strip()][:5]


def ingest_pdf(
    user_id: str,
    document_id: str,
    file_path: str,
    vector_store: ChromaVectorStore | None = None,
    llm: BaseLLMProvider | None = None,
) -> IngestionResult:
    """
    Ingestion pipeline:
    PyMuPDF per page -> OCR fallback if empty -> clean -> 500-800 token chunks
    with 10-15% overlap -> embed -> store in ChromaDB -> best-effort suggested questions.
    """
    settings = get_settings()
    store = vector_store or ChromaVectorStore()

    page_count, pages = extract_pdf_pages(file_path)
    chunks = chunk_pages(
        pages,
        min_tokens=settings.chunk_min_tokens,
        max_tokens=settings.chunk_max_tokens,
        overlap_ratio=settings.chunk_overlap_ratio,
    )

    if not chunks:
        raise ValueError("No readable text could be extracted from this PDF.")

    vectors = embed_texts([chunk.text for chunk in chunks])
    stored_count = store.upsert_chunks(
        user_id=user_id,
        document_id=document_id,
        chunks=chunks,
        embeddings=vectors,
    )

    suggested_questions: list[str] = []
    try:
        provider = llm or get_llm_provider()
        sample_chunks = [
            {
                "text": c.text,
                "metadata": {"documentId": document_id, "page": c.page},
            }
            for c in chunks[:6]
        ]
        suggested_questions = generate_suggested_questions_from_chunks(
            sample_chunks, provider
        )
    except Exception as exc:
        logger.info("Skipping suggested questions during ingestion: %s", exc)

    return IngestionResult(
        page_count=page_count,
        chunk_count=stored_count,
        suggested_questions=suggested_questions,
    )


def delete_document_vectors(
    user_id: str,
    document_id: str,
    vector_store: ChromaVectorStore | None = None,
) -> None:
    store = vector_store or ChromaVectorStore()
    store.delete_document(user_id=user_id, document_id=document_id)


def rewrite_query(
    question: str,
    history: list[dict[str, str]],
    llm: BaseLLMProvider,
) -> str:
    """Rewrite a follow-up question into a standalone question using recent turns."""
    non_empty_history = [h for h in history if (h.get("content") or "").strip()]
    if not non_empty_history:
        return question.strip()

    try:
        rewritten = llm.generate(
            prompt=build_rewrite_prompt(non_empty_history, question),
            system_instruction=QUERY_REWRITE_SYSTEM_PROMPT,
            temperature=0.0,
        )
        return rewritten.strip() or question.strip()
    except Exception as exc:
        logger.warning("Query rewrite failed; using original question: %s", exc)
        return question.strip()


def retrieve_relevant_chunks(
    user_id: str,
    query: str,
    document_ids: list[str],
    vector_store: ChromaVectorStore,
    top_k: int | None = None,
    similarity_threshold: float | None = None,
) -> list[dict[str, Any]]:
    settings = get_settings()
    k = top_k if top_k is not None else settings.top_k
    threshold = (
        similarity_threshold
        if similarity_threshold is not None
        else settings.similarity_threshold
    )

    if not document_ids:
        return []

    query_vec = embed_query(query)
    raw_chunks = vector_store.query_chunks(
        user_id=user_id,
        query_embedding=query_vec,
        document_ids=document_ids,
        top_k=k,
    )

    passing = [
        item for item in raw_chunks if float(item.get("similarity", 0.0)) >= threshold
    ]
    passing.sort(key=lambda item: float(item.get("similarity", 0.0)), reverse=True)
    return passing


_OVERVIEW_QUERY_RE = re.compile(
    r"(?:"
    r"\bwhat\s+(?:is|are)\s+(?:this|the|these)\s+(?:pdf|doc|document|notes?|file)s?\s+about\b"
    r"|\b(?:give|provide|write)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:brief\s+|quick\s+)?(?:summary|overview)\b"
    r"|^\s*(?:summari[sz]e|summara[iy][sz]e|summarise|summarize|overview|tl;?dr)\b(?:\s+(?:this|the|these|my)?\s*(?:pdf|doc|document|notes?|file)s?)?[\s.!?]*$"
    r")",
    re.IGNORECASE,
)


def is_document_overview_query(question: str) -> bool:
    return bool(_OVERVIEW_QUERY_RE.search(question or ""))


def _collect_overview_chunks(
    user_id: str,
    document_ids: list[str],
    vector_store: ChromaVectorStore,
    max_total_chunks: int = 8,
) -> list[dict[str, Any]]:
    if not document_ids:
        return []
    per_doc = max(2, max_total_chunks // len(document_ids))
    collected: list[dict[str, Any]] = []
    for doc_id in document_ids:
        collected.extend(
            vector_store.get_document_chunks(
                user_id=user_id,
                document_id=doc_id,
                limit=per_doc,
            )
        )
    return collected[:max_total_chunks]


def _extract_sources(chunks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[tuple[str, int]] = set()
    sources: list[dict[str, Any]] = []
    for chunk in chunks:
        meta = chunk.get("metadata", {})
        doc_id = str(meta.get("documentId", ""))
        page = int(meta.get("page", 1))
        key = (doc_id, page)
        if not doc_id or key in seen:
            continue
        seen.add(key)
        raw_text = " ".join((chunk.get("text") or "").split())
        snippet = raw_text[:220] + ("..." if len(raw_text) > 220 else "")
        sources.append(
            {
                "documentId": doc_id,
                "page": page,
                "snippet": snippet,
            }
        )
    return sources


def query_notes_sse(
    user_id: str,
    question: str,
    history: list[dict[str, str]],
    document_ids: list[str],
    vector_store: ChromaVectorStore | None = None,
    llm: BaseLLMProvider | None = None,
) -> Iterator[str]:
    """
    RAG query pipeline streaming SSE events:
    rewrite follow-up -> embed -> ChromaDB filter (userId + documentIds) ->
    top 5-8 chunks -> drop below threshold -> strict prompt -> stream answer -> sources.
    """
    if not document_ids:
        yield _sse_event("token", {"token": NOT_FOUND_MESSAGE})
        yield _sse_event("sources", {"sources": []})
        yield _sse_event("done", {})
        return

    try:
        provider = llm or get_llm_provider()
        store = vector_store or ChromaVectorStore()

        standalone_question = rewrite_query(question, history, provider)
        if is_document_overview_query(standalone_question) or is_document_overview_query(question):
            chunks = _collect_overview_chunks(
                user_id=user_id,
                document_ids=document_ids,
                vector_store=store,
            )
        else:
            chunks = retrieve_relevant_chunks(
                user_id=user_id,
                query=standalone_question,
                document_ids=document_ids,
                vector_store=store,
            )

        if not chunks:
            yield _sse_event("token", {"token": NOT_FOUND_MESSAGE})
            yield _sse_event("sources", {"sources": []})
            yield _sse_event("done", {})
            return

        prompt = build_rag_prompt(standalone_question, chunks)
        collected: list[str] = []
        for token in provider.stream(
            prompt=prompt,
            system_instruction=STRICT_QA_SYSTEM_PROMPT,
            temperature=0.1,
        ):
            if token:
                collected.append(token)
                yield _sse_event("token", {"token": token})

        full_answer = "".join(collected).strip()
        if not full_answer:
            yield _sse_event("token", {"token": NOT_FOUND_MESSAGE})
            yield _sse_event("sources", {"sources": []})
        elif full_answer == NOT_FOUND_MESSAGE:
            yield _sse_event("sources", {"sources": []})
        else:
            yield _sse_event("sources", {"sources": _extract_sources(chunks)})

        yield _sse_event("done", {})
    except Exception as exc:
        logger.exception("RAG query failed for user %s", user_id)
        yield _sse_event("error", {"message": f"AI query failed: {exc}"})


def summarize_document(
    user_id: str,
    document_id: str,
    vector_store: ChromaVectorStore | None = None,
    llm: BaseLLMProvider | None = None,
) -> dict[str, Any]:
    store = vector_store or ChromaVectorStore()
    provider = llm or get_llm_provider()

    chunks = store.get_document_chunks(user_id=user_id, document_id=document_id, limit=24)
    if not chunks:
        raise ValueError("No indexed content found for this document.")

    summary = provider.generate(
        prompt=build_summary_prompt(chunks),
        system_instruction=SUMMARY_SYSTEM_PROMPT,
        temperature=0.2,
    )

    suggested_questions: list[str] = []
    try:
        suggested_questions = generate_suggested_questions_from_chunks(chunks, provider)
    except Exception as exc:
        logger.info("Failed to generate suggested questions during summarize: %s", exc)

    return {
        "summary": summary or NOT_FOUND_MESSAGE,
        "suggestedQuestions": suggested_questions,
    }


def generate_quiz(
    user_id: str,
    document_id: str,
    count: int = 5,
    vector_store: ChromaVectorStore | None = None,
    llm: BaseLLMProvider | None = None,
) -> dict[str, Any]:
    store = vector_store or ChromaVectorStore()
    provider = llm or get_llm_provider()

    chunks = store.get_document_chunks(user_id=user_id, document_id=document_id, limit=24)
    if not chunks:
        raise ValueError("No indexed content found for this document.")

    raw = provider.generate(
        prompt=build_quiz_prompt(chunks, count=count),
        system_instruction=QUIZ_SYSTEM_PROMPT,
        temperature=0.3,
    )
    parsed = _parse_json_array(raw)

    items: list[dict[str, Any]] = []
    for entry in parsed[:count]:
        if not isinstance(entry, dict):
            continue
        question = str(entry.get("question", "")).strip()
        options = [str(o).strip() for o in (entry.get("options") or []) if str(o).strip()]
        answer = str(entry.get("answer", "")).strip()
        explanation = str(entry.get("explanation", "")).strip()
        page = int(entry.get("page", 1) or 1)
        if question and answer:
            items.append(
                {
                    "question": question,
                    "options": options,
                    "answer": answer,
                    "explanation": explanation,
                    "page": page,
                }
            )

    if not items:
        raise ValueError("Could not generate valid quiz questions from this document.")

    return {"items": items}
