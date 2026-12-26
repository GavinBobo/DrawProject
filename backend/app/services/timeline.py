from __future__ import annotations

from datetime import date, timedelta
from uuid import UUID

from app.models import Node
from app.schemas import TimelineBucket, TimelineItem, TimelineOut


def _month_end(year: int, month: int) -> date:
    if month == 12:
        return date(year, 12, 31)
    return date(year, month + 1, 1) - timedelta(days=1)


def _week_start(day: date) -> date:
    return day - timedelta(days=day.weekday())


def _week_label(day: date) -> str:
    iso = day.isocalendar()
    return f"W{iso[1]:02d}"


def _overlaps(item_start: date, item_end: date, bucket_start: date, bucket_end: date) -> bool:
    return item_start <= bucket_end and item_end >= bucket_start


def build_timeline(
    nodes: list[Node], granularity: str, range_start: date, range_end: date
) -> TimelineOut:
    by_id = {n.id: n for n in nodes}

    def lane_of(node: Node) -> tuple[UUID | None, str]:
        cursor = node
        while cursor is not None and cursor.node_type == "task":
            parent = by_id.get(cursor.parent_id) if cursor.parent_id else None
            if parent is None:
                break
            cursor = parent
        if cursor is not None and cursor.node_type == "lane":
            return cursor.id, cursor.title
        return None, ""

    items: list[TimelineItem] = []
    unscheduled = 0
    for node in nodes:
        if node.node_type == "milestone":
            continue
        if node.start_date is None:
            if node.node_type == "task":
                unscheduled += 1
            continue
        start = node.start_date
        end = node.end_date or node.start_date
        if not _overlaps(start, end, range_start, range_end):
            continue
        lane_id, lane_title = lane_of(node)
        items.append(
            TimelineItem(
                id=node.id,
                title=node.title,
                node_type=node.node_type,
                start=start,
                end=end,
                lane_id=lane_id,
                lane_title=lane_title,
                color=node.color,
                status=node.status,
                progress=node.progress,
                assignee_id=node.assignee_id,
            )
        )

    buckets: list[TimelineBucket] = []

    def fill(bucket: TimelineBucket) -> None:
        total = done = 0
        for item in items:
            if _overlaps(item.start, item.end, bucket.start, bucket.end):
                total += 1
                if item.status == "done":
                    done += 1
        bucket.total = total
        bucket.done = done

    if granularity == "year":
        year = range_start.year
        while year <= range_end.year:
            bucket = TimelineBucket(
                key=str(year),
                label=f"{year}年",
                start=max(date(year, 1, 1), range_start),
                end=min(date(year, 12, 31), range_end),
            )
            for month in range(1, 13):
                m_start = date(year, month, 1)
                if m_start > range_end or _month_end(year, month) < range_start:
                    continue
                child = TimelineBucket(
                    key=f"{year}-{month:02d}",
                    label=f"{month}月",
                    start=max(m_start, range_start),
                    end=min(_month_end(year, month), range_end),
                )
                fill(child)
                bucket.children.append(child)
            fill(bucket)
            buckets.append(bucket)
            year += 1
    elif granularity == "week":
        cursor = range_start
        while cursor <= range_end:
            w_start = _week_start(cursor)
            w_end = w_start + timedelta(days=6)
            bucket = TimelineBucket(
                key=f"{w_start.isocalendar()[0]}-{_week_label(w_start)}",
                label=f"{w_start.month}/{w_start.day} 周",
                start=max(w_start, range_start),
                end=min(w_end, range_end),
            )
            for offset in range(7):
                day = w_start + timedelta(days=offset)
                if day < range_start or day > range_end:
                    continue
                child = TimelineBucket(
                    key=day.isoformat(),
                    label=f"{day.day}",
                    start=day,
                    end=day,
                )
                fill(child)
                bucket.children.append(child)
            fill(bucket)
            buckets.append(bucket)
            cursor = w_end + timedelta(days=1)
    elif granularity == "day":
        cursor = range_start
        while cursor <= range_end:
            bucket = TimelineBucket(
                key=cursor.isoformat(),
                label=f"{cursor.month}/{cursor.day}",
                start=cursor,
                end=cursor,
            )
            fill(bucket)
            buckets.append(bucket)
            cursor += timedelta(days=1)
    else:  # month
        year, month = range_start.year, range_start.month
        while (year, month) <= (range_end.year, range_end.month):
            m_start = date(year, month, 1)
            m_end = _month_end(year, month)
            bucket = TimelineBucket(
                key=f"{year}-{month:02d}",
                label=f"{year}年{month}月",
                start=max(m_start, range_start),
                end=min(m_end, range_end),
            )
            cursor = max(_week_start(m_start), range_start)
            while cursor <= min(m_end, range_end):
                w_end = cursor + timedelta(days=6)
                child = TimelineBucket(
                    key=f"{cursor.isocalendar()[0]}-{_week_label(cursor)}",
                    label=_week_label(cursor),
                    start=cursor,
                    end=min(w_end, m_end, range_end),
                )
                fill(child)
                bucket.children.append(child)
                cursor = w_end + timedelta(days=1)
            fill(bucket)
            buckets.append(bucket)
            month += 1
            if month > 12:
                month = 1
                year += 1

    return TimelineOut(
        granularity=granularity,
        range_start=range_start,
        range_end=range_end,
        buckets=buckets,
        items=items,
        unscheduled=unscheduled,
    )
