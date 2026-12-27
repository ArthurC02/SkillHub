import type {
  CreatedDownloadArtifact,
  DownloadArtifact,
  DownloadRequest,
} from "./packaging.service";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

function isPluginContents(value: unknown) {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    typeof value.version === "string" &&
    Array.isArray(value.members) &&
    value.members.every(
      (member) =>
        isRecord(member) &&
        isUuid(member.skill_id) &&
        isUuid(member.skill_version_id) &&
        typeof member.name === "string" &&
        Number.isSafeInteger(member.version_number) &&
        (member.version_number as number) > 0,
    )
  );
}

function isLabelled(value: unknown) {
  return (
    isRecord(value) &&
    typeof value.value === "string" &&
    value.value.trim() !== "" &&
    typeof value.label === "string" &&
    value.label.trim() !== "" &&
    typeof value.note === "string"
  );
}

function hasArtifactFacts(value: Record<string, unknown>) {
  return (
    ["file_name", "content_hash", "manifest_hash"].every(
      (key) => typeof value[key] === "string" && value[key].trim() !== "",
    ) &&
    ["size_bytes", "download_count"].every(
      (key) => Number.isSafeInteger(value[key]) && (value[key] as number) >= 0,
    ) &&
    ["created_at", "expires_at"].every(
      (key) => typeof value[key] === "string" && Number.isFinite(Date.parse(value[key])),
    ) &&
    ["packager_version", "profile_version"].every(
      (key) => value[key] === undefined || typeof value[key] === "string",
    ) &&
    ["version_number", "latest_version_number"].every(
      (key) =>
        value[key] === undefined ||
        (Number.isSafeInteger(value[key]) && (value[key] as number) > 0),
    ) &&
    isLabelled(value.version_state) &&
    isLabelled(value.serve_state)
  );
}

export function isDownloadArtifact(value: unknown): value is DownloadArtifact {
  return (
    isRecord(value) &&
    isUuid(value.artifact_id) &&
    ["skill_id", "skill_version_id"].every(
      (key) => value[key] === undefined || isUuid(value[key]),
    ) &&
    typeof value.target === "string" &&
    value.target.trim() !== "" &&
    typeof value.includes_test_cases === "boolean" &&
    typeof value.servable === "boolean" &&
    ["quarantined", "available", "rejected"].some((status) => status === value.status) &&
    (value.plugin === undefined || isPluginContents(value.plugin)) &&
    hasArtifactFacts(value)
  );
}

export function isCreatedDownloadArtifact(value: unknown): value is CreatedDownloadArtifact {
  return (
    isDownloadArtifact(value) &&
    typeof value.skill_id === "string" &&
    typeof value.skill_version_id === "string" &&
    "duplicate" in value &&
    typeof value.duplicate === "boolean" &&
    value.plugin === undefined
  );
}

export function matchesDownloadRequest(
  artifact: CreatedDownloadArtifact,
  skillId: string,
  request: DownloadRequest,
) {
  return (
    artifact.skill_id.toLowerCase() === skillId.toLowerCase() &&
    artifact.skill_version_id.toLowerCase() === request.versionId.toLowerCase() &&
    artifact.target === request.target &&
    artifact.includes_test_cases === request.includeTestCases
  );
}
