import { Search } from "lucide-react";
import { UpcomingWorkspace } from "../shell/UpcomingWorkspace";

export function SearchWorkspace() {
  return (
    <UpcomingWorkspace
      title="Search"
      icon={Search}
      milestone="v0.5.0"
      description="Find files by name and search inside them across a folder tree, with results streaming in as they are found."
    />
  );
}
