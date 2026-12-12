import type { LucideIcon } from "lucide-react";
import { PageHeader } from "../components/PageHeader";

/** Screen for features not built yet (ported from the GPUI placeholder pages). */
export function PlaceholderPage({ title, icon: Icon, description }: { title: string; icon: LucideIcon; description: string }) {
  return (
    <div className="flex h-full flex-col">
      <PageHeader>
        <Icon size={16} className="text-fg-secondary" />
        <span className="font-medium">{title}</span>
      </PageHeader>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 bg-bg">
        <Icon size={40} className="text-muted" strokeWidth={1.5} />
        <h1 className="text-2xl font-bold text-fg">{title}</h1>
        <p className="text-sm text-fg-secondary">{description}</p>
      </div>
    </div>
  );
}
