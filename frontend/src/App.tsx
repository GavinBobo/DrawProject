import { useEffect, useMemo, useState } from "react";
import { api, getToken, setToken } from "./api";
import CommandPalette from "./components/CommandPalette";
import ShortcutHelp from "./components/ShortcutHelp";
import LoginPage from "./pages/LoginPage";
import ProjectsPage from "./pages/ProjectsPage";
import SharedBoardPage from "./pages/SharedBoardPage";
import WorkspacePage from "./pages/WorkspacePage";
import type { User } from "./types";

export default function App() {
  const shareMatch = /^\/share\/([A-Za-z0-9_-]+)\/?$/.exec(window.location.pathname);
  return shareMatch ? <SharedBoardPage token={shareMatch[1]} /> : <AuthedApp />;
}

function AuthedApp() {
  // 通知 / 邮件里的深链：?project=…&page=…&node=…
  const deepLink = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return {
      projectId: params.get("project"),
      pageId: params.get("page"),
      nodeId: params.get("node"),
    };
  }, []);

  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [, setThemeTick] = useState(0);
  const [activeProject, setActiveProject] = useState<{ id: string; canEdit: boolean } | null>(() =>
    deepLink.projectId ? { id: deepLink.projectId, canEdit: true } : null,
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable ||
          target.getAttribute("role") === "textbox");
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((value) => !value);
        return;
      }
      if (!typing && event.key === "?" ) {
        event.preventDefault();
        setHelpOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    const openPalette = () => setPaletteOpen(true);
    window.addEventListener("pfb:open-palette", openPalette);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pfb:open-palette", openPalette);
    };
  }, []);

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

  return (
    <>
      {activeProject ? (
        <WorkspacePage
          projectId={activeProject.id}
          canEditHint={activeProject.canEdit}
          initialPageId={deepLink.projectId === activeProject.id ? deepLink.pageId : null}
          initialNodeId={deepLink.projectId === activeProject.id ? deepLink.nodeId : null}
          onExit={() => {
            setActiveProject(null);
            if (window.location.search)
              window.history.replaceState(null, "", window.location.pathname);
          }}
        />
      ) : (
        <ProjectsPage
          user={user}
          onOpen={(projectId, canEdit) => setActiveProject({ id: projectId, canEdit })}
          onLogout={() => {
            setUser(null);
            setActiveProject(null);
          }}
        />
      )}
      <CommandPalette
        open={paletteOpen}
        projectId={activeProject?.id ?? null}
        canEdit={activeProject?.canEdit ?? true}
        onClose={() => setPaletteOpen(false)}
        onOpenHelp={() => setHelpOpen(true)}
        onThemeChange={() => setThemeTick((value) => value + 1)}
      />
      <ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
    </>
  );
}
