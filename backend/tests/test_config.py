import pytest

from app.core.config import assert_secure_secret

pytestmark = pytest.mark.anyio


async def test_short_secret_is_rejected_in_production():
    with pytest.raises(RuntimeError):
        assert_secure_secret("short-secret", "production")


async def test_long_secret_passes_in_production():
    assert_secure_secret("x" * 32, "production")


async def test_short_secret_allowed_in_dev():
    assert_secure_secret("dev", "dev") is None
