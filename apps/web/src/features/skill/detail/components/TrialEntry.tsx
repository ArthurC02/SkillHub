import { Loading } from "../../../../shared/ui/Loading";
import { ReadFailure } from "../../../../shared/ui/LoginRequired";
import { Link } from "@tanstack/react-router";
import { useOwnCopiesOf, useSkillVersions } from "../../skills.service";
import { SignInAction } from "../../../../shared/ui/SignIn";

// Ownership signal is the (workspace-scoped) versions list, empty for a non-owner —
// not skill.version, which is present for every caller including the catalogue.
// Own component (not inlined) so the page's early returns can't shift hook order.
export function TrialEntry({ skillId, isLoggedIn }: { skillId: string; isLoggedIn: boolean }) {
  const versions = useSkillVersions(skillId);
  const lookup = useOwnCopiesOf(skillId, isLoggedIn);
  const copies = lookup.copies;

  if (!isLoggedIn)
    return (
      <section>
        <h2>試跑</h2>
        <div>
          試跑屬於你的工作區。先登入並複製一份，才會有屬於你的版本可以跑。 <SignInAction />
        </div>
      </section>
    );

  if (versions.isPending)
    return (
      <section>
        <h2>試跑</h2>
        <Loading what="這個小工具在你工作區的版本" paused={versions.fetchStatus === "paused"} />
      </section>
    );
  if (versions.error)
    return (
      <section>
        <h2>試跑</h2>
        <ReadFailure
          error={versions.error}
          what="這個小工具的版本"
          paused={versions.fetchStatus === "paused"}
        />
      </section>
    );

  const versionId = versions.data?.versions[0]?.version_id;
  if (!versionId && versions.fetchStatus === "paused")
    return (
      <section>
        <h2>試跑</h2>
        <Loading what="這個小工具在你工作區的版本" paused />
      </section>
    );
  if (!versionId && copies.length > 0)
    return (
      <section>
        <h2>試跑</h2>
        <p>
          這個小工具不在你的工作區，但你已經有一份複本：
          <Link tabIndex={0} to="/skills/$skillId" params={{ skillId: copies[0].skill_id }}>
            {copies[0].name}
          </Link>
          ，到它的頁面寫測試題並試跑。
        </p>
      </section>
    );

  return (
    <section>
      <h2>試跑</h2>
      {versionId ? (
        <>
          <p>
            <Link tabIndex={0} to="/lab/test-cases" search={{ skill: skillId, version: versionId }}>
              此小工具的測試題
            </Link>
          </p>
          <p className="note" data-role="teaching">
            測試題是試跑用的草稿：User Prompt、測試資料與驗收條件。
          </p>
        </>
      ) : !lookup.complete ? (
        <p>工作區複本尚未確認，請先查看下方「複製一份到你的工作區」的查詢結果。</p>
      ) : (
        <p>
          這個小工具不在你的工作區。測試題屬於工作區，所以測試題清單裡看不到它、建立表單的小工具選單也選不到它——
          <strong>要先複製一份</strong>
          ，才會有屬於你的版本可以試跑。下方的「複製一份到你的工作區」就是那一步。
        </p>
      )}
    </section>
  );
}
