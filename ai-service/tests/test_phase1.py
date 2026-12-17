from fastapi.testclient import TestClient
import pytest

from chunking import chunk_pages, clean_text
from config import get_settings
from main import app
from pdf_processor import PageContent


def test_clean_text_joins_hyphenated_lines_and_strips_null_bytes():
    raw = "Intro\x00duction to algo-\nrithms   and\t\tdata   structures.\n\n\n\nNext section."
    cleaned = clean_text(raw)
    assert "\x00" not in cleaned
    assert "algorithms" in cleaned
    assert "Next section." in cleaned
    assert "\n\n\n" not in cleaned


def test_chunk_pages_respects_500_to_800_token_bounds_and_overlap():
    long_page_text = " ".join([f"token{i}" for i in range(1600)])
    pages = [PageContent(page=4, text=long_page_text)]
    chunks = chunk_pages(pages, min_tokens=500, max_tokens=800, overlap_ratio=0.12)

    assert len(chunks) >= 2
    for chunk in chunks[:-1]:
        assert 500 <= chunk.token_count <= 800
        assert chunk.page == 4

    assert chunks[-1].token_count <= 800
    assert chunks[-1].page == 4


def test_internal_endpoints_reject_missing_or_wrong_internal_key():
    client = TestClient(app)
    res_missing = client.post(
        "/delete-document",
        json={"userId": "u1", "documentId": "d1"},
    )
    assert res_missing.status_code == 401

    res_wrong = client.post(
        "/delete-document",
        headers={"X-Internal-Key": "wrong_key"},
        json={"userId": "u1", "documentId": "d1"},
    )
    assert res_wrong.status_code == 401


def test_internal_endpoint_accepts_valid_key(monkeypatch):
    settings = get_settings()
    called = {}

    def fake_delete(user_id: str, document_id: str):
        called["userId"] = user_id
        called["documentId"] = document_id

    monkeypatch.setattr("main.delete_document_vectors", fake_delete)

    client = TestClient(app)
    res = client.post(
        "/delete-document",
        headers={"X-Internal-Key": settings.internal_api_key},
        json={"userId": "u1", "documentId": "d1"},
    )
    assert res.status_code == 200
    assert res.json() == {"status": "deleted"}
    assert called == {"userId": "u1", "documentId": "d1"}


def test_process_pdf_accepts_multipart_upload(monkeypatch):
    import os
    from rag_pipeline import IngestionResult

    settings = get_settings()
    captured = {}

    def fake_ingest(user_id: str, document_id: str, file_path: str):
        captured["userId"] = user_id
        captured["documentId"] = document_id
        captured["exists_during_ingest"] = os.path.exists(file_path)
        captured["file_path"] = file_path
        return IngestionResult(page_count=2, chunk_count=3, suggested_questions=["Q1?"])

    monkeypatch.setattr("main.ingest_pdf", fake_ingest)

    client = TestClient(app)
    res = client.post(
        "/process-pdf",
        headers={"X-Internal-Key": settings.internal_api_key},
        data={"userId": "u-multi", "documentId": "d-multi"},
        files={"file": ("notes.pdf", b"%PDF-1.4\n%%EOF\n", "application/pdf")},
    )
    assert res.status_code == 200
    assert res.json()["pageCount"] == 2
    assert res.json()["suggestedQuestions"] == ["Q1?"]
    assert captured["userId"] == "u-multi"
    assert captured["documentId"] == "d-multi"
    assert captured["exists_during_ingest"] is True
    assert not os.path.exists(captured["file_path"])
