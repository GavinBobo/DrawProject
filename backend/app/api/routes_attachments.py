from pathlib import Path
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, File, UploadFile
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_project
from app.db import get_session
from app.errors import AppError, not_found
from app.models import Attachment, User
from app.schemas import AttachmentOut
from app.services import graph as graph_service

router = APIRouter(tags=["attachments"])

MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024


def _out(attachment: Attachment, uploader: str | None = None) -> AttachmentOut:
    return AttachmentOut(
        id=attachment.id,
        node_id=attachment.node_id,
        filename=attachment.filename,
        content_type=attachment.content_type,
        size=attachment.size,
        uploaded_by=attachment.uploaded_by,
        uploaded_by_name=uploader,
        created_at=attachment.created_at,
    )


@router.get("/nodes/{node_id}/attachments", response_model=list[AttachmentOut])
async def list_attachments(
    node_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[AttachmentOut]:
    node = await graph_service.get_node(session, node_id)
    await require_project(session, node.project_id, user)
    rows = (
        await session.execute(
            select(Attachment, User.display_name)
            .outerjoin(User, User.id == Attachment.uploaded_by)
            .where(Attachment.node_id == node_id)
            .order_by(Attachment.created_at)
        )
    ).all()
    return [_out(attachment, name) for attachment, name in rows]


@router.post("/nodes/{node_id}/attachments", response_model=AttachmentOut, status_code=201)
async def upload_attachment(
    node_id: UUID,
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> AttachmentOut:
    node = await graph_service.get_node(session, node_id)
    await require_project(session, node.project_id, user, "editor")

    payload = await file.read(MAX_ATTACHMENT_BYTES + 1)
    if not payload:
        raise AppError("EMPTY_FILE", "附件内容为空", 422)
    if len(payload) > MAX_ATTACHMENT_BYTES:
        raise AppError("FILE_TOO_LARGE", "附件不能超过 20MB", 413)

    filename = Path(file.filename or "attachment").name.strip()[:255] or "attachment"
    attachment = Attachment(
        node_id=node.id,
        filename=filename,
        content_type=file.content_type or "application/octet-stream",
        size=len(payload),
        data=payload,
        uploaded_by=user.id,
    )
    session.add(attachment)
    await session.commit()
    await session.refresh(attachment)
    return _out(attachment, user.display_name)


@router.get("/attachments/{attachment_id}")
async def download_attachment(
    attachment_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> Response:
    attachment = await session.get(Attachment, attachment_id)
    if not attachment:
        raise not_found("附件不存在")
    node = await graph_service.get_node(session, attachment.node_id)
    await require_project(session, node.project_id, user)
    return Response(
        content=attachment.data,
        media_type=attachment.content_type,
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(attachment.filename)}"
        },
    )


@router.delete("/attachments/{attachment_id}", status_code=204)
async def delete_attachment(
    attachment_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> None:
    attachment = await session.get(Attachment, attachment_id)
    if not attachment:
        raise not_found("附件不存在")
    node = await graph_service.get_node(session, attachment.node_id)
    await require_project(session, node.project_id, user, "editor")
    await session.delete(attachment)
    await session.commit()
