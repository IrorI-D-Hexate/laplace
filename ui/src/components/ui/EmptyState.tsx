import type { ReactNode } from "react";
import { cx } from "../../lib/cx";

/** Centered placeholder for empty, loading, error and not-yet-available views. */
export function EmptyState(props: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const { icon, title, description, action, className } = props;
  return (
    <div className={cx("flex h-full min-h-32 flex-col items-center justify-center gap-2 p-6 text-center", className)}>
      {icon && <div className="mb-1 text-fg-muted">{icon}</div>}
      <p className="text-[length:var(--font-size-ui)] font-medium text-fg">{title}</p>
      {description && <div className="max-w-80 text-[length:var(--font-size-small)] text-fg-secondary">{description}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
