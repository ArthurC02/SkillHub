import type { PackageValidation } from "../../packaging.service";
import type { Finding } from "../../../../core/api/types";

export function Findings({ validation }: { validation: PackageValidation }) {
  const groups: Array<{ key: string; label: string; items: Finding[] }> = [
    { key: "errors", label: "阻擋級錯誤", items: validation.errors },
    { key: "warnings", label: "警告（不阻擋，但要知道）", items: validation.warnings },
    { key: "infos", label: "資訊", items: validation.infos },
  ];
  const total = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <>
      <h3>打包後的規格驗證</h3>
      <p className="risk-counts">
        阻擋級錯誤 {validation.errors.length} 項／警告 {validation.warnings.length} 項／資訊{" "}
        {validation.infos.length} 項
      </p>
      <p className="note" data-role="caveat">
        {total === 0 && "這次重驗沒有產生任何發現。"}
        平台沒有執行套件 Script，這不代表安全保證。
        <strong>規格驗證不包含人工審查或簽章驗證。</strong>
      </p>
      {groups
        .filter((g) => g.items.length > 0)
        .map((g) => (
          <div key={g.key}>
            <h4>
              {g.label}（{g.items.length}）
            </h4>
            <ul className="risk-list">
              {g.items.map((f, i) => (
                <li key={`${f.code}-${i}`}>
                  {f.message}（<span className="risk-code">{f.code}</span>）
                  {f.path && (
                    <>
                      {" "}
                      <code>{f.path}</code>
                    </>
                  )}
                  {f.details && f.details.length > 0 && (
                    <ul className="note">
                      {f.details.map((d) => (
                        <li key={d}>{d}</li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
    </>
  );
}
