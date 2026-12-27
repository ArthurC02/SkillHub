import { expect, test } from "vitest";
import type { CreatedDownloadArtifact, PackagingTarget } from "../packaging.service";
import { matchingBuiltArtifact, resolveTarget, samePackageSettings } from "./build.model";

const TARGETS: PackagingTarget[] = [
  { id: "standard", label: "標準套件" } as unknown as PackagingTarget,
  { id: "claude-code", label: "Claude Code" } as unknown as PackagingTarget,
];

test("resolveTarget keeps the user's explicit choice over the default", () => {
  expect(resolveTarget("claude-code", TARGETS)).toBe("claude-code");
});

test("resolveTarget falls back to the first available target when nothing is chosen", () => {
  expect(resolveTarget("", TARGETS)).toBe("standard");
});

test("resolveTarget is empty when nothing is chosen and no targets loaded yet", () => {
  expect(resolveTarget("", undefined)).toBe("");
});

test.each([undefined, [], TARGETS.slice(0, 1)])(
  "an unavailable explicit target remains unresolved instead of silently selecting another",
  (targets) => {
    expect(resolveTarget("claude-code", targets)).toBe("");
  },
);

const ARTIFACT = {
  artifact_id: "a-1",
  skill_id: "skill-1",
  skill_version_id: "v-1",
  target: "standard",
  includes_test_cases: false,
  file_name: "skill.zip",
  duplicate: false,
} as unknown as CreatedDownloadArtifact;

test("matchingBuiltArtifact returns the build result when it matches this skill and version", () => {
  const build = {
    data: ARTIFACT,
    variables: { versionId: "v-1", target: "standard" as const, includeTestCases: false },
  };

  expect(matchingBuiltArtifact(build, "skill-1")).toBe(ARTIFACT);
});

test("matchingBuiltArtifact hides a stale result from a different skill", () => {
  const build = {
    data: ARTIFACT,
    variables: { versionId: "v-1", target: "standard" as const, includeTestCases: false },
  };

  expect(matchingBuiltArtifact(build, "skill-2")).toBeNull();
});

test("matchingBuiltArtifact hides a result that is not for the submitted version", () => {
  const build = {
    data: ARTIFACT,
    variables: { versionId: "v-2", target: "standard" as const, includeTestCases: false },
  };

  expect(matchingBuiltArtifact(build, "skill-1")).toBeNull();
});

test.each([
  [
    "same settings",
    { versionId: "v-1", target: "standard" as const, includeTestCases: false },
    true,
  ],
  [
    "different version",
    { versionId: "v-2", target: "standard" as const, includeTestCases: false },
    false,
  ],
  [
    "different target",
    { versionId: "v-1", target: "claude-code" as const, includeTestCases: false },
    false,
  ],
  [
    "different inclusion",
    { versionId: "v-1", target: "standard" as const, includeTestCases: true },
    false,
  ],
  ["no submission", undefined, false],
])(
  "%s identifies whether feedback belongs to the current settings",
  (_name, submitted, expected) => {
    expect(
      samePackageSettings(submitted, {
        versionId: "v-1",
        target: "standard",
        includeTestCases: false,
      }),
    ).toBe(expected);
  },
);
