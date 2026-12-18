import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "../../components/ui/Badge";
import { EmptyState } from "../../components/ui/EmptyState";
import { WorkspaceToolbar } from "./WorkspaceToolbar";

/**
 * Initial view of a workspace whose feature lands in a later milestone.
 * Each feature folder replaces its use of this with the real screen.
 */
export function UpcomingWorkspace(props: {
  title: string;
  icon: LucideIcon;
  milestone: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  const { title, icon: Icon, milestone, description, children } = props;
  return (
    <div className="flex h-full flex-col">
      <WorkspaceToolbar>
        <Icon size={16} className="ml-1 text-fg-secondary" />
        <span className="font-medium">{title}</span>
      </WorkspaceToolbar>
      <div className="min-h-0 flex-1">
        {children ?? (
          <EmptyState
            icon={<Icon size={32} strokeWidth={1.5} />}
            title={title}
            description={description}
            action={<Badge>Planned for {milestone}</Badge>}
          />
        )}
      </div>
    </div>
  );
}
