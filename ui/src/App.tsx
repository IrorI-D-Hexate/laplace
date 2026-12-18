import { AppFrame } from "./components/ui/AppFrame";
import { ToastViewport } from "./components/ui/ToastViewport";
import { ExplorerWorkspace } from "./features/explorer/ExplorerWorkspace";
import { GitWorkspace } from "./features/git/GitWorkspace";
import { S3Workspace } from "./features/s3/S3Workspace";
import { SearchWorkspace } from "./features/search/SearchWorkspace";
import { SettingsWorkspace } from "./features/settings/SettingsWorkspace";
import { AccountHub } from "./features/shell/AccountHub";
import { TelemetryBar } from "./features/shell/TelemetryBar";
import { WorkspaceRail } from "./features/shell/WorkspaceRail";
import { usePlatform } from "./lib/platform";
import { useAppStore, type PageKind } from "./stores/app";
import { useToastStore } from "./stores/toast";

const WORKSPACES: Record<PageKind, () => React.JSX.Element> = {
  explorer: ExplorerWorkspace,
  search: SearchWorkspace,
  git: GitWorkspace,
  s3: S3Workspace,
  settings: SettingsWorkspace,
};

/** Root: assembles the frame primitive with the shell features. */
export function App() {
  const mac = usePlatform() === "macos";
  const page = useAppStore((s) => s.page);
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);
  const Workspace = WORKSPACES[page];

  return (
    <AppFrame
      macTitlebar={mac}
      titlebarEnd={mac ? <AccountHub /> : undefined}
      rail={<WorkspaceRail />}
      telemetry={<TelemetryBar />}
      overlay={<ToastViewport toasts={toasts} onDismiss={dismiss} />}
    >
      <Workspace />
    </AppFrame>
  );
}
