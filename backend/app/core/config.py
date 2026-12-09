"""Settings for the Emily backend, read from environment variables and backend/.env.

Every variable has the prefix EMILY_ (EMILY_PORT, EMILY_TUTOR_MODEL, ...). The only exception
is ANTHROPIC_API_KEY, which keeps its usual name. The key is never logged or returned.
"""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
PROJECT_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env", env_prefix="EMILY_", extra="ignore"
    )

    host: str = "127.0.0.1"
    port: int = 8890
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]

    # Access code (EMILY_ACCESS_CODE): one code opens the app. Not set = everything stays locked.
    access_code: SecretStr | None = None
    access_max_hours: int = 24  # the cookie ends with the browser; this caps restored sessions

    # Data
    lessons_dir: Path = BACKEND_DIR / "data" / "lessons"
    audio_dir: Path = BACKEND_DIR / "data" / "audio"
    var_dir: Path = BACKEND_DIR / "var"
    database_url_override: str | None = Field(default=None, validation_alias="EMILY_DATABASE_URL")

    # Speech
    load_speech_on_startup: bool = True
    kokoro_model: Path = PROJECT_DIR / "tools" / "voice" / "models" / "kokoro-v1.0.int8.onnx"
    kokoro_voices: Path = PROJECT_DIR / "tools" / "voice" / "models" / "voices-v1.0.bin"
    default_voice: str = "af_heart"
    default_speed: float = 0.95
    max_speak_chars: int = 600
    whisper_model: str = "small"
    whisper_compute_type: str = "int8"
    max_audio_bytes: int = 2 * 1024 * 1024

    # Tutor (Claude)
    anthropic_api_key: SecretStr | None = Field(default=None, validation_alias="ANTHROPIC_API_KEY")
    tutor_model: str = "claude-opus-5-5"
    tutor_effort: str = "low"
    builder_effort: str = "medium"  # lesson generation: quality over speed
    tutor_max_tokens: int = 2000
    tutor_history: int = 12
    max_message_chars: int = 1000

    @property
    def database_url(self) -> str:
        return self.database_url_override or f"sqlite:///{self.var_dir / 'emily.sqlite'}"

    @property
    def conversations_db(self) -> Path:
        return self.var_dir / "conversations.sqlite"

    @property
    def access_secret(self) -> str | None:
        """The access code, or None when it is not set (then nothing opens)."""
        code = self.access_code.get_secret_value().strip() if self.access_code else ""
        return code or None

    @property
    def ai_configured(self) -> bool:
        return bool(self.anthropic_api_key and self.anthropic_api_key.get_secret_value().strip())


@lru_cache
def get_settings() -> Settings:
    return Settings()
