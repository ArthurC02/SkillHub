import type { DataRetentionPolicy } from "../../../../core/api/types";

type Kept = DataRetentionPolicy["kept"][number];

const CLASS_LABEL: Record<Kept["class"], string> = {
  dataset: "你上傳的測試資料",
  run_output: "試跑產出的檔案",
  download_package: "打包好的下載檔案",
  trace: "試跑的執行過程（按月整批刪除，最多會再多留一個月）",
  audit_event: "操作稽核紀錄",
};

export function KeptClasses({ kept }: { kept: readonly Kept[] }) {
  return (
    <ul className="risk-list">
      {kept.map((entry) => (
        <li key={entry.class}>
          {CLASS_LABEL[entry.class]}：
          {entry.retention_days === null ? "這個部署尚未定值" : `${entry.retention_days} 天`}
        </li>
      ))}
      <li>試跑紀錄本身：沒有期限，一直保留</li>
    </ul>
  );
}
