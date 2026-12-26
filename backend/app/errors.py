from typing import Any


class AppError(Exception):
    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = 400,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.details = details or {}


def not_found(message: str = "对象不存在") -> AppError:
    return AppError("NOT_FOUND", message, 404)


def forbidden(message: str = "没有权限执行该操作") -> AppError:
    return AppError("FORBIDDEN", message, 403)


def invalid(message: str, details: dict[str, Any] | None = None) -> AppError:
    return AppError("VALIDATION_ERROR", message, 422, details)


def conflict(code: str, message: str, details: dict[str, Any] | None = None) -> AppError:
    return AppError(code, message, 409, details)

