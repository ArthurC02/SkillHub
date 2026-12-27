import type {
  CreatedDownloadArtifact,
  PackagingTarget,
  PackagingTargetId,
  DownloadRequest,
} from "../packaging.service";
import { matchesDownloadRequest } from "../packaging-result.model";

export function resolveTarget(
  chosen: PackagingTargetId | "",
  targets: PackagingTarget[] | undefined,
): PackagingTargetId | "" {
  if (chosen) return targets?.some((target) => target.id === chosen) ? chosen : "";
  return targets?.[0]?.id ?? "";
}

export function matchingBuiltArtifact(
  build: {
    data: CreatedDownloadArtifact | undefined;
    variables: DownloadRequest | undefined;
  },
  skillId: string,
): CreatedDownloadArtifact | null {
  return build.data &&
    build.variables &&
    matchesDownloadRequest(build.data, skillId, build.variables)
    ? build.data
    : null;
}

export function samePackageSettings(
  submitted: DownloadRequest | undefined,
  current: DownloadRequest,
) {
  return (
    submitted?.versionId.toLowerCase() === current.versionId.toLowerCase() &&
    submitted.target === current.target &&
    submitted.includeTestCases === current.includeTestCases
  );
}
