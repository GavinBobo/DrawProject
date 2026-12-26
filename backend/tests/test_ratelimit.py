import pytest

from app.core import ratelimit
from app.core.config import settings
from tests.conftest import register

pytestmark = pytest.mark.anyio


async def test_login_is_rate_limited_per_ip(client):
    ratelimit.reset()
    settings.rate_limit_enabled = True
    settings.login_rate_limit = 3
    try:
        for _ in range(3):
            response = await client.post(
                "/auth/login", json={"email": "nobody@example.com", "password": "bad"}
            )
            assert response.status_code == 401

        blocked = await client.post(
            "/auth/login", json={"email": "nobody@example.com", "password": "bad"}
        )
        assert blocked.status_code == 429
        assert blocked.json()["code"] == "RATE_LIMITED"
        assert blocked.headers["retry-after"] == "60"
    finally:
        settings.rate_limit_enabled = False
        settings.login_rate_limit = 5
        ratelimit.reset()


async def test_api_is_rate_limited_per_user(client):
    headers = await register(client, "limited@example.com", "限流用户")
    ratelimit.reset()
    settings.rate_limit_enabled = True
    settings.api_rate_limit = 3
    try:
        for _ in range(3):
            ok = await client.get("/projects", headers=headers)
            assert ok.status_code == 200
        blocked = await client.get("/projects", headers=headers)
        assert blocked.status_code == 429
        assert blocked.json()["code"] == "RATE_LIMITED"
    finally:
        settings.rate_limit_enabled = False
        settings.api_rate_limit = 100
        ratelimit.reset()


async def test_rate_limiter_window_is_per_key():
    ratelimit.reset()
    assert ratelimit.hit("a", 2) is True
    assert ratelimit.hit("a", 2) is True
    assert ratelimit.hit("a", 2) is False
    assert ratelimit.hit("b", 2) is True
    ratelimit.reset()
