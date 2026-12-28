import { useEffect, useState } from "react";
import { api } from "../api";
import type { Workbench } from "../types";

const STATUS_LABEL: Record<string, string> = {
  todo: "未开始",
  doing: "进行中",
  blocked: "受阻",
  done: "已完成",
};

function shortDate(value: string | null) {
  if (!value) return "未排期";
  return value.slice(5).replace("-", "/");
}

export default function WorkbenchPanel() {
  const [data, setData] = useState<Workbench | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .workbench()
      .then((payload) => !cancelled && setData(payload))
      .catch((err) => !cancelled && setError((err as Error).message));
    return () => {
      cancelled = true;
    };
  }, []);

  const open = (projectId: string, nodeId: string) => {
    window.location.href = `/?project=${projectId}&node=${nodeId}`;
  };

  return (
    <aside className="workbench">
      <div className="workbench-head">
        <strong>我的任务</strong>
        <span className="spacer" />
        {data && (
          <span className="workbench-stats">
            {data.overdue > 0 && <em className="overdue">逾期 {data.overdue}</em>}
            {data.due_soon > 0 && <em className="soon">3 天内 {data.due_soon}</em>}
            {data.unscheduled > 0 && <em>未排期 {data.unscheduled}</em>}
          </span>
        )}
      </div>

      {error && <p className="error-text">{error}</p>}
      {!data && !error && <p className="muted tiny">加载中…</p>}
      {data && data.items.length === 0 && (
        <p className="muted tiny">还没有指派给你的任务。在任务详情里设置「负责人」即可出现在这里。</p>
      )}

      <ul className="workbench-list">
        {data?.items.slice(0, 40).map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className={`workbench-item ${item.overdue ? "overdue" : item.due_soon ? "soon" : ""}`}
              onClick={() => open(item.project_id, item.id)}
              title={`${item.project_name} · ${item.lane_title}${item.overdue ? " · 已逾期" : ""}`}
            >
              <span className="wb-title ellipsis">{item.title}</span>
              <span className="wb-meta">
                <span className="wb-project ellipsis">{item.project_name}</span>
                <span className={`wb-date ${item.overdue ? "overdue" : item.due_soon ? "soon" : ""}`}>
                  {shortDate(item.end_date)}
                </span>
                <span className="wb-status">{STATUS_LABEL[item.status ?? "todo"]}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
