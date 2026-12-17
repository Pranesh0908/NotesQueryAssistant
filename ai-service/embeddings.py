from functools import lru_cache
from sentence_transformers import SentenceTransformer
from config import get_settings


@lru_cache(maxsize=1)
def _get_model() -> SentenceTransformer:
    settings = get_settings()
    return SentenceTransformer(settings.embedding_model)


def embed_texts(texts: list[str]) -> list[list[float]]:
    """Compute normalized vector embeddings for a batch of document chunks."""
    if not texts:
        return []
    model = _get_model()
    vectors = model.encode(texts, normalize_embeddings=True, convert_to_numpy=True)
    return vectors.tolist()


def embed_query(text: str) -> list[float]:
    """Compute normalized vector embedding for a single search query."""
    model = _get_model()
    vector = model.encode([text], normalize_embeddings=True, convert_to_numpy=True)[0]
    return vector.tolist()
