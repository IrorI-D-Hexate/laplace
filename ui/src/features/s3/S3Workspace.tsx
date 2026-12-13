import { Database } from "lucide-react";
import { UpcomingWorkspace } from "../shell/UpcomingWorkspace";

export function S3Workspace() {
  return (
    <UpcomingWorkspace
      title="S3"
      icon={Database}
      milestone="v0.8.0"
      description="Connect S3-compatible storage (AWS, Cloudflare R2, MinIO) and browse buckets like local folders."
    />
  );
}
