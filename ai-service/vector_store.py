from typing import Any
import chromadb
from chunking import TextChunk
from config import get_settings


class ChromaVectorStore:
    """Persistent ChromaDB wrapper enforcing strict userId metadata isolation."""

    def __init__(self, chroma_dir: str | None = None, collection_name: str | None = None):
        settings = get_settings()
        self._client = chromadb.PersistentClient(path=chroma_dir or settings.chroma_dir)
        self._collection = self._client.get_or_create_collection(
            name=collection_name or settings.chroma_collection,
            metadata={"hnsw:space": "cosine"},
        )

    def upsert_chunks(
        self,
        user_id: str,
        document_id: str,
        chunks: list[TextChunk],
        embeddings: list[list[float]],
    ) -> int:
        if not chunks:
            return 0
        if len(chunks) != len(embeddings):
            raise ValueError("Chunks and embeddings length mismatch.")

        ids = [f"{user_id}:{document_id}:{c.chunk_index}" for c in chunks]
        documents = [c.text for c in chunks]
        metadatas: list[dict[str, Any]] = [
            {
                "userId": str(user_id),
                "documentId": str(document_id),
                "page": int(c.page),
                "chunkIndex": int(c.chunk_index),
            }
            for c in chunks
        ]

        self._collection.upsert(
            ids=ids,
            embeddings=embeddings,
            documents=documents,
            metadatas=metadatas,
        )
        return len(chunks)

    def delete_document(self, user_id: str, document_id: str) -> None:
        """Delete all vectors belonging strictly to (userId, documentId)."""
        self._collection.delete(
            where={
                "$and": [
                    {"userId": {"$eq": str(user_id)}},
                    {"documentId": {"$eq": str(document_id)}},
                ]
            }
        )

    def query_chunks(
        self,
        user_id: str,
        query_embedding: list[float],
        document_ids: list[str] | None = None,
        top_k: int = 6,
    ) -> list[dict[str, Any]]:
        """Query ChromaDB with mandatory userId isolation and optional document scope."""
        conditions: list[dict[str, Any]] = [{"userId": {"$eq": str(user_id)}}]
        if document_ids:
            conditions.append({"documentId": {"$in": [str(d) for d in document_ids]}})

        where_filter: dict[str, Any] = (
            conditions[0] if len(conditions) == 1 else {"$and": conditions}
        )

        result = self._collection.query(
            query_embeddings=[query_embedding],
            n_results=top_k,
            where=where_filter,
            include=["documents", "metadatas", "distances"],
        )

        docs = result.get("documents", [[]])[0]
        metas = result.get("metadatas", [[]])[0]
        distances = result.get("distances", [[]])[0]

        items: list[dict[str, Any]] = []
        for text, meta, distance in zip(docs, metas, distances):
            # Chroma cosine distance = 1 - cosine_similarity
            similarity = max(0.0, 1.0 - float(distance))
            items.append(
                {
                    "text": text,
                    "metadata": meta,
                    "similarity": similarity,
                }
            )
        items.sort(key=lambda item: float(item.get("similarity", 0.0)), reverse=True)
        return items

    def get_document_chunks(
        self,
        user_id: str,
        document_id: str,
        limit: int = 30,
    ) -> list[dict[str, Any]]:
        """Fetch stored chunks strictly for (userId, documentId) ordered by page and chunkIndex."""
        result = self._collection.get(
            where={
                "$and": [
                    {"userId": {"$eq": str(user_id)}},
                    {"documentId": {"$eq": str(document_id)}},
                ]
            },
            include=["documents", "metadatas"],
        )
        docs = result.get("documents") or []
        metas = result.get("metadatas") or []

        combined = [
            {"text": text, "metadata": meta}
            for text, meta in zip(docs, metas)
            if text
        ]
        combined.sort(
            key=lambda item: (
                int(item.get("metadata", {}).get("page", 0)),
                int(item.get("metadata", {}).get("chunkIndex", 0)),
            )
        )
        return combined[:limit]
