import type {
  AppNotification,
  Activity,
  Attachment,
  BaselineDetail,
  BaselineMeta,
  BatchOp,
  Comment,
  GraphResponse,
  Member,
  PageDetail,
  PageKind,
  PageMeta,
  Project,
  Schedule,
  SearchResult,
  TimelineResponse,
  User,
  WorkCalendar,
  Workbench,
} from "./types";

const BASE = "/api/v1";
const TOKEN_KEY = "pfb_token";

/** 当前客户端读到的项目图版本；写操作自动带上，服务端据此判断被别人改过 */
let baseVersionHint: number | null = null;

export function setBaseVersion(version: number | null) {
  baseVersionHint = version;
}

export class ApiError extends Error {
  code: string;
  details: Record<string, unknown>;

  constructor(message: string, code = "ERROR", details: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const method = (init.method ?? "GET").toUpperCase();
  if (baseVersionHint != null && method !== "GET") {
    headers["X-PFB-Base-Version"] = String(baseVersionHint);
  }

  const response = await fetch(`${BASE}${path}`, { ...init, headers: { ...headers, ...(init.headers || {}) } });
  if (response.status === 401) {
    setToken(null);
    window.dispatchEvent(new Event("pfb:unauthorized"));
  }
  if (!response.ok) {
    let payload: { message?: string; code?: string; details?: Record<string, unknown> } = {};
    try {
      payload = await response.json();
    } catch {
      payload = { message: response.statusText };
    }
    throw new ApiError(payload.message || "请求失败", payload.code, payload.details || {});
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

async function publicRequest<T>(path: string): Promise<T> {
  const response = await fetch(`${BASE}${path}`);
  if (!response.ok) {
    let payload: { message?: string; code?: string; details?: Record<string, unknown> } = {};
    try {
      payload = await response.json();
    } catch {
      payload = { message: response.statusText };
    }
    throw new ApiError(payload.message || "请求失败", payload.code, payload.details || {});
  }
  return (await response.json()) as T;
}

export const api = {
  login: (email: string, password: string) =>
    request<{ access_token: string; user: User }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  register: (email: string, password: string, display_name: string) =>
    request<{ access_token: string; user: User }>("/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password, display_name }),
    }),

  me: () => request<User>("/auth/me"),

  listProjects: () => request<Project[]>("/projects"),

  createProject: (input: {
    name: string;
    description?: string;
    start_date?: string | null;
    end_date?: string | null;
    template_lanes?: string[];
  }) => request<GraphResponse>("/projects", { method: "POST", body: JSON.stringify(input) }),

  getGraph: (projectId: string) => request<GraphResponse>(`/projects/${projectId}/graph`),

  getVersion: (projectId: string) =>
    request<{ graph_version: number }>(`/projects/${projectId}/version`),

  getTimeline: (projectId: string, granularity: string) =>
    request<TimelineResponse>(`/projects/${projectId}/timeline?granularity=${granularity}`),

  createNode: (projectId: string, payload: Record<string, unknown>) =>
    request<import("./types").GraphNode>(`/projects/${projectId}/nodes`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateNode: (nodeId: string, patch: Record<string, unknown>) =>
    request(`/nodes/${nodeId}`, { method: "PATCH", body: JSON.stringify(patch) }),

  moveNode: (nodeId: string, parentId: string | null, index: number) =>
    request(`/nodes/${nodeId}/move`, {
      method: "PATCH",
      body: JSON.stringify({ parent_id: parentId, index }),
    }),

  deleteNode: (nodeId: string) => request(`/nodes/${nodeId}`, { method: "DELETE" }),

  createEdge: (projectId: string, payload: Record<string, unknown>) =>
    request(`/projects/${projectId}/edges`, { method: "POST", body: JSON.stringify(payload) }),

  updateEdge: (edgeId: string, patch: Record<string, unknown>) =>
    request(`/edges/${edgeId}`, { method: "PATCH", body: JSON.stringify(patch) }),

  deleteEdge: (edgeId: string) => request(`/edges/${edgeId}`, { method: "DELETE" }),

  batch: (projectId: string, ops: BatchOp[]) =>
    request<{ graph_version: number; applied: number }>(`/projects/${projectId}/batch`, {
      method: "POST",
      body: JSON.stringify({ ops }),
    }),

  autoMainPath: (projectId: string) =>
    request(`/projects/${projectId}/main-paths/auto`, { method: "POST" }),

  getSharedGraph: (token: string) => publicRequest<GraphResponse>(`/share/${token}/graph`),

  getSharedTimeline: (token: string, granularity: string) =>
    publicRequest<TimelineResponse>(`/share/${token}/timeline?granularity=${granularity}`),

  listShareLinks: (projectId: string) =>
    request<{ id: string; token: string; url_path: string; expires_at: string | null; created_at: string }[]>(
      `/projects/${projectId}/share-links`,
    ),

  createShareLink: (projectId: string, expiresInDays: number | null) =>
    request<{ id: string; token: string; url_path: string; expires_at: string | null }>(
      `/projects/${projectId}/share-links`,
      { method: "POST", body: JSON.stringify({ expires_in_days: expiresInDays }) },
    ),

  revokeShareLink: (linkId: string) =>
    request(`/share-links/${linkId}`, { method: "DELETE" }),

  exportProject: async (projectId: string, format: "md" | "csv" | "json"): Promise<Blob> => {
    const token = getToken();
    const response = await fetch(`${BASE}/projects/${projectId}/export?format=${format}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) throw new ApiError("导出失败", "EXPORT_FAILED");
    return response.blob();
  },

  importMarkdown: (projectId: string, content: string) =>
    request<{ lanes: number; tasks: number; graph_version: number }>(
      `/projects/${projectId}/import`,
      { method: "POST", body: JSON.stringify({ format: "md", content }) },
    ),

  createMainPath: (projectId: string, name: string, nodeIds: string[], color = "#E5484D") =>
    request(`/projects/${projectId}/main-paths`, {
      method: "POST",
      body: JSON.stringify({ name, color, node_ids: nodeIds }),
    }),

  deleteMainPath: (pathId: string) => request(`/main-paths/${pathId}`, { method: "DELETE" }),

  listMembers: (projectId: string) => request<Member[]>(`/projects/${projectId}/members`),

  updateMember: (projectId: string, userId: string, role: string) =>
    request<Member[]>(`/projects/${projectId}/members/${userId}`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    }),

  removeMember: (projectId: string, userId: string) =>
    request<Member[]>(`/projects/${projectId}/members/${userId}`, { method: "DELETE" }),

  updateProject: (projectId: string, patch: Record<string, unknown>) =>
    request<Project>(`/projects/${projectId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  addMember: (projectId: string, email: string, role: string) =>
    request<Member[]>(`/projects/${projectId}/members`, {
      method: "POST",
      body: JSON.stringify({ email, role }),
    }),

  activities: (projectId: string) => request<Activity[]>(`/projects/${projectId}/activities?limit=40`),

  archive: (projectId: string, archived: boolean) =>
    request(`/projects/${projectId}/archive?archived=${archived}`, { method: "POST" }),

  deleteProject: (projectId: string) =>
    request(`/projects/${projectId}`, { method: "DELETE" }),

  listAttachments: (nodeId: string) => request<Attachment[]>(`/nodes/${nodeId}/attachments`),

  uploadAttachment: async (nodeId: string, file: File): Promise<Attachment> => {
    const form = new FormData();
    form.append("file", file);
    const token = getToken();
    const response = await fetch(`${BASE}/nodes/${nodeId}/attachments`, {
      method: "POST",
      body: form,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) {
      let payload: { message?: string; code?: string } = {};
      try {
        payload = await response.json();
      } catch {
        payload = { message: response.statusText };
      }
      throw new ApiError(payload.message || "上传失败", payload.code);
    }
    return (await response.json()) as Attachment;
  },

  downloadAttachment: async (attachment: Attachment) => {
    const token = getToken();
    const response = await fetch(`${BASE}/attachments/${attachment.id}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) throw new ApiError("下载失败", "DOWNLOAD_FAILED");
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = attachment.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },

  deleteAttachment: (attachmentId: string) =>
    request(`/attachments/${attachmentId}`, { method: "DELETE" }),

  /* ---------- 工作表标签（看板 / 文档 / 表格） ---------- */
  listPages: (projectId: string) => request<PageMeta[]>(`/projects/${projectId}/pages`),

  createPage: (projectId: string, kind: PageKind, title: string) =>
    request<PageDetail>(`/projects/${projectId}/pages`, {
      method: "POST",
      body: JSON.stringify({ kind, title }),
    }),

  getPage: (pageId: string) => request<PageDetail>(`/pages/${pageId}`),

  updatePage: (
    pageId: string,
    patch: { title?: string; content?: Record<string, unknown>; sort_key?: number },
  ) =>
    request<PageDetail>(`/pages/${pageId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  reorderPages: (projectId: string, pageIds: string[]) =>
    request<PageMeta[]>(`/projects/${projectId}/pages/reorder`, {
      method: "POST",
      body: JSON.stringify({ page_ids: pageIds }),
    }),

  deletePage: (pageId: string) => request<void>(`/pages/${pageId}`, { method: "DELETE" }),

  getSharedPages: (token: string) => publicRequest<PageMeta[]>(`/share/${token}/pages`),

  getSharedPage: (token: string, pageId: string) =>
    publicRequest<PageDetail>(`/share/${token}/pages/${pageId}`),

  getProject: (projectId: string) => request<Project>(`/projects/${projectId}`),

  /* ---------- 评论 / 通知 / 工作台 ---------- */
  listNodeComments: (nodeId: string) => request<Comment[]>(`/nodes/${nodeId}/comments`),

  createNodeComment: (nodeId: string, body: string, mentionUserIds: string[]) =>
    request<Comment>(`/nodes/${nodeId}/comments`, {
      method: "POST",
      body: JSON.stringify({ body, mention_user_ids: mentionUserIds }),
    }),

  listPageComments: (pageId: string) => request<Comment[]>(`/pages/${pageId}/comments`),

  createPageComment: (pageId: string, body: string, mentionUserIds: string[]) =>
    request<Comment>(`/pages/${pageId}/comments`, {
      method: "POST",
      body: JSON.stringify({ body, mention_user_ids: mentionUserIds }),
    }),

  deleteComment: (commentId: string) =>
    request<void>(`/comments/${commentId}`, { method: "DELETE" }),

  notifications: (unreadOnly = false) =>
    request<AppNotification[]>(`/notifications?unread_only=${unreadOnly ? "true" : "false"}`),

  readNotifications: (payload: { ids?: string[]; all?: boolean }) =>
    request<void>("/notifications/read", { method: "POST", body: JSON.stringify(payload) }),

  workbench: () => request<Workbench>("/me/workbench"),

  /* ---------- 排期：工作日历 / 关键路径 / 基线 ---------- */
  getSchedule: (projectId: string) => request<Schedule>(`/projects/${projectId}/schedule`),

  getCalendar: (projectId: string) =>
    request<{ calendar: WorkCalendar }>(`/projects/${projectId}/calendar`),

  updateCalendar: (projectId: string, calendar: WorkCalendar) =>
    request<{ calendar: WorkCalendar }>(`/projects/${projectId}/calendar`, {
      method: "PATCH",
      body: JSON.stringify(calendar),
    }),

  listBaselines: (projectId: string) =>
    request<BaselineMeta[]>(`/projects/${projectId}/baselines`),

  createBaseline: (projectId: string, name?: string) =>
    request<BaselineMeta>(`/projects/${projectId}/baselines`, {
      method: "POST",
      body: JSON.stringify({ name: name ?? null }),
    }),

  getBaseline: (projectId: string, baselineId: string) =>
    request<BaselineDetail>(`/projects/${projectId}/baselines/${baselineId}`),

  deleteBaseline: (projectId: string, baselineId: string) =>
    request<void>(`/projects/${projectId}/baselines/${baselineId}`, { method: "DELETE" }),

  search: (q: string) => request<SearchResult>(`/search?q=${encodeURIComponent(q)}`),
};
