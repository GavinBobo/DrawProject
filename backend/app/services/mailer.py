"""邮件通知：Outlook / Microsoft 365 走 SMTP（smtp.office365.com:587 + STARTTLS）。

没配置 SMTP 时静默跳过，站内通知照常。真实发送放到线程里，别阻塞请求。
"""

from __future__ import annotations

import asyncio
import logging
import smtplib
from email.message import EmailMessage

from app.core.config import settings

logger = logging.getLogger("pfb.mail")


def render_mention_mail(
    *,
    project_name: str,
    actor_name: str,
    target_label: str,
    excerpt: str,
    link: str,
) -> tuple[str, str]:
    subject = f"[{project_name}] {actor_name} 在「{target_label}」里提到了你"
    text = (
        f"{actor_name} 在项目「{project_name}」的「{target_label}」中提到了你：\n\n"
        f"{excerpt}\n\n"
        f"打开查看：{link}\n\n"
        "—— 项目看板（此邮件由系统自动发送）"
    )
    return subject, text


def render_comment_mail(
    *,
    project_name: str,
    actor_name: str,
    target_label: str,
    excerpt: str,
    link: str,
) -> tuple[str, str]:
    subject = f"[{project_name}] 「{target_label}」有新的评论"
    text = (
        f"{actor_name} 评论了项目「{project_name}」的「{target_label}」：\n\n"
        f"{excerpt}\n\n"
        f"打开查看：{link}\n\n"
        "—— 项目看板（此邮件由系统自动发送）"
    )
    return subject, text


def _send_sync(to: str, subject: str, text: str) -> None:
    message = EmailMessage()
    message["From"] = settings.smtp_from or settings.smtp_user
    message["To"] = to
    message["Subject"] = subject
    message.set_content(text)
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=settings.smtp_timeout) as smtp:
        smtp.ehlo()
        if settings.smtp_starttls:
            smtp.starttls()
            smtp.ehlo()
        smtp.login(settings.smtp_user, settings.smtp_password)
        smtp.send_message(message)


async def send_mail(to: str, subject: str, text: str) -> bool:
    """返回是否真的发出去了；没配置或失败都返回 False，不抛异常。"""
    if not settings.mail_enabled or not to:
        logger.info("mail skipped (not configured or empty recipient) to=%s", to)
        return False
    try:
        await asyncio.to_thread(_send_sync, to, subject, text)
        return True
    except Exception:  # noqa: BLE001 - 邮件失败不能影响主流程
        logger.exception("mail send failed to=%s", to)
        return False
