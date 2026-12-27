import type { ImportSource, SkillImportLimits } from "./import.service";

export function sameImportSource(submitted: ImportSource | undefined, current: ImportSource) {
  if (!submitted) return false;
  if ("url" in submitted && "url" in current) return submitted.url.trim() === current.url.trim();
  return "file" in submitted && "file" in current && submitted.file === current.file;
}

export function importSourceLabel(source: ImportSource): string {
  if ("file" in source) return source.file?.name ?? "zip 套件";
  try {
    const url = new URL(source.url);
    return url.origin + url.pathname;
  } catch {
    return "網址來源";
  }
}

export function mb(bytes: number): string {
  return (bytes / (1 << 20)).toFixed(1).replace(/\.0$/, "") + " MB";
}

function sizesApart(size: number, ceiling: number): [string, string] {
  if (mb(size) !== mb(ceiling)) return [mb(size), mb(ceiling)];
  return [`${size.toLocaleString("en-US")} 位元組`, `${ceiling.toLocaleString("en-US")} 位元組`];
}

export function importRefusal(
  source: "url" | "upload",
  url: string,
  file: { name: string; size: number } | undefined,
  rules: SkillImportLimits,
): string | null {
  if (source === "upload") {
    if (!file) return "請先選擇要匯入的 zip 套件。";
    if (file.size === 0) return `${file.name} 是空檔案，請重新選擇有內容的 zip 套件。沒有送出。`;
    if (file.size <= rules.max_zip_bytes) return null;
    const [size, ceiling] = sizesApart(file.size, rules.max_zip_bytes);
    return `${file.name} 是 ${size}，超過 zip 上限 ${ceiling}，沒有送出。`;
  }
  if (rules.allowed_hosts.length === 0)
    return "這個部署不接受網址匯入，請改用上傳 zip。網址沒有送出。";
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (!rules.allowed_hosts.includes(parsed.host))
    return `${parsed.host} 不在允許的來源（${rules.allowed_hosts.join("、")}）裡，沒有送出。`;
  const authority = url.trim().match(/^[^:]+:\/\/([^/?#]*)/)?.[1];
  if (parsed.username || parsed.password || authority?.includes("@"))
    return "請移除網址中的帳號密碼與 @，再重新匯入。網址沒有送出。";
  if (parsed.search) return "請移除網址中 ? 後的查詢字串，再重新匯入。網址沒有送出。";
  if (parsed.hash) return "請移除網址中 # 後的錨點，再重新匯入。網址沒有送出。";
  return null;
}
