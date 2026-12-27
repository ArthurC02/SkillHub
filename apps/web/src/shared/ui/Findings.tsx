import type { CategorizedFindings, ImportFinding } from "../../core/api/types";

export function Findings({
  findings,
  level = 3,
}: {
  findings: CategorizedFindings;
  level?: 3 | 4;
}) {
  const GroupHeading = `h${level}` as "h3" | "h4";
  const groups = [
    ["阻擋錯誤", findings.errors],
    ["警告", findings.warnings],
    ["資訊", findings.infos],
  ] as const;

  return (
    <div>
      <p className="note" data-role="caveat">
        {groups.every(([, items]) => items.length === 0)
          ? "靜態檢查跑完了，沒有任何發現。平台沒有執行套件 Script，這不代表安全保證。"
          : "這份清單來自靜態檢查；平台沒有執行套件 Script，也不代表安全保證。"}
        <strong>靜態檢查不包含人工審查或簽章驗證；平台不為套件加上數位簽章，也不驗簽。</strong>
      </p>
      {groups.map(([label, items]) =>
        items.length ? (
          <section key={label}>
            <GroupHeading>
              {label}（{items.length}）
            </GroupHeading>
            <ul className="finding-list">
              {items.map((finding, index) => (
                <li className="criterion" key={`${finding.code}-${index}`}>
                  <FindingBody finding={finding} />
                </li>
              ))}
            </ul>
          </section>
        ) : null,
      )}
    </div>
  );
}

function FindingBody({ finding }: { finding: ImportFinding }) {
  return (
    <>
      <p>
        {finding.message}（<span className="risk-code">{finding.code}</span>）
        {finding.path && (
          <>
            {" "}
            <code>{finding.path}</code>
          </>
        )}
      </p>
      {finding.details && finding.details.length > 0 && (
        <details>
          <summary>逐項列出（{finding.details.length} 筆）</summary>
          <ul className="risk-list">
            {finding.details.map((detail, index) => (
              <li key={`${detail}-${index}`}>{detail}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
