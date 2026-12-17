from dataclasses import dataclass
import re
from typing import Callable
from pdf_processor import PageContent

try:
    import tiktoken

    _ENCODING = tiktoken.get_encoding("cl100k_base")
except Exception:
    _ENCODING = None


@dataclass(frozen=True)
class TextChunk:
    text: str
    page: int
    chunk_index: int
    token_count: int


def clean_text(text: str) -> str:
    """Normalize extracted PDF/OCR text while preserving paragraph structure."""
    if not text:
        return ""
    cleaned = text.replace("\x00", "")
    cleaned = cleaned.replace("\r\n", "\n").replace("\r", "\n")
    # Rejoin words split across line breaks with hyphens
    cleaned = re.sub(r"(\w)-\n(\w)", r"\1\2", cleaned)
    # Collapse excessive spaces/tabs within lines
    cleaned = re.sub(r"[ \t]+", " ", cleaned)
    # Collapse 3+ newlines into double newline
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return "\n".join(line.strip() for line in cleaned.split("\n")).strip()


def _tokenize_and_decode(text: str) -> tuple[list, Callable[[list], str]]:
    if _ENCODING is not None:
        tokens = _ENCODING.encode(text)
        return tokens, _ENCODING.decode
    words = re.findall(r"\S+\s*", text)
    return words, lambda slice_tokens: "".join(slice_tokens)


def chunk_pages(
    pages: list[PageContent],
    min_tokens: int = 500,
    max_tokens: int = 800,
    overlap_ratio: float = 0.12,
) -> list[TextChunk]:
    """
    Split cleaned page texts into 500-800 token chunks with 10-15% overlap,
    preserving exact page numbers for citation accuracy.
    """
    if max_tokens < min_tokens:
        raise ValueError("max_tokens must be >= min_tokens")

    target_tokens = min(max_tokens, max(min_tokens, int((min_tokens + max_tokens) / 2)))
    clamped_overlap = min(0.15, max(0.10, overlap_ratio))
    overlap_tokens = max(1, int(round(target_tokens * clamped_overlap)))

    chunks: list[TextChunk] = []
    chunk_index = 0

    for page_item in pages:
        cleaned = clean_text(page_item.text)
        if not cleaned:
            continue

        tokens, decode = _tokenize_and_decode(cleaned)
        total = len(tokens)
        if total == 0:
            continue

        if total <= max_tokens:
            chunks.append(
                TextChunk(
                    text=cleaned,
                    page=page_item.page,
                    chunk_index=chunk_index,
                    token_count=total,
                )
            )
            chunk_index += 1
            continue

        start = 0
        step = max(1, target_tokens - overlap_tokens)
        while start < total:
            end = min(total, start + target_tokens)
            # Absorb a small trailing tail if it fits within max_tokens
            if total - end > 0 and (total - start) <= max_tokens:
                end = total

            chunk_text = decode(tokens[start:end]).strip()
            if chunk_text:
                chunks.append(
                    TextChunk(
                        text=chunk_text,
                        page=page_item.page,
                        chunk_index=chunk_index,
                        token_count=end - start,
                    )
                )
                chunk_index += 1

            if end >= total:
                break
            start += step

    return chunks
