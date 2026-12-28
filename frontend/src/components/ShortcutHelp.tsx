interface Props {
  open: boolean;
  onClose: () => void;
}

const SECTIONS: { title: string; items: [string, string][] }[] = [
  {
    title: "全局",
    items: [
      ["Ctrl / ⌘ + K", "打开命令面板，搜任务、列、文档内容"],
      ["?", "打开这份快捷键说明"],
      ["Esc", "关闭弹层 / 取消选择"],
    ],
  },
  {
    title: "看板与画布",
    items: [
      ["Enter", "在选中的列里新建任务"],
      ["Tab / Shift + Tab", "任务缩进成子任务 / 提升一级"],
      ["Delete", "删除选中的节点或连线"],
      ["Ctrl + Z / Ctrl + Shift + Z", "撤销 / 重做"],
      ["Shift + 拖拽", "框选多个节点"],
      ["中键拖拽", "平移画布"],
      ["拖任务到任务上", "变成子任务"],
    ],
  },
  {
    title: "甘特图",
    items: [
      ["拖条体", "整体改期"],
      ["拖条两端", "调整开始 / 结束"],
      ["点表头格子", "按该周期筛选画布"],
      ["月 / 周 / 日", "总览 / 标准 / 明细三档"],
    ],
  },
];

export default function ShortcutHelp({ open, onClose }: Props) {
  if (!open) return null;
  return (
    <div className="cmdk-mask" onMouseDown={onClose}>
      <div className="shortcut-help" onMouseDown={(event) => event.stopPropagation()}>
        <div className="shortcut-help-head">
          <strong>快捷键与手势</strong>
          <span className="spacer" />
          <button type="button" className="icon-btn" onClick={onClose} title="关闭">
            ✕
          </button>
        </div>
        {SECTIONS.map((section) => (
          <div key={section.title} className="shortcut-section">
            <h4>{section.title}</h4>
            <ul>
              {section.items.map(([key, desc]) => (
                <li key={key}>
                  <kbd>{key}</kbd>
                  <span>{desc}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
