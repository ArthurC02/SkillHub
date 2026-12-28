import { describe, expect, test } from "vitest";
import { validatePublishingWorkspaceSearch, validateTraceEvents } from "./router";

test.each([
  [0, "0"],
  [1000, "1000"],
  [Number.MAX_SAFE_INTEGER, String(Number.MAX_SAFE_INTEGER)],
  [-1, undefined],
  [0.5, undefined],
  [Number.MAX_SAFE_INTEGER + 1, undefined],
  ["1000,2000", "1000,2000"],
  ["bad", undefined],
  [null, undefined],
])("Trace cursor %j preserves only valid URL context", (events, expected) => {
  expect(validateTraceEvents(events)).toBe(expected);
});

describe("publishing workspace search", () => {
  test.each([
    [
      "valid artifact",
      { artifact: "44444444-4444-4444-4444-444444444444" },
      {
        artifact: "44444444-4444-4444-4444-444444444444",
        publication: undefined,
        bundleVersion: undefined,
      },
    ],
    [
      "invalid artifact",
      { artifact: "artifact-1" },
      { artifact: undefined, publication: undefined, bundleVersion: undefined },
    ],
    [
      "valid publication",
      { publication: "skillhub/pdf-summariser" },
      {
        artifact: undefined,
        publication: "skillhub/pdf-summariser",
        bundleVersion: undefined,
      },
    ],
    [
      "invalid publication",
      { publication: "skillhub/pdf/summariser" },
      { artifact: undefined, publication: undefined, bundleVersion: undefined },
    ],
    [
      "valid Bundle member Version",
      { bundleVersion: "22222222-2222-2222-2222-111111111111" },
      {
        artifact: undefined,
        publication: undefined,
        bundleVersion: "22222222-2222-2222-2222-111111111111",
      },
    ],
    [
      "invalid Bundle member Version",
      { bundleVersion: "version-1" },
      { artifact: undefined, publication: undefined, bundleVersion: undefined },
    ],
    [
      "two valid targets remain visible as a conflict",
      {
        artifact: "44444444-4444-4444-4444-444444444444",
        publication: "skillhub/pdf-summariser",
        bundleVersion: "22222222-2222-2222-2222-111111111111",
      },
      {
        artifact: "44444444-4444-4444-4444-444444444444",
        publication: "skillhub/pdf-summariser",
        bundleVersion: "22222222-2222-2222-2222-111111111111",
      },
    ],
  ])("keeps %s according to its identity shape", (_name, search, expected) => {
    expect(validatePublishingWorkspaceSearch(search)).toEqual(expected);
  });
});
