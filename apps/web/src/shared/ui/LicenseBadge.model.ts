export const SOURCE_LABELS: Record<string, string> = {
  manifest: "來源：套件 frontmatter 宣告",
  "manifest-referenced-file": "來源：frontmatter 指向的套件內檔案",
  "package-license-file": "來源：套件內 LICENSE 檔",
  "repo-license-file": "來源：repo 根目錄 LICENSE",
};

export function licenseSourceLabel(source: string): string {
  return Object.hasOwn(SOURCE_LABELS, source) ? SOURCE_LABELS[source]! : source;
}
