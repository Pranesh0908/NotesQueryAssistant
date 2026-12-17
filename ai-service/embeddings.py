from functools import lru_cache
import math
from google import genai
from google.genai import types
from config import get_settings

EMBEDDING_DIMENSIONS = 768
EMBED_BATCH_SIZE = 50


@lru_cache(maxsize=1)
def _get_client() -> genai.Client:
    settings = get_settings()
    if not settings.gemini_api_key:
        raise ValueError("GEMINI_API_KEY is required for embeddings.")
    return genai.Client(api_key=settings.gemini_api_key)


def _l2_normalize(values: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in values))
    if norm == 0.0:
        return list(values)
    return [v / norm for v in values]


def embed_texts(texts: list[str]) -> list[list[float]]:
    """Compute normalized vector embeddings for document chunks via Gemini Embeddings API."""
    if not texts:
        return []

    settings = get_settings()
    client = _get_client()
    vectors: list[list[float]] = []

    for idx in range(0, len(texts), EMBED_BATCH_SIZE):
        batch = texts[idx : idx + EMBED_BATCH_SIZE]
        response = client.models.embed_content(
            model=settings.embedding_model,
            contents=batch,
            config=types.EmbedContentConfig(
                task_type="RETRIEVAL_DOCUMENT",
                output_dimensionality=EMBEDDING_DIMENSIONS,
            ),
        )
        for item in response.embeddings:
            vectors.append(_l2_normalize(list(item.values)))

    return vectors


def embed_query(text: str) -> list[float]:
    """Compute normalized vector embedding for a single search query via Gemini Embeddings API."""
    settings = get_settings()
    client = _get_client()
    response = client.models.embed_content(
        model=settings.embedding_model,
        contents=[text],
        config=types.EmbedContentConfig(
            task_type="RETRIEVAL_QUERY",
            output_dimensionality=EMBEDDING_DIMENSIONS,
        ),
    )
    return _l2_normalize(list(response.embeddings[0].values))
