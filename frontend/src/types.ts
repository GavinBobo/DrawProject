export type NodeType = "milestone" | "lane" | "task";
export type EdgeType = "ownership" | "flow" | "reference";
export type TaskStatus = "todo" | "doing" | "blocked" | "done";

export interface GraphNode {
  id: string;
  project_id: string;
  parent_id: string | null;
  node_type: NodeType;
  title: string;
  description: string;
  depth: number;
  sort_key: number;
  path: string;
  start_date: string | null;
  end_date: string | null;
  status: TaskStatus | null;
  priority: string | null;
  assignee_id: string | null;
  color: string | null;
  progress: number | null;
  pos_x: number | null;
  pos_y: number | null;
  meta: Record<string, unknown>;
  version: number;
}

export interface GraphEdge {
  id: string;
  project_id: string;
  source_id: string;
  target_id: string;
  edge_type: EdgeType;
  flow_kind: string;
  label: string | null;
  style: Record<string, unknown>;
}

export interface MainPath {
  id: string;
  name: string;
  color: string;
  is_auto: boolean;
  node_ids: string[];
}

export interface Member {
  user_id: string;
  email: string;
  display_name: string;
  avatar_color: string;
  role: "owner" | "editor" | "viewer";
}

export interface Project {
  id: string;
  name: string;
  description: string;
  start_date: string | null;
  end_date: string | null;
  timezone: string;
  owner_id: string;
  graph_version: number;
  archived_at: string | null;
  created_at: string;
  role?: string | null;
  node_count?: number | null;
  done_count?: number | null;
  calendar?: WorkCalendar;
}

export interface GraphResponse {
  project: Project;
  graph_version: number;
  nodes: GraphNode[];
  edges: GraphEdge[];
  main_paths: MainPath[];
  members: Member[];
}

export interface User {
  id: string;
  email: string;
  display_name: string;
  avatar_color: string;
}

export interface TimelineBucket {
  key: string;
  label: string;
  start: string;
  end: string;
  total: number;
  done: number;
  children: TimelineBucket[];
}

export interface TimelineItem {
  id: string;
  title: string;
  node_type: NodeType;
  start: string;
  end: string;
  lane_id: string | null;
  lane_title: string;
  color: string | null;
  status: TaskStatus | null;
  progress: number | null;
  assignee_id: string | null;
}

export interface TimelineResponse {
  granularity: "year" | "month" | "week" | "day";
  range_start: string;
  range_end: string;
  buckets: TimelineBucket[];
  items: TimelineItem[];
  unscheduled: number;
}

export interface Activity {
  id: string;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  summary: string;
  created_at: string;
}

export interface Attachment {
  id: string;
  node_id: string;
  filename: string;
  content_type: string;
  size: number;
  uploaded_by: string | null;
  uploaded_by_name: string | null;
  created_at: string;
}

export type BatchOp =
  | { op: "node.create"; node: Record<string, unknown> }
  | { op: "node.update"; node_id: string; patch: Record<string, unknown> }
  | { op: "node.move"; node_id: string; parent_id: string | null; index: number }
  | { op: "node.delete"; node_id: string }
  | { op: "node.restore"; node_id: string }
  | { op: "edge.create"; edge: Record<string, unknown> }
  | { op: "edge.delete"; edge_id: string };

/** 底部工作表标签：看板 / 文档 / 表格 */
export type PageKind = "board" | "doc" | "sheet";

export interface PageMeta {
  id: string;
  project_id: string;
  kind: PageKind;
  title: string;
  sort_key: number;
  updated_at: string;
}

export interface PageDetail extends PageMeta {
  content: Record<string, unknown>;
}

export interface Comment {
  id: string;
  entity_type: "node" | "page";
  entity_id: string;
  author_id: string | null;
  author_name: string;
  body: string;
  mentions: string[];
  mention_names: string[];
  created_at: string;
}

export interface AppNotification {
  id: string;
  project_id: string;
  kind: "comment" | "mention" | "assign";
  title: string;
  body: string;
  link: string;
  entity_type: string;
  entity_id: string | null;
  read_at: string | null;
  created_at: string;
}

export interface WorkbenchTask {
  id: string;
  project_id: string;
  project_name: string;
  title: string;
  status: TaskStatus | null;
  start_date: string | null;
  end_date: string | null;
  lane_title: string;
  overdue: boolean;
  due_soon: boolean;
}

export interface Workbench {
  items: WorkbenchTask[];
  overdue: number;
  due_soon: number;
  unscheduled: number;
}

export interface WorkCalendar {
  workdays: number[];
  holidays: string[];
}

export interface ScheduleItem {
  node_id: string;
  title: string;
  duration: number;
  es: string;
  ef: string;
  ls: string;
  lf: string;
  float: number;
  critical: boolean;
}

export interface Schedule {
  project_start: string;
  project_end: string;
  workdays: number;
  items: ScheduleItem[];
  critical_ids: string[];
  scheduled: number;
  unscheduled: number;
}

export interface BaselineMeta {
  id: string;
  project_id: string;
  name: string;
  created_by: string | null;
  created_at: string;
  count: number;
}

export interface BaselineItem {
  node_id: string;
  title: string;
  start: string | null;
  end: string | null;
}

export interface BaselineDetail {
  id: string;
  project_id: string;
  name: string;
  created_at: string;
  items: BaselineItem[];
}

export interface SearchNodeHit {
  id: string;
  project_id: string;
  project_name: string;
  title: string;
  node_type: NodeType;
  status: TaskStatus | null;
  start_date: string | null;
}

export interface SearchPageHit {
  id: string;
  project_id: string;
  project_name: string;
  kind: PageKind;
  title: string;
  snippet: string;
}

export interface SearchResult {
  query: string;
  nodes: SearchNodeHit[];
  pages: SearchPageHit[];
}
