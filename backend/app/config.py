import os
from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import model_validator


class Settings(BaseSettings):
    DATABASE_URL: str = "sqlite:///./airgap.db"
    LLM_BASE_URL: str = "http://localhost:11434/v1"
    LLM_MODEL: str = "llama3.1:8b"
    JWT_SECRET: str = "dev-secret-change-me"
    AIRGAP_MODE: str = "dev"  # dev | local_only | production
    SANDBOX_TIMEOUT_S: int = 10

    WORKSPACES_ROOT: str = "./workspaces_data"
    AGENT_WORKSPACE: str = "./workspace"
    WORKSPACE_MAX_FILE_KB: int = 1024
    WORKSPACE_MAX_FILES: int = 2000
    WORKSPACE_MAX_PER_USER: int = 10
    WORKSPACE_MAX_PATH_LEN: int = 512
    WORKSPACE_MAX_DEPTH: int = 20
    CODE_CONTEXT_MAX_CHARS: int = 12000
    CODE_HISTORY_MAX_MESSAGES: int = 20
    CODE_MAX_MESSAGE_CHARS: int = 8000
    CODE_MAX_STREAMS_PER_USER: int = 1
    CODE_UPSTREAM_TIMEOUT_S: int = 30
    # Auth / refresh token settings
    ACCESS_TOKEN_MINUTES: int = 15
    ACCESS_TOKEN_SECONDS: int | None = None  # test override (minutes take precedence when unset)
    REFRESH_ABSOLUTE_HOURS: int = 8
    COOKIE_SECURE: bool = False
    # Auth hardening (Stage 2)
    ADMIN_INITIAL_PASSWORD: str | None = None  # required in production if no users exist
    LOGIN_FAILURE_LIMIT: int = 5
    LOGIN_LOCKOUT_MINUTES: int = 15
    # Audit integrity (Stage 4)
    AUDIT_HMAC_KEY: str | None = None  # optional keyed hashes for audit chain

    @model_validator(mode="after")
    def _validate_auth_hardening(self):
        # Production requires strong JWT_SECRET
        if self.AIRGAP_MODE == "production":
            if not self.JWT_SECRET or self.JWT_SECRET == "dev-secret-change-me" or len(self.JWT_SECRET) < 32:
                raise ValueError(
                    "JWT_SECRET must be set to a strong value (>=32 chars) in production"
                )
            if self.ADMIN_INITIAL_PASSWORD is None:
                raise ValueError(
                    "ADMIN_INITIAL_PASSWORD must be set in production mode"
                )
            if len(self.ADMIN_INITIAL_PASSWORD) < 12:
                raise ValueError(
                    "ADMIN_INITIAL_PASSWORD must be >=12 characters"
                )
        return self

    @model_validator(mode="after")
    def _guard_workspaces_root(self):
        import os
        root = os.path.realpath(self.WORKSPACES_ROOT)
        agent_ws = os.path.realpath(self.AGENT_WORKSPACE)
        here = os.path.realpath(".")
        for guarded in ("backend", "frontend"):
            inside = os.path.realpath(os.path.join(here, guarded))
            if root == inside or root.startswith(inside + os.sep):
                raise ValueError(
                    f"WORKSPACES_ROOT ({self.WORKSPACES_ROOT}) must be OUTSIDE the {guarded}/ tree")
        if root == agent_ws:
            raise ValueError("WORKSPACES_ROOT must differ from AGENT_WORKSPACE")
        return self

    model_config = SettingsConfigDict(env_file=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".env"))


settings = Settings()
