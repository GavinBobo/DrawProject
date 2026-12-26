import uuid

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.security import create_access_token, hash_password, verify_password
from app.db import get_session
from app.errors import AppError, invalid
from app.models import User
from app.schemas import LoginIn, RegisterIn, TokenOut, UserOut

router = APIRouter(prefix="/auth", tags=["auth"])

AVATAR_COLORS = ["#4F86F7", "#E5484D", "#12A594", "#F76B15", "#8E4EC6", "#E93D82", "#F5D90A"]


@router.post("/register", response_model=TokenOut, status_code=201)
async def register(payload: RegisterIn, session: AsyncSession = Depends(get_session)) -> TokenOut:
    email = payload.email.strip().lower()
    if "@" not in email:
        raise invalid("邮箱格式不正确")
    exists = (await session.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if exists:
        raise AppError("EMAIL_TAKEN", "该邮箱已注册", 409)
    user = User(
        id=uuid.uuid4(),
        email=email,
        password_hash=hash_password(payload.password),
        display_name=payload.display_name.strip(),
        avatar_color=AVATAR_COLORS[len(email) % len(AVATAR_COLORS)],
    )
    session.add(user)
    await session.commit()
    return TokenOut(access_token=create_access_token(str(user.id)), user=UserOut.model_validate(user))


@router.post("/login", response_model=TokenOut)
async def login(payload: LoginIn, session: AsyncSession = Depends(get_session)) -> TokenOut:
    email = payload.email.strip().lower()
    user = (await session.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if not user or not verify_password(payload.password, user.password_hash):
        raise AppError("UNAUTHORIZED", "邮箱或密码错误", 401)
    return TokenOut(access_token=create_access_token(str(user.id)), user=UserOut.model_validate(user))


@router.get("/me", response_model=UserOut)
async def me(user: User = Depends(get_current_user)) -> UserOut:
    return UserOut.model_validate(user)
