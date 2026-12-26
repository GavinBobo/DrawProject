from datetime import date, datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

NodeType = Literal["milestone", "lane", "task"]
EdgeType = Literal["ownership", "flow", "reference"]
Status = Literal["todo", "doing", "blocked", "done"]
Role = Literal["owner", "editor", "viewer"]


class ORMOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class UserOut(ORMOut):
    id: UUID
    email: str
    display_name: str
    avatar_color: str


class RegisterIn(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=6, max_length=72)
    display_name: str = Field(min_length=1, max_length=80)


class LoginIn(BaseModel):
    email: str
    password: str


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    start_date: date | None = None
    end_date: date | None = None
    timezone: str = "Asia/Shanghai"
    template_lanes: list[str] | None = None


class ProjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    timezone: str | None = None


class ProjectOut(ORMOut):
    id: UUID
    name: str
    description: str
    start_date: date | None
    end_date: date | None
    timezone: str
    owner_id: UUID
    graph_version: int
    archived_at: datetime | None
    created_at: datetime
    role: str | None = None
    node_count: int | None = None
    done_count: int | None = None


class NodeOut(ORMOut):
    id: UUID
    project_id: UUID
    parent_id: UUID | None
    node_type: str
    title: str
    description: str
    depth: int
    sort_key: int
    path: str
    start_date: date | None
    end_date: date | None
    status: str | None
    priority: str | None
    assignee_id: UUID | None
    color: str | None
    progress: int | None
    pos_x: float | None
    pos_y: float | None
    meta: dict[str, Any]
    version: int


class NodeCreate(BaseModel):
    id: UUID | None = None
    node_type: NodeType = "task"
    title: str = Field(default="新任务", max_length=200)
    description: str = ""
    parent_id: UUID | None = None
    index: int | None = None
    start_date: date | None = None
    end_date: date | None = None
    status: Status | None = None
    priority: str | None = None
    assignee_id: UUID | None = None
    color: str | None = None
    progress: int | None = None
    pos_x: float | None = None
    pos_y: float | None = None
    meta: dict[str, Any] = Field(default_factory=dict)


class NodeUpdate(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    description: str | None = None
    parent_id: UUID | None = None
    start_date: date | None = None
    end_date: date | None = None
    status: Status | None = None
    priority: str | None = None
    assignee_id: UUID | None = None
    color: str | None = None
    progress: int | None = None
    pos_x: float | None = None
    pos_y: float | None = None
    meta: dict[str, Any] | None = None


class NodeMove(BaseModel):
    parent_id: UUID | None = None
    index: int = 0


class EdgeOut(ORMOut):
    id: UUID
    project_id: UUID
    source_id: UUID
    target_id: UUID
    edge_type: str
    flow_kind: str
    label: str | None
    style: dict[str, Any]


class EdgeCreate(BaseModel):
    id: UUID | None = None
    source_id: UUID
    target_id: UUID
    edge_type: EdgeType = "flow"
    flow_kind: Literal["FS", "SS", "FF", "SF"] = "FS"
    label: str | None = Field(default=None, max_length=120)
    style: dict[str, Any] = Field(default_factory=dict)


class EdgeUpdate(BaseModel):
    edge_type: EdgeType | None = None
    flow_kind: Literal["FS", "SS", "FF", "SF"] | None = None
    label: str | None = None
    style: dict[str, Any] | None = None


class MainPathOut(BaseModel):
    id: UUID
    name: str
    color: str
    is_auto: bool
    node_ids: list[UUID]


class MainPathCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    color: str = "#E5484D"
    node_ids: list[UUID] = Field(default_factory=list)


class MainPathUpdate(BaseModel):
    name: str | None = None
    color: str | None = None
    node_ids: list[UUID] | None = None


class MemberOut(BaseModel):
    user_id: UUID
    email: str
    display_name: str
    avatar_color: str
    role: str


class MemberAdd(BaseModel):
    email: str
    role: Role = "editor"


class MemberUpdate(BaseModel):
    role: Role


class GraphOut(BaseModel):
    project: ProjectOut
    graph_version: int
    nodes: list[NodeOut]
    edges: list[EdgeOut]
    main_paths: list[MainPathOut]
    members: list[MemberOut]


class BatchOp(BaseModel):
    op: str
    node_id: UUID | None = None
    edge_id: UUID | None = None
    node: NodeCreate | None = None
    edge: EdgeCreate | None = None
    patch: dict[str, Any] | None = None
    parent_id: UUID | None = None
    index: int | None = None


class BatchIn(BaseModel):
    base_version: int | None = None
    ops: list[BatchOp] = Field(default_factory=list)


class BatchOut(BaseModel):
    graph_version: int
    applied: int


class TimelineBucket(BaseModel):
    key: str
    label: str
    start: date
    end: date
    total: int = 0
    done: int = 0
    children: list["TimelineBucket"] = Field(default_factory=list)


class TimelineItem(BaseModel):
    id: UUID
    title: str
    node_type: str
    start: date
    end: date
    lane_id: UUID | None
    lane_title: str
    color: str | None
    status: str | None
    progress: int | None
    assignee_id: UUID | None


class TimelineOut(BaseModel):
    granularity: str
    range_start: date
    range_end: date
    buckets: list[TimelineBucket]
    items: list[TimelineItem]
    unscheduled: int


class ActivityOut(ORMOut):
    id: UUID
    actor_id: UUID | None
    actor_name: str | None = None
    action: str
    entity_type: str
    entity_id: UUID
    summary: str
    created_at: datetime


class ShareLinkCreate(BaseModel):
    expires_in_days: int | None = Field(default=30, ge=1, le=365)


class ShareLinkOut(BaseModel):
    id: UUID
    token: str
    url_path: str
    expires_at: datetime | None
    revoked_at: datetime | None
    created_at: datetime
    last_used_at: datetime | None


class SharedGraphOut(BaseModel):
    project: ProjectOut
    graph_version: int
    nodes: list[NodeOut]
    edges: list[EdgeOut]
    main_paths: list[MainPathOut]
    members: list[MemberOut]
    read_only: bool = True


class AttachmentOut(BaseModel):
    id: UUID
    node_id: UUID
    filename: str
    content_type: str
    size: int
    uploaded_by: UUID | None
    uploaded_by_name: str | None = None
    created_at: datetime
