import { Database, GitBranch, LayoutDashboard, Search, Settings } from "lucide-react";
import { PlaceholderPage } from "./PlaceholderPage";

export const SearchPage = () => (
  <PlaceholderPage title="Search" icon={Search} description="Full-text search feature to be implemented" />
);

export const GitPage = () => (
  <PlaceholderPage title="Git" icon={GitBranch} description="Git integration feature to be implemented" />
);

export const S3Page = () => (
  <PlaceholderPage title="S3" icon={Database} description="S3 compatible storage integration to be implemented" />
);

export const ExtensionsPage = () => (
  <PlaceholderPage title="Extensions" icon={LayoutDashboard} description="Extension store to be implemented" />
);

export const SettingsPage = () => (
  <PlaceholderPage title="Settings" icon={Settings} description="Application settings to be implemented" />
);
