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
