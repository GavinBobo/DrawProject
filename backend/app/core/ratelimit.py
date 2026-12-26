"""Tiny in-process sliding-window rate limiter.

Good enough for a single-instance deployment. If the API is scaled out,
swap this for Redis (same `hit` signature).
"""

from __future__ import annotations

import time
from collections import deque
from threading import Lock

_windows: dict[str, deque[float]] = {}
_lock = Lock()


def hit(key: str, limit: int, window_seconds: int = 60) -> bool:
    """Record one hit; return False when the caller is over the limit."""
    if limit <= 0:
        return True
    now = time.monotonic()
    with _lock:
        bucket = _windows.setdefault(key, deque())
        while bucket and now - bucket[0] > window_seconds:
            bucket.popleft()
        if len(bucket) >= limit:
            return False
        bucket.append(now)
        return True


def reset() -> None:
    with _lock:
        _windows.clear()
