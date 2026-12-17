from typing import Any

NOT_FOUND_MESSAGE = "I couldn't find this in your notes."

QUERY_REWRITE_SYSTEM_PROMPT = (
    "You rewrite follow-up questions into standalone questions using the provided "
    "conversation history. Preserve all technical terms, entity names, and user intent. "
    "Do not answer the question and do not add outside facts. "
    "Return ONLY the rewritten standalone question."
)

STRICT_QA_SYSTEM_PROMPT = (
    "You are Notes Query Assistant. Answer the user's question strictly and exclusively "
    "using the provided note excerpts. Never use outside knowledge, never guess, and "
    "never extrapolate beyond what the excerpts explicitly state.\n"
    f'If the excerpts do not contain enough information to answer, reply with EXACTLY:\n'
    f"{NOT_FOUND_MESSAGE}\n"
    "Format your answer clearly and cleanly using Markdown (short intro sentence, bullet "
    "points or numbered lists for multiple items, **bold** for key terms, and Markdown tables "
    "when summarizing structured records or grades). Cite the page number inline (e.g., (p. 4))."
)

SUMMARY_SYSTEM_PROMPT = (
    "You are Notes Query Assistant. Summarize the provided document excerpts clearly "
    "using markdown bullet points and key takeaways. Rely strictly on the excerpts and "
    "cite page numbers inline (e.g., p. 2) where helpful."
)

QUIZ_SYSTEM_PROMPT = (
    "You are Notes Query Assistant. Create study quiz questions strictly from the provided "
    "note excerpts. Return ONLY a valid JSON array with no surrounding commentary. Each item "
    'must have exact keys: "question" (string), "options" (array of 4 strings), '
    '"answer" (string matching one option), "explanation" (short string), and "page" (integer).'
)

SUGGESTED_QUESTIONS_SYSTEM_PROMPT = (
    "You are Notes Query Assistant. Based strictly on the provided note excerpts, propose "
    "3 to 5 concise, helpful questions a student could ask to study this material. "
    "Return ONLY a valid JSON array of strings."
)


def _format_chunks(chunks: list[dict[str, Any]]) -> str:
    blocks = []
    for idx, chunk in enumerate(chunks, start=1):
        meta = chunk.get("metadata", {})
        doc_id = meta.get("documentId", "unknown")
        page = meta.get("page", "?")
        text = (chunk.get("text") or "").strip()
        blocks.append(f"[Excerpt {idx} | documentId={doc_id} | page={page}]\n{text}")
    return "\n\n---\n\n".join(blocks)


def build_rewrite_prompt(history: list[dict[str, str]], question: str) -> str:
    recent = history[-6:]
    formatted_history = "\n".join(
        f"{item.get('role', 'user').capitalize()}: {item.get('content', '').strip()}"
        for item in recent
        if item.get("content", "").strip()
    )
    return (
        f"Conversation History:\n{formatted_history}\n\n"
        f"Latest Question:\n{question.strip()}\n\n"
        "Standalone Question:"
    )


def build_rag_prompt(question: str, chunks: list[dict[str, Any]]) -> str:
    return (
        f"Note Excerpts:\n{_format_chunks(chunks)}\n\n"
        f"Question:\n{question.strip()}\n\n"
        "Answer (strictly from the note excerpts above):"
    )


def build_summary_prompt(chunks: list[dict[str, Any]]) -> str:
    return (
        f"Document Excerpts:\n{_format_chunks(chunks)}\n\n"
        "Write a concise, well-structured summary with main concepts and key takeaways:"
    )


def build_quiz_prompt(chunks: list[dict[str, Any]], count: int = 5) -> str:
    return (
        f"Document Excerpts:\n{_format_chunks(chunks)}\n\n"
        f"Generate exactly {count} multiple-choice study questions grounded in these excerpts:"
    )


def build_suggested_questions_prompt(chunks: list[dict[str, Any]]) -> str:
    return (
        f"Document Excerpts:\n{_format_chunks(chunks)}\n\n"
        "Generate 4 concise study questions answerable directly from these excerpts:"
    )
