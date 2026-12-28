import { useCallback, useEffect, useState } from "react";
import { api, setToken } from "../api";
import NotificationBell from "../components/NotificationBell";
import ThemeToggle from "../components/ThemeToggle";
import WorkbenchPanel from "../components/WorkbenchPanel";
import type { Project, User } from "../types";

const TEMPLATES: { label: string; lanes: string[] }[] = [
  { label: "空白（单列）", lanes: ["待补充"] },
  { label: "研发交付", lanes: ["需求", "设计", "开发", "测试", "上线"] },
  { label: "招投标", lanes: ["商机", "招标", "投标", "评标", "合同"] },
  { label: "活动执行", lanes: ["策划", "物料", "邀约", "执行", "复盘"] },
];

export default function ProjectsPage({
  user,
  onOpen,
  onLogout,
}: {
  user: User;
  onOpen: (projectId: string, canEdit: boolean) => void;
  onLogout: () => void;
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState("");
  const [templateIndex, setTemplateIndex] = useState(1);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setProjects(await api.listProjects());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      const graph = await api.createProject({
        name: name.trim(),
        start_date: startDate || null,
        end_date: endDate || null,
        template_lanes: TEMPLATES[templateIndex].lanes,
      });
      onOpen(graph.project.id, true);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="projects">
      <header className="projects-head">
        <div className="auth-brand">
          <span className="brand-mark">◈</span>
          <div>
            <h1>我的项目</h1>
            <p className="muted">时间轴 × 关系画布</p>
          </div>
        </div>
        <div className="spacer" />
        <button
          type="button"
          className="ghost-btn sm"
          onClick={() => window.dispatchEvent(new Event("pfb:open-palette"))}
          title="全局搜索（Ctrl / ⌘ + K）"
        >
          ⌘K 搜索
        </button>
        <NotificationBell />
        <ThemeToggle />
        <span className="user-chip" style={{ borderColor: user.avatar_color }}>
          <span className="avatar" style={{ background: user.avatar_color }}>
            {user.display_name.slice(0, 1)}
          </span>
          {user.display_name}
        </span>
        <button
          className="ghost-btn"
          onClick={() => {
            setToken(null);
            onLogout();
          }}
        >
          退出
        </button>
      </header>

      <div className="projects-body">
        <div className="projects-grid">
        <form className="create-card" onSubmit={create}>
          <h3>新建项目</h3>
          <label className="field">
            <span>项目名称</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：客户门户系统上线" />
          </label>
          <div className="field-row">
            <label className="field">
              <span>开始</span>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </label>
            <label className="field">
              <span>结束</span>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </label>
          </div>
          <label className="field">
            <span>列模板</span>
            <select value={templateIndex} onChange={(e) => setTemplateIndex(Number(e.target.value))}>
              {TEMPLATES.map((template, index) => (
                <option key={template.label} value={index}>
                  {template.label}
                </option>
              ))}
            </select>
          </label>
          {error && <div className="form-error">{error}</div>}
          <button className="primary-btn" type="submit">
            创建并进入
          </button>
        </form>

        {loading && <div className="muted pad">加载中…</div>}
        {!loading && projects.length === 0 && (
          <div className="empty-card">
            <h3>还没有项目</h3>
            <p className="muted">左边填个名字就能开始，系统会自动生成「项目立项 → 默认列 → 项目结束」。</p>
          </div>
        )}
        {projects.map((project) => (
          <button
            key={project.id}
            className={`project-card ${project.archived_at ? "archived" : ""}`}
            onClick={() => onOpen(project.id, project.role !== "viewer")}
          >
            <div className="project-card-head">
              <h3>{project.name}</h3>
              <span className="card-tags">
                {project.archived_at && <span className="archived-tag">已归档</span>}
                <span className="role-tag">{project.role}</span>
              </span>
            </div>
            <p className="muted">{project.description || "暂无描述"}</p>
            <div className="project-meta">
              <span>{project.start_date ?? "—"} ~ {project.end_date ?? "—"}</span>
              <span className="progress-text">
                {project.done_count ?? 0}/{project.node_count ?? 0} 任务完成
              </span>
            </div>
            <div className="progress-bar">
              <span
                style={{
                  width: `${((project.done_count ?? 0) / Math.max(project.node_count ?? 0, 1)) * 100}%`,
                }}
              />
            </div>
          </button>
        ))}
        </div>
        <WorkbenchPanel />
      </div>
    </div>
  );
}
