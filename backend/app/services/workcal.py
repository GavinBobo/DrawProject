"""工作日历：周末、节假日不排工期，CPM 和工期计算都基于它。"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

DEFAULT_WORKDAYS = [1, 2, 3, 4, 5]  # 周一到周五（1=周一 … 7=周日）


def normalize(calendar: dict[str, Any] | None) -> tuple[set[int], set[date]]:
    data = calendar or {}
    workdays = data.get("workdays")
    if not isinstance(workdays, list) or not workdays:
        workdays = DEFAULT_WORKDAYS
    days = {int(value) for value in workdays if 1 <= int(value) <= 7}
    if not days:
        days = set(DEFAULT_WORKDAYS)
    holidays: set[date] = set()
    for raw in data.get("holidays") or []:
        try:
            holidays.add(date.fromisoformat(str(raw)[:10]))
        except ValueError:
            continue
    return days, holidays


def is_workday(day: date, calendar: dict[str, Any] | None) -> bool:
    workdays, holidays = normalize(calendar)
    return day.isoweekday() in workdays and day not in holidays


def next_workday(day: date, calendar: dict[str, Any] | None) -> date:
    cursor = day
    for _ in range(3660):
        if is_workday(cursor, calendar):
            return cursor
        cursor += timedelta(days=1)
    return cursor


def add_workdays(day: date, offset: int, calendar: dict[str, Any] | None) -> date:
    """从 day 起（含当天）往后数 offset+1 个工作日后的日期；offset=0 就是当天或之后第一个工作日。"""
    cursor = next_workday(day, calendar)
    remaining = max(offset, 0)
    while remaining > 0:
        cursor += timedelta(days=1)
        if is_workday(cursor, calendar):
            remaining -= 1
    return cursor


def sub_workdays(day: date, offset: int, calendar: dict[str, Any] | None) -> date:
    """从 day 往前退 offset 个工作日。"""
    cursor = day
    while not is_workday(cursor, calendar):
        cursor -= timedelta(days=1)
    remaining = max(offset, 0)
    while remaining > 0:
        cursor -= timedelta(days=1)
        if is_workday(cursor, calendar):
            remaining -= 1
    return cursor


def workdays_between(start: date, end: date, calendar: dict[str, Any] | None) -> int:
    """[start, end] 之间有多少个工作日（含首尾）；end < start 返回 0。"""
    if end < start:
        return 0
    count = 0
    cursor = start
    guard = 0
    while cursor <= end and guard < 20000:
        if is_workday(cursor, calendar):
            count += 1
        cursor += timedelta(days=1)
        guard += 1
    return count


def duration(start: date, end: date, calendar: dict[str, Any] | None) -> int:
    """工期（工作日数），至少 1，避免纯周末任务算出 0。"""
    return max(workdays_between(start, end, calendar), 1)
