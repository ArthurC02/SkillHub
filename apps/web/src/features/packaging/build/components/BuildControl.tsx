import { Link } from "@tanstack/react-router";
import { ApiError, isWriteResultUnknown, userFacingReason } from "../../../../core/api/client";
import { ReadFailure } from "../../../../shared/ui/LoginRequired";
import type {
  DownloadRequest,
  useCreateDownload,
  usePackagingPreview,
} from "../../packaging.service";

const DEAD_REASON_ID = "packaging-build-disabled-reason";

function BuildErrorReason({ error }: { error: unknown }) {
  const reason = userFacingReason(error);
  if (isWriteResultUnknown(error)) {
    return (
      <p role="alert">
        無法確認套件是否已建立。請先核對這次提交的交付紀錄，再決定是否重送；重新送出會使用目前的設定。
        {reason && <span> 平台回覆：{reason}。</span>}
      </p>
    );
  }
  if (error instanceof ApiError && error.status === 403) {
    return (
      <p role="alert">
        這個帳號還沒有封測邀請，所以套件沒有建立。想試的話，用頁尾的「回報問題」選「我想要的東西，這裡沒有」告訴我們你想做什麼。
      </p>
    );
  }
  if (error instanceof ApiError && error.status === 422 && error.message) {
    return <p role="alert">套件沒有建立：{error.message}。</p>;
  }
  const lasting =
    error instanceof ApiError && (error.status === 404 || error.status === 503)
      ? userFacingReason(error)
      : undefined;
  if (lasting) return <p role="alert">套件沒有建立：{lasting}。</p>;
  return <p role="alert">這次建立套件的請求未獲接受，請確認設定後再試。</p>;
}

function SubmittedPackageScope({
  skillId,
  request,
}: {
  skillId: string;
  request: DownloadRequest;
}) {
  return (
    <p className="note">
      這次提交：
      <Link
        to="/skills/$skillId/versions/$versionId"
        params={{ skillId, versionId: request.versionId }}
        hash="version-deliverables-title"
        tabIndex={0}
        target="_blank"
        rel="noopener"
      >
        核對這一版的交付套件
      </Link>
      {" · "}目標 <code>{request.target}</code>
      {" · "}
      {request.includeTestCases ? "包含測試題" : "不含測試題"}。
    </p>
  );
}

export function BuildControl({
  skillId,
  build,
  preview,
  deadReason,
  onBuild,
  onResultTarget,
}: {
  skillId: string;
  build: ReturnType<typeof useCreateDownload>;
  preview: ReturnType<typeof usePackagingPreview>;
  deadReason: string;
  onBuild: () => void;
  onResultTarget: (element: HTMLElement | null) => void;
}) {
  const unknown = Boolean(build.error) && isWriteResultUnknown(build.error);
  return (
    <>
      {build.error && (
        <div ref={onResultTarget} tabIndex={-1} role="group" aria-label="套件建立結果">
          <ReadFailure error={build.error} what="套件建立">
            <BuildErrorReason error={build.error} />
            {build.variables && (
              <SubmittedPackageScope skillId={skillId} request={build.variables} />
            )}
          </ReadFailure>
          {unknown && (
            <p>
              <Link
                to="/workspace/downloads"
                search={{}}
                hash="delivery-history-heading"
                tabIndex={0}
                target="_blank"
                rel="noopener"
              >
                另開交付紀錄核對結果
              </Link>
            </p>
          )}
        </div>
      )}

      {build.isPending && build.variables && (
        <>
          <p role="status">正在建立這次提交的套件；目前變更的設定不會改變已送出的請求。</p>
          <SubmittedPackageScope skillId={skillId} request={build.variables} />
        </>
      )}

      <p>
        <button
          type="button"
          className="action"
          disabled={Boolean(deadReason) || !preview.data?.allowed || build.isPending}
          onClick={onBuild}
          aria-describedby={deadReason ? DEAD_REASON_ID : undefined}
        >
          {build.isPending ? "打包中…" : unknown ? "核對後用目前設定重新建立" : "建立下載套件"}
        </button>
      </p>
      {deadReason && (
        <p className="note" id={DEAD_REASON_ID}>
          {deadReason}
        </p>
      )}
    </>
  );
}
