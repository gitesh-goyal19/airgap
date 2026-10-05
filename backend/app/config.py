from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    DATABASE_URL: str = "sqlite:///./airgap.db"
    LLM_BASE_URL: str = "http://localhost:11434/v1"
    LLM_MODEL: str = "llama3.1:8b"
    JWT_SECRET: str = "dev-secret-change-me"
    AIRGAP_MODE: str = "local_only"
    SANDBOX_TIMEOUT_S: int = 10

    class Config:
        env_file = ".env"


settings = Settings()
