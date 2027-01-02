import { Link } from "@tanstack/react-router";

export function GeneratedNotice({
  skillId,
  versionId,
  tried = false,
}: {
  skillId?: string;
  versionId?: string;
  tried?: boolean;
}) {
  return (
    <>
      <p className="badge badge-unverified">
        沒有經過任何人工檢視{tried ? "" : "，沒有任何試跑證據"}
      </p>
      <p className="note">
        這份內容是平台生成的。它通過的只有格式與靜態檢查，
        <strong>那不是品質、可用性或安全的結論</strong>。
        {tried ? (
          <>
            {" "}
            這一版已經試跑過，
            <Link to="/workspace/runs">看試跑紀錄</Link>。
          </>
        ) : skillId ? (
          <>
            {" "}
            <Link to="/lab/test-cases" search={{ skill: skillId, version: versionId }}>
              先建立測試題再試跑
            </Link>
            ，才會有第一份證據。
          </>
        ) : (
          " 先跑一次試跑，才會有第一份證據。"
        )}
      </p>
    </>
  );
}
