import { expect, test } from "vitest";
import { importRefusal, importSourceLabel, sameImportSource } from "./import.model";
import { IMPORT_LIMITS } from "../../testing/fixtures/platform";

const max = IMPORT_LIMITS.max_zip_bytes;
const chosenFile = new File(["chosen"], "chosen.zip", { type: "application/zip" });

test.each<[string, { name: string; size: number } | undefined, string | null]>([
  ["no selected file", undefined, "請先選擇要匯入的 zip 套件。"],
  [
    "an empty file",
    { name: "empty.zip", size: 0 },
    "empty.zip 是空檔案，請重新選擇有內容的 zip 套件。沒有送出。",
  ],
  ["one byte", { name: "one.zip", size: 1 }, null],
])("upload readiness for %s is explicit", (_name, file, expected) => {
  expect(importRefusal("upload", "", file, IMPORT_LIMITS)).toBe(expected);
});

test.each([
  ["no submission", undefined, { url: "https://github.com/a/b" }, false],
  [
    "the submitted URL",
    { url: "https://github.com/a/b" },
    { url: " https://github.com/a/b " },
    true,
  ],
  ["a newer URL", { url: "https://github.com/a/b" }, { url: "https://github.com/a/c" }, false],
  ["a URL replaced by an upload", { url: "https://github.com/a/b" }, { file: chosenFile }, false],
  ["an upload replaced by a URL", { file: chosenFile }, { url: "https://github.com/a/b" }, false],
  ["the exact chosen file", { file: chosenFile }, { file: chosenFile }, true],
  [
    "a replacement with the same filename",
    { file: chosenFile },
    { file: new File(["other"], "chosen.zip") },
    false,
  ],
  ["a cleared file", { file: chosenFile }, { file: undefined }, false],
])("%s is the source submitted for this result", (_name, submitted, current, expected) => {
  expect(sameImportSource(submitted, current)).toBe(expected);
});

test.each([
  [
    "a URL with private components",
    { url: "https://user:password@github.com/a/b?token=secret#private" },
    "https://github.com/a/b",
  ],
  ["a zip filename", { file: chosenFile }, "chosen.zip"],
  ["an invalid URL", { url: "not a URL" }, "網址來源"],
  ["an absent zip", { file: undefined }, "zip 套件"],
])("the source label for %s is safe to display", (_name, source, expected) => {
  expect(importSourceLabel(source)).toBe(expected);
});

test.each([
  [max, false],
  [max + 1, true],
])("a zip of %i bytes is refused: %s", (size, refused) => {
  const refusal = importRefusal("upload", "", { name: "skill.zip", size }, IMPORT_LIMITS);
  expect(refusal !== null).toBe(refused);
  if (refused) expect(refusal).toContain("超過 zip 上限");
});

test.each([
  ["https://github.com/a/b", null],
  ["https://GitHub.com/a/b", null],
  ["https://gist.github.com/a/b", "gist.github.com 不在允許的來源（github.com）裡，沒有送出。"],
  ["not a url", null],
])("the host of %s is checked against the allowed hosts", (url, want) => {
  expect(importRefusal("url", url, undefined, IMPORT_LIMITS)).toBe(want);
});

test.each([
  [
    "an empty userinfo marker",
    "https://@github.com/a/b",
    "請移除網址中的帳號密碼與 @，再重新匯入。網址沒有送出。",
  ],
  [
    "a username",
    "https://reader@github.com/a/b",
    "請移除網址中的帳號密碼與 @，再重新匯入。網址沒有送出。",
  ],
  [
    "a password",
    "https://:sample-pass@github.com/a/b",
    "請移除網址中的帳號密碼與 @，再重新匯入。網址沒有送出。",
  ],
  [
    "credentials",
    "https://reader:sample-pass@github.com/a/b",
    "請移除網址中的帳號密碼與 @，再重新匯入。網址沒有送出。",
  ],
  [
    "a query",
    "https://github.com/a/b?token=private-token",
    "請移除網址中 ? 後的查詢字串，再重新匯入。網址沒有送出。",
  ],
  [
    "a fragment",
    "https://github.com/a/b#private-anchor",
    "請移除網址中 # 後的錨點，再重新匯入。網址沒有送出。",
  ],
  [
    "multiple private components",
    "https://reader:sample-pass@github.com/a/b?token=private-token#private-anchor",
    "請移除網址中的帳號密碼與 @，再重新匯入。網址沒有送出。",
  ],
  ["an empty query", "https://github.com/a/b?", null],
  ["an empty fragment", "https://github.com/a/b#", null],
  ["encoded path delimiters", "https://github.com/a/b%3Fpart%23part", null],
  ["an at sign in a path", "https://github.com/a/@b", null],
  ["a scheme left to the server posture", "http://github.com/a/b", null],
] as const)("an import URL with %s gets precise private-component feedback", (_, url, expected) => {
  const refusal = importRefusal("url", url, undefined, IMPORT_LIMITS);
  expect(refusal).toBe(expected);
  expect(refusal ?? "").not.toMatch(/reader|sample-pass|private-token|private-anchor/);
});
