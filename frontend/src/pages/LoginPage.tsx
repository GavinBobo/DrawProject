import { useState } from "react";
import { api, setToken } from "../api";
import type { User } from "../types";

export default function LoginPage({ onLogin }: { onLogin: (user: User) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("demo@pfb.local");
  const [password, setPassword] = useState("demo1234");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result =
        mode === "login"
          ? await api.login(email, password)
          : await api.register(email, password, name || email.split("@")[0]);
      setToken(result.access_token);
      onLogin(result.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="brand-mark">◈</span>
          <div>
            <h1>项目看板</h1>
            <p className="muted">时间轴 × 关系画布</p>
          </div>
        </div>
        <form onSubmit={submit} className="auth-form">
          <label className="field">
            <span>邮箱</span>
            <input value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
          </label>
          {mode === "register" && (
            <label className="field">
              <span>昵称</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="显示在头像旁" />
            </label>
          )}
          <label className="field">
            <span>密码</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
          </label>
          {error && <div className="form-error">{error}</div>}
          <button className="primary-btn" type="submit" disabled={busy}>
            {busy ? "处理中…" : mode === "login" ? "登录" : "注册并进入"}
          </button>
        </form>
        <button
          className="link-btn"
          onClick={() => {
            setMode(mode === "login" ? "register" : "login");
            setError(null);
          }}
        >
          {mode === "login" ? "没有账号？注册一个" : "已有账号？去登录"}
        </button>
        {mode === "login" && (
          <p className="muted tiny">演示账号 demo@pfb.local / demo1234（执行种子脚本后可用）</p>
        )}
      </div>
    </div>
  );
}
