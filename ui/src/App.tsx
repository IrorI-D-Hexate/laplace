import { Footer } from "./components/Footer";
import { NavigationRail } from "./components/NavigationRail";
import { Toasts } from "./components/Toasts";
import { UnifiedToolbar } from "./components/UnifiedToolbar";
import { usePlatform } from "./lib/platform";
import { ExplorerPage } from "./pages/Explorer";
import { ExtensionsPage, GitPage, S3Page, SearchPage, SettingsPage } from "./pages";
import { useAppStore, type PageKind } from "./stores/app";

const PAGES: Record<PageKind, () => React.JSX.Element> = {
  explorer: ExplorerPage,
  search: SearchPage,
  git: GitPage,
  s3: S3Page,
  extensions: ExtensionsPage,
  settings: SettingsPage,
};

/**
 * App shell:
 *  - macOS: unified toolbar over the overlay title bar (traffic lights inset)
 *  - Linux: native title bar; the account button sits in each page header
 *  - 64px navigation rail, active page, 28px status bar
 */
export function App() {
  const platform = usePlatform();
  const page = useAppStore((s) => s.page);
  const Page = PAGES[page];

  return (
    <div className="flex h-full flex-col bg-bg text-fg" data-platform={platform}>
      {platform === "macos" && <UnifiedToolbar />}
      <div className="flex min-h-0 flex-1">
        <NavigationRail />
        <main className="flex min-w-0 flex-1 flex-col">
          <Page />
        </main>
      </div>
      <Footer />
      <Toasts />
    </div>
  );
}
