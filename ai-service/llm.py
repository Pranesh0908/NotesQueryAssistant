from abc import ABC, abstractmethod
from collections.abc import Iterator
from google import genai
from google.genai import types
from config import get_settings


class BaseLLMProvider(ABC):
    """Abstract interface allowing LLM providers to be swapped cleanly."""

    @abstractmethod
    def generate(
        self,
        prompt: str,
        system_instruction: str | None = None,
        temperature: float = 0.2,
    ) -> str:
        raise NotImplementedError

    @abstractmethod
    def stream(
        self,
        prompt: str,
        system_instruction: str | None = None,
        temperature: float = 0.2,
    ) -> Iterator[str]:
        raise NotImplementedError


class GeminiLLMProvider(BaseLLMProvider):
    """Google Gemini implementation using the official google-genai SDK."""

    def __init__(self, api_key: str, model_name: str):
        if not api_key:
            raise ValueError("GEMINI_API_KEY is required for GeminiLLMProvider.")
        self._client = genai.Client(api_key=api_key)
        self._model = model_name

    def _build_config(
        self, system_instruction: str | None, temperature: float
    ) -> types.GenerateContentConfig:
        return types.GenerateContentConfig(
            system_instruction=system_instruction,
            temperature=temperature,
        )

    def generate(
        self,
        prompt: str,
        system_instruction: str | None = None,
        temperature: float = 0.2,
    ) -> str:
        response = self._client.models.generate_content(
            model=self._model,
            contents=prompt,
            config=self._build_config(system_instruction, temperature),
        )
        return (response.text or "").strip()

    def stream(
        self,
        prompt: str,
        system_instruction: str | None = None,
        temperature: float = 0.2,
    ) -> Iterator[str]:
        for chunk in self._client.models.generate_content_stream(
            model=self._model,
            contents=prompt,
            config=self._build_config(system_instruction, temperature),
        ):
            if chunk.text:
                yield chunk.text


def get_llm_provider() -> BaseLLMProvider:
    settings = get_settings()
    provider = settings.llm_provider.lower().strip()
    if provider == "gemini":
        return GeminiLLMProvider(
            api_key=settings.gemini_api_key,
            model_name=settings.llm_model,
        )
    raise ValueError(f"Unsupported LLM provider: {settings.llm_provider}")
