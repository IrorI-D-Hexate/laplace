import { GitBranch } from "lucide-react";
import { UpcomingWorkspace } from "../shell/UpcomingWorkspace";

export function GitWorkspace() {
  return (
    <UpcomingWorkspace
      title="Git"
      icon={GitBranch}
      milestone="v0.6.0"
      description="Track local repositories, browse history with a branch graph and review diffs. Staging, commits and push follow in v0.7.0."
    />
  );
}
