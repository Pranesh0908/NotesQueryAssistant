from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    port: int = 8000
    internal_api_key: str = "dev_internal_api_key_change_me"
    chroma_dir: str = "./chroma_db"
    chroma_collection: str = "notes_chunks_gemini"
    embedding_model: str = "gemini-embedding-001"

    llm_provider: str = "gemini"
    llm_model: str = "gemini-3.5-flash-lite"
    gemini_api_key: str = ""

    similarity_threshold: float = 0.55
    top_k: int = 6

    chunk_min_tokens: int = 500
    chunk_max_tokens: int = 800
    chunk_overlap_ratio: float = 0.12

    tesseract_cmd: str = ""


@lru_cache
def get_settings() -> Settings:
    return Settings()
