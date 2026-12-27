import { Loading } from "../../../../shared/ui/Loading";
import { ReadFailure } from "../../../../shared/ui/LoginRequired";
import { Link } from "@tanstack/react-router";
import { useOwnCopiesOf, useSkillVersions } from "../../skills.service";
import { SignInAction } from "../../../../shared/ui/SignIn";
import type { SkillDetail as SkillDetailModel } from "../../../../core/api/types";

export function PackagingEntry({
  skill,
  isLoggedIn,
}: {
  skill: SkillDetailModel;
  isLoggedIn: boolean;
}) {
  const versions = useSkillVersions(skill.skill_id);
  const lookup = useOwnCopiesOf(skill.skill_id, isLoggedIn);
  const copies = lookup.copies;

  if (!isLoggedIn)
    return (
      <div className="note">
        打包與下載需要登入，而且只打包得了你自己工作區裡的版本——別人的小工具要先複製一份。{" "}
        <SignInAction />
      </div>
    );
  if (versions.isPending)
    return <Loading what="這個小工具在你工作區的版本" paused={versions.fetchStatus === "paused"} />;
  if (versions.error)
    return (
      <ReadFailure
        error={versions.error}
        what="這個小工具的版本"
        paused={versions.fetchStatus === "paused"}
      />
    );
  if ((versions.data?.versions.length ?? 0) === 0 && versions.fetchStatus === "paused")
    return <Loading what="這個小工具在你工作區的版本" paused />;
  if ((versions.data?.versions.length ?? 0) === 0 && copies.length > 0)
    return (
      <p className="note">
        這個小工具不在你的工作區，但你已經有一份複本：
        <Link tabIndex={0} to="/skills/$skillId" params={{ skillId: copies[0].skill_id }}>
          {copies[0].name}
        </Link>
        ，到它的頁面打包並下載。
      </p>
    );
  if ((versions.data?.versions.length ?? 0) === 0 && !lookup.complete)
    return <p className="note">工作區複本尚未確認，請先查看「複製一份到你的工作區」的查詢結果。</p>;
  if ((versions.data?.versions.length ?? 0) === 0)
    return (
      <p className="note">
        這個小工具不在你的工作區，所以沒有屬於你的版本可以打包。
        <strong>要先複製一份</strong>——旁邊的「複製一份到你的工作區」就是那一步。
      </p>
    );

  return (
    <p>
      <Link
        tabIndex={0}
        className="action"
        to="/skills/$skillId/package"
        params={{ skillId: skill.skill_id }}
        search={{ version: skill.version!.version_id }}
      >
        打包並下載這個版本
      </Link>
    </p>
  );
}
