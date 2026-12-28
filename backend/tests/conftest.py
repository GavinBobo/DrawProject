import os

os.environ.setdefault(
    "PFB_DATABASE_URL", "postgresql+asyncpg://pfb:pfb@localhost:55432/pfb_test"
)
os.environ.setdefault("PFB_RATE_LIMIT_ENABLED", "false")

import pytest  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402

from app.core.config import settings  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Base  # noqa: E402


def pytest_sessionstart(session) -> None:  # noqa: ARG001
    db_name = settings.database_url_sync.rsplit("/", 1)[-1]
    admin_url = settings.database_url_sync.rsplit("/", 1)[0] + "/postgres"
    admin = create_engine(admin_url, isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        exists = conn.execute(
            text("SELECT 1 FROM pg_database WHERE datname = :name"), {"name": db_name}
        ).scalar()
        if not exists:
            conn.execute(text(f'CREATE DATABASE "{db_name}"'))
    admin.dispose()

    engine = create_engine(settings.database_url_sync)
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    engine.dispose()


@pytest.fixture(scope="session")
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture(autouse=True)
async def _reset_database():
    from sqlalchemy import text

    from app.core import ratelimit

    ratelimit.reset()
    from app.db import SessionLocal

    async with SessionLocal() as session:
        await session.execute(
            text(
                "TRUNCATE users, projects, project_members, nodes, edges, "
                "main_paths, main_path_nodes, activities, attachments, pages, share_links "
                "RESTART IDENTITY CASCADE"
            )
        )
        await session.commit()
    yield
    from app.db import engine

    await engine.dispose()


@pytest.fixture
async def client():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test/api/v1") as c:
        yield c


async def register(client: AsyncClient, email: str, name: str) -> dict[str, str]:
    response = await client.post(
        "/auth/register", json={"email": email, "password": "secret123", "display_name": name}
    )
    assert response.status_code == 201, response.text
    token = response.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
async def auth(client: AsyncClient) -> dict[str, str]:
    return await register(client, "owner@example.com", "项目负责人")
