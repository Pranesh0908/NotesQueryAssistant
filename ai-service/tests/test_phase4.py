import json
from collections.abc import Iterator

from llm import BaseLLMProvider
from rag_pipeline import generate_quiz, summarize_document


class FakeStudyLLM(BaseLLMProvider):
    def __init__(self, responses: list[str]):
        self._responses = list(responses)
        self.calls = []

    def generate(self, prompt: str, system_instruction: str | None = None, temperature: float = 0.2) -> str:
        self.calls.append({"prompt": prompt, "system_instruction": system_instruction})
        return self._responses.pop(0)

    def stream(self, prompt: str, system_instruction: str | None = None, temperature: float = 0.2) -> Iterator[str]:
        yield from ()


class FakeStore:
    def __init__(self, chunks: list[dict]):
        self.chunks = chunks
        self.requested = []

    def get_document_chunks(self, user_id: str, document_id: str, limit: int = 30):
        self.requested.append((user_id, document_id))
        return self.chunks[:limit]


def test_summarize_document_returns_summary_and_suggested_questions():
    store = FakeStore(
        [
            {"text": "TCP provides reliable ordered byte streams.", "metadata": {"documentId": "d1", "page": 1}},
            {"text": "UDP is connectionless with minimal overhead.", "metadata": {"documentId": "d1", "page": 2}},
        ]
    )
    llm = FakeStudyLLM(
        [
            "- TCP guarantees ordered delivery (p. 1).\n- UDP is connectionless (p. 2).",
            '["How does TCP differ from UDP?", "Why is UDP lower overhead?"]',
        ]
    )

    result = summarize_document("user-1", "d1", vector_store=store, llm=llm)
    assert store.requested == [("user-1", "d1")]
    assert "TCP guarantees ordered delivery" in result["summary"]
    assert result["suggestedQuestions"] == [
        "How does TCP differ from UDP?",
        "Why is UDP lower overhead?",
    ]


def test_generate_quiz_strips_markdown_fences_and_validates_items():
    store = FakeStore(
        [{"text": "B-trees keep data sorted in balanced pages.", "metadata": {"documentId": "d2", "page": 4}}]
    )
    fenced_json = (
        "```json\n"
        + json.dumps(
            [
                {
                    "question": "What property do B-trees maintain?",
                    "options": ["Balanced sorted pages", "Unordered hash buckets", "Single linked nodes", "None"],
                    "answer": "Balanced sorted pages",
                    "explanation": "Explained on page 4.",
                    "page": 4,
                }
            ]
        )
        + "\n```"
    )
    llm = FakeStudyLLM([fenced_json])

    result = generate_quiz("user-1", "d2", count=3, vector_store=store, llm=llm)
    assert len(result["items"]) == 1
    assert result["items"][0]["answer"] == "Balanced sorted pages"
    assert result["items"][0]["page"] == 4
