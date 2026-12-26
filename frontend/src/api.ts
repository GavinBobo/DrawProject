import type {
  Activity,
  Attachment,
  BatchOp,
  GraphResponse,
  Member,
  Project,
  TimelineResponse,
  User,
} from "./types";

const BASE = "/api/v1";
const TOKEN_KEY = "pfb_token";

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
};
