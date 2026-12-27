import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { NavScrollCue } from "../../../shared/ui/NavScrollCue";

export function SkillWorkspaceNav({
  skillId,
  versionId,
  testCaseId,
}: {
  skillId: string;
  versionId?: string;
  testCaseId?: string;
}) {
  const versionUnavailableReasonId = useId();
  const filesScopeId = useId();

  return (
    <>
      <nav aria-label="這個小工具的工作台" className="category-nav">
        <Link
          tabIndex={0}
          to="/skills/$skillId"
          params={{ skillId }}
          className="chip"
          activeOptions={{ exact: true }}
        >
          總覽
        </Link>
        <Link
          tabIndex={0}
          to="/skills/$skillId/files"
          params={{ skillId }}
          className="chip"
          aria-describedby={filesScopeId}
        >
          檔案
        </Link>
        {testCaseId ? (
          <Link
            tabIndex={0}
            to="/lab/test-cases/$testCaseId"
            params={{ testCaseId }}
            search={{ version: versionId }}
            className="chip"
          >
            驗證
          </Link>
        ) : (
          <Link
            tabIndex={0}
            to="/lab/test-cases"
            search={{ skill: skillId, version: versionId }}
            className="chip"
          >
            驗證
          </Link>
        )}
        {versionId ? (
          <Link
            tabIndex={0}
            to="/skills/$skillId/versions/$versionId"
            params={{ skillId, versionId }}
            className="chip"
          >
            版本與發佈
          </Link>
        ) : (
          <button
            type="button"
            className="chip"
            disabled
            aria-describedby={versionUnavailableReasonId}
          >
            版本與發佈
          </button>
        )}
        <NavScrollCue />
      </nav>
      <p id={filesScopeId} className="note">
        檔案頁開啟讀取時的最新版本，可能與目前選擇的版本不同；可用瀏覽器上一頁回到原頁。
      </p>
      {!versionId && (
        <p id={versionUnavailableReasonId} className="note">
          確認版本後，可查看這版的驗證、打包與發佈。
        </p>
      )}
    </>
  );
}
