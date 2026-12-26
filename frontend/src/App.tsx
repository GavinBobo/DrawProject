import { useEffect, useState } from "react";
import { api, getToken, setToken } from "./api";
import BoardPage from "./pages/BoardPage";
import LoginPage from "./pages/LoginPage";
import ProjectsPage from "./pages/ProjectsPage";
import SharedBoardPage from "./pages/SharedBoardPage";
import type { User } from "./types";

export default function App() {
  const shareMatch = /^\/share\/([A-Za-z0-9_-]+)\/?$/.exec(window.location.pathname);
  return shareMatch ? <SharedBoardPage token={shareMatch[1]} /> : <AuthedApp />;
}

function AuthedApp() {
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const [activeProject, setActiveProject] = useState<string | null>(null);

  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null);
      setActiveProject(null);
    };
    window.addEventListener("pfb:unauthorized", onUnauthorized);
    if (!getToken()) {
      setBooting(false);
    } else {
      api
        .me()
        .then(setUser)
        .catch(() => setToken(null))
        .finally(() => setBooting(false));
    }
    return () => window.removeEventListener("pfb:unauthorized", onUnauthorized);
  }, []);

  if (booting) {
    return (
      <div className="auth">
        <div className="spinner" />
      </div>
    );
  }

  if (!user) {
    return <LoginPage onLogin={(next) => setUser(next)} />;
  }

  if (activeProject) {
    return <BoardPage projectId={activeProject} onExit={() => setActiveProject(null)} />;
  }

  return (
    <ProjectsPage
      user={user}
      onOpen={setActiveProject}
      onLogout={() => {
        setUser(null);
        setActiveProject(null);
      }}
    />
  );
}
