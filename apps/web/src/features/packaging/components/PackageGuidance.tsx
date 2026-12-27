export function PackageGuidance({ kinds }: { kinds: Array<"skill" | "plugin"> }) {
  const hasSkills = kinds.includes("skill");
  const hasPlugins = kinds.includes("plugin");
  return (
    <p className="note" data-role="teaching">
      下載後先解壓縮。
      {hasSkills && <>單一小工具：依套件內的 INSTALL.md 安裝。</>}
      {hasPlugins && (
        <>
          組合小工具（Plugin）：成員位於 skills/，沒有整包的 INSTALL.md；安裝方式依使用的 Agent
          而定。
        </>
      )}
    </p>
  );
}

export function PackageIntegrityNotice() {
  return (
    <p className="note" data-role="caveat">
      雜湊用來比對內容是否與紀錄一致，不是簽章，也不能確認作者身分。
      <strong>平台不為套件加上數位簽章，也不驗簽。</strong>
    </p>
  );
}
