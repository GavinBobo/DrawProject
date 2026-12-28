import logging
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app.api import (
    routes_attachments,
    routes_auth,
    routes_batch,
    routes_comments,
    routes_edges,
    routes_export,
    routes_main_paths,
    routes_members,
    routes_nodes,
    routes_pages,
    routes_projects,
    routes_schedule,
    routes_search,
    routes_share,
    routes_timeline,
)
from app.core.config import assert_secure_secret, settings
from app.core.ratelimit import hit as rate_hit
from app.errors import AppError

logging.basicConfig(
    level=logging.INFO,
    format='{"time":"%(asctime)s","level":"%(levelname)s","logger":"%(name)s","msg":"%(message)s"}',
)
logger = logging.getLogger("pfb")
assert_secure_secret(settings.jwt_secret, settings.env)
if len(settings.jwt_secret) < 32:
    logger.warning("PFB_JWT_SECRET 长度不足 32，仅建议用于本地开发")

app = FastAPI(title=settings.app_name, version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1):\d+",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

AUTH_PATHS = ("/api/v1/auth/login", "/api/v1/auth/register")


@app.middleware("http")
async def rate_limit_middleware(request: Request, call_next):
    if not settings.rate_limit_enabled:
        return await call_next(request)
    path = request.url.path
    if path.startswith(("/healthz", "/readyz", "/assets", "/static")) or path == "/":
        return await call_next(request)

    host = request.client.host if request.client else "unknown"
    if path in AUTH_PATHS:
        allowed = rate_hit(f"auth:{host}", settings.login_rate_limit)
    else:
        header = request.headers.get("authorization") or ""
        token = header[7:].strip() if header.lower().startswith("bearer ") else ""
        from app.core.security import decode_token

        subject = decode_token(token) if token else None
        allowed = rate_hit(f"api:{subject or host}", settings.api_rate_limit)

    if not allowed:
        return JSONResponse(
            status_code=429,
            content={
                "code": "RATE_LIMITED",
                "message": "请求过于频繁，请稍后再试",
                "details": {"path": path},
            },
            headers={"Retry-After": "60"},
        )
    return await call_next(request)


@app.exception_handler(AppError)
async def app_error_handler(request: Request, exc: AppError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"code": exc.code, "message": exc.message, "details": exc.details},
    )


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content={
            "code": "VALIDATION_ERROR",
            "message": "请求参数校验失败",
            "details": {"errors": exc.errors()},
        },
    )


@app.exception_handler(Exception)
async def unhandled_handler(request: Request, exc: Exception) -> JSONResponse:
    logger.exception("unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=500,
        content={"code": "INTERNAL_ERROR", "message": "服务器内部错误", "details": {}},
    )


for router in (
    routes_attachments.router,
    routes_auth.router,
    routes_projects.router,
    routes_nodes.router,
    routes_edges.router,
    routes_batch.router,
    routes_comments.router,
    routes_timeline.router,
    routes_main_paths.router,
    routes_members.router,
    routes_pages.router,
    routes_schedule.router,
    routes_search.router,
    routes_share.router,
    routes_export.router,
):
    app.include_router(router, prefix="/api/v1")


@app.get("/healthz", tags=["ops"])
async def healthz() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/readyz", tags=["ops"])
async def readyz() -> dict[str, str]:
    from sqlalchemy import text

    from app.db import SessionLocal

    async with SessionLocal() as session:
        await session.execute(text("SELECT 1"))
    return {"status": "ready"}


_dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if _dist.is_dir():

    @app.get("/share/{token}", include_in_schema=False)
    async def share_spa(token: str):
        """让 /share/xxx 直接访问时也返回前端入口，由前端按路径渲染只读页。"""
        from fastapi.responses import FileResponse

        index = _dist / "index.html"
        if not index.is_file():
            return JSONResponse(status_code=404, content={"code": "NOT_FOUND", "message": "前端未构建"})
        return FileResponse(str(index))

    app.mount("/", StaticFiles(directory=str(_dist), html=True), name="frontend")
