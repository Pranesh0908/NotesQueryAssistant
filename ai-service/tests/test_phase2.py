import json
from collections.abc import Iterator

from llm import BaseLLMProvider, GeminiLLMProvider, get_llm_provider
from prompts import NOT_FOUND_MESSAGE
from rag_pipeline import query_notes_sse


class FakeLLM(BaseLLMProvider):
    def __init__(self, rewritten: str = "What is gradient descent?", tokens: list[str] | None = None):
        self.rewritten = rewritten
        self.tokens = tokens if tokens is not None else ["Gradient descent ", "minimizes loss (p. 2)."]
        self.generate_calls = []
        self.stream_calls = []

    def generate(self, prompt: str, system_instruction: str | None = None, temperature: float = 0.2) -> str:
        self.generate_calls.append({"prompt": prompt, "system_instruction": system_instruction})
        return self.rewritten

    def stream(self, prompt: str, system_instruction: str | None = None, temperature: float = 0.2) -> Iterator[str]:
        self.stream_calls.append({"prompt": prompt, "system_instruction": system_instruction})
        yield from self.tokens


class FakeVectorStore:
    def __init__(self, chunks: list[dict]):
        self.chunks = chunks
        self.queries = []
        self.doc_fetches = []

    def query_chunks(self, user_id: str, query_embedding: list[float], document_ids=None, top_k: int = 6):
        self.queries.append(
            {"user_id": user_id, "document_ids": document_ids, "top_k": top_k}
        )
        return self.chunks

    def get_document_chunks(self, user_id: str, document_id: str, limit: int = 30):
        self.doc_fetches.append({"user_id": user_id, "document_id": document_id, "limit": limit})
        return self.chunks[:limit]


def _parse_sse(events: list[str]) -> list[tuple[str, dict]]:
    parsed = []
    for raw in events:
        lines = [line for line in raw.strip().split("\n") if line]
        event_name = lines[0].split("event:", 1)[1].strip()
        payload = json.loads(lines[1].split("data:", 1)[1].strip())
        parsed.append((event_name, payload))
    return parsed


def test_query_returns_exact_not_found_when_no_chunks_pass_threshold(monkeypatch):
    monkeypatch.setattr("rag_pipeline.embed_query", lambda q: [0.1, 0.2, 0.3])

    low_similarity_chunks = [
        {"text": "Unrelated topic", "metadata": {"documentId": "d1", "page": 1}, "similarity": 0.12}
    ]
    store = FakeVectorStore(low_similarity_chunks)
    llm = FakeLLM()

    events = _parse_sse(
        list(
            query_notes_sse(
                user_id="user-1",
                question="What is quantum entanglement?",
                history=[],
                document_ids=["d1"],
                vector_store=store,
                llm=llm,
            )
        )
    )

    tokens = "".join(data["token"] for name, data in events if name == "token")
    sources = [data["sources"] for name, data in events if name == "sources"][0]

    assert tokens == NOT_FOUND_MESSAGE
    assert sources == []
    assert llm.stream_calls == []
    assert store.queries[0]["user_id"] == "user-1"
    assert store.queries[0]["document_ids"] == ["d1"]


def test_query_rewrites_followup_and_streams_grounded_answer_with_sources(monkeypatch):
    monkeypatch.setattr("rag_pipeline.embed_query", lambda q: [0.5, 0.5, 0.5])

    relevant_chunks = [
        {
            "text": "Gradient descent iteratively updates weights opposite to the gradient.",
            "metadata": {"documentId": "doc-42", "page": 2},
            "similarity": 0.82,
        }
    ]
    store = FakeVectorStore(relevant_chunks)
    llm = FakeLLM(rewritten="How does gradient descent update weights?")

    events = _parse_sse(
        list(
            query_notes_sse(
                user_id="user-9",
                question="How does it update weights?",
                history=[{"role": "user", "content": "Explain gradient descent"}],
                document_ids=["doc-42"],
                vector_store=store,
                llm=llm,
            )
        )
    )

    tokens = "".join(data["token"] for name, data in events if name == "token")
    sources = [data["sources"] for name, data in events if name == "sources"][0]

    assert len(llm.generate_calls) == 1
    assert len(llm.stream_calls) == 1
    assert "Gradient descent" in tokens
    assert sources == [
        {
            "documentId": "doc-42",
            "page": 2,
            "snippet": "Gradient descent iteratively updates weights opposite to the gradient.",
        }
    ]


def test_query_overview_request_fetches_scoped_document_chunks():
    chunks = [
        {
            "text": "Provisional exam results for Semester 1 and 2.",
            "metadata": {"documentId": "doc-7", "page": 1},
        }
    ]
    store = FakeVectorStore(chunks)
    llm = FakeLLM(tokens=["This PDF contains provisional exam results (p. 1)."])

    events = _parse_sse(
        list(
            query_notes_sse(
                user_id="user-7",
                question="what is this pdf about",
                history=[],
                document_ids=["doc-7"],
                vector_store=store,
                llm=llm,
            )
        )
    )

    tokens = "".join(data["token"] for name, data in events if name == "token")
    sources = [data["sources"] for name, data in events if name == "sources"][0]

    assert "provisional exam results" in tokens
    assert store.doc_fetches == [{"user_id": "user-7", "document_id": "doc-7", "limit": 8}]
    assert len(sources) == 1
    assert sources[0]["documentId"] == "doc-7"


def test_llm_provider_reads_llm_model_from_env(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "gemini")
    monkeypatch.setenv("LLM_MODEL", "gemini-2.5-pro")
    monkeypatch.setenv("GEMINI_API_KEY", "dummy_test_key")

    from config import get_settings

    get_settings.cache_clear()
    provider = get_llm_provider()
    assert isinstance(provider, GeminiLLMProvider)
    assert provider._model == "gemini-2.5-pro"
    get_settings.cache_clear()


def test_gemini_embeddings_normalizes_and_batches(monkeypatch):
    import math
    from types import SimpleNamespace
    import embeddings

    calls = []

    class FakeModels:
        def embed_content(self, model, contents, config):
            calls.append({"model": model, "contents": list(contents), "task_type": config.task_type})
            return SimpleNamespace(
                embeddings=[SimpleNamespace(values=[3.0, 4.0]) for _ in contents]
            )

    fake_client = SimpleNamespace(models=FakeModels())
    monkeypatch.setattr(embeddings, "_get_client", lambda: fake_client)

    vecs = embeddings.embed_texts(["chunk one", "chunk two"])
    assert len(vecs) == 2
    assert math.isclose(vecs[0][0], 0.6, rel_tol=1e-6)
    assert math.isclose(vecs[0][1], 0.8, rel_tol=1e-6)
    assert calls[0]["task_type"] == "RETRIEVAL_DOCUMENT"

    q_vec = embeddings.embed_query("my query")
    assert math.isclose(q_vec[0], 0.6, rel_tol=1e-6)
    assert calls[1]["task_type"] == "RETRIEVAL_QUERY"
