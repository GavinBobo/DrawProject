from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="PFB_", extra="ignore")

    app_name: str = "Project Flow Board API"
    database_url: str = "postgresql+asyncpg://pfb:pfb@localhost:55432/pfb"
    jwt_secret: str = "dev-secret-change-me-in-production"
    jwt_algorithm: str = "HS256"
    env: str = "dev"
    access_token_minutes: int = 60 * 12
    max_depth: int = 5
    rate_limit_enabled: bool = True
    login_rate_limit: int = 5
    api_rate_limit: int = 100
    cors_origins: list[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
        "http://localhost:8080",
        "http://127.0.0.1:8080",
    ]

    @property
    def database_url_sync(self) -> str:
        return self.database_url.replace("+asyncpg", "+psycopg2")


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()


def assert_secure_secret(secret: str, env: str) -> None:
    """生产环境必须使用足够长的 JWT 密钥（HS256 建议 >= 32 字节）。"""
    if env.lower() in ("prod", "production") and len(secret) < 32:
        raise RuntimeError(
            "PFB_JWT_SECRET 太短：生产环境要求至少 32 个字符，请通过环境变量注入随机密钥"
        )

