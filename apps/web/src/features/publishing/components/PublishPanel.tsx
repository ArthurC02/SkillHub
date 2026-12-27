import { useId, useState } from "react";
import type { DeclarableLicense } from "@skillhub/api-client-ts";
import { Link } from "@tanstack/react-router";
import { Loading } from "../../../shared/ui/Loading";
import { ReadFailure } from "../../../shared/ui/LoginRequired";
import { Timestamp } from "../../../shared/ui/Timestamp";
import { ConfirmDelete } from "../../../shared/ui/ConfirmDelete";
import { SignInAction } from "../../../shared/ui/SignIn";
import { ApiError } from "../../../core/api/client";
import type { SkillDetail as SkillDetailModel, SkillVersionSummary } from "../../../core/api/types";
import {
  useOwnPublisher,
  useOwnPublication,
  useRefreshPublicationVersion,
  usePublish,
  useDelist,
  type Publication,
} from "../publishing.service";
import { publishGateState, writeFailureSentence } from "../publishing.model";
import { PublishDeclarations, PublishForm, type Declarations } from "./PublishForm";
import { PublisherReadStatus, PublisherRegistration } from "./PublisherSection";
import { VersionCatalogExposure } from "./CatalogExposure";
import { DeliveryAudience } from "./DeliveryAudience";
import { PublicationActionFeedback } from "./PublicationActionFeedback";

export function PublishPanel({
  skill,
  version = skill.version,
  isLoggedIn,
  isOwner,
}: {
  skill: SkillDetailModel;
  version?: SkillVersionSummary;
  isLoggedIn: boolean;
  isOwner: boolean;
}) {
  if (!isLoggedIn) {
    return (
      <div className="note">
        發佈需要登入，而且只能發佈你自己工作區裡的版本——別人的小工具要先複製一份。 <SignInAction />
      </div>
    );
  }
  if (!isOwner) return null;
  if (!version) return <p role="status">這個小工具還沒有可發佈的版本。</p>;
  return <PublicationEditor key={skill.skill_id} skill={skill} version={version} />;
}

function PublicationEditor({
  skill,
  version,
}: {
  skill: SkillDetailModel;
  version: SkillVersionSummary;
}) {
  const publisher = useOwnPublisher();
  const publication = useOwnPublication(skill.skill_id);
  const publish = usePublish(skill.skill_id);
  const delist = useDelist(skill.skill_id);
  const [name, setName] = useState(skill.name);
  const [attested, setAttested] = useState(false);
  const [license, setLicense] = useState<DeclarableLicense | "">("");
  const nameInputId = useId();
  const headingId = `${nameInputId}-heading`;

  const noPublisherYet = publisher.error instanceof ApiError && publisher.error.status === 404;
  const notPublishedYet = publication.error instanceof ApiError && publication.error.status === 404;
  const pending = publish.isPending || delist.isPending;
  const checking = publication.fetchStatus !== "idle";

  const { needsAttestation, declaresLicense, disabledReason, cannotSubmit } = publishGateState(
    skill,
    attested,
  );
  const declarations: Declarations = {
    disabled: pending || checking,
    needsAttestation,
    attested,
    onAttestedChange: setAttested,
    declaresLicense,
    license,
    onLicenseChange: setLicense,
  };

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} tabIndex={-1}>
        發佈
      </h2>
      <SkillPublicationFeedback
        publish={publish}
        delist={delist}
        pending={pending}
        readError={publisher.error ?? publication.error}
        target={skill.name}
      />

      <PublisherReadStatus publisher={publisher} what="發佈者資訊" focusTarget={headingId} />

      {noPublisherYet && (
        <>
          <p className="note">
            先在這裡註冊一個永久的發佈者名稱；確認後會回到這一版繼續建立 Publication。
          </p>
          <h3>發佈者名稱</h3>
        </>
      )}
      <PublisherRegistration publisher={publisher} focusTarget={headingId} />
      {publisher.data && !publisher.error ? (
        <>
          {(publication.isPending || publication.fetchStatus === "paused") && (
            <Loading what="發佈狀態" paused={publication.fetchStatus === "paused"} />
          )}
          {publication.error && !notPublishedYet && (
            <ReadFailure
              error={publication.error}
              what="發佈狀態"
              retry={() => void publication.refetch()}
              retrying={publication.isFetching}
              paused={publication.fetchStatus === "paused"}
              focusTarget={headingId}
            />
          )}

          {publication.data && !publication.error ? (
            <PublishedView
              focusTarget={headingId}
              publication={publication.data}
              declarations={declarations}
              disabledReason={disabledReason}
              cannotSubmit={cannotSubmit}
              publish={publish}
              delist={delist}
              skillId={skill.skill_id}
              version={version}
              pending={pending || checking}
            />
          ) : notPublishedYet ? (
            <PublishForm
              focusTarget={headingId}
              nameInputId={nameInputId}
              name={name}
              onNameChange={setName}
              declarations={declarations}
              disabledReason={disabledReason}
              cannotSubmit={cannotSubmit}
              publish={publish}
              versionId={version.version_id}
              versionNumber={version.version_number}
              checking={checking}
            />
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function PublishedView({
  focusTarget,
  publication,
  declarations,
  disabledReason,
  cannotSubmit,
  publish,
  delist,
  skillId,
  version,
  pending,
}: {
  focusTarget: string;
  publication: Publication;
  declarations: Declarations;
  disabledReason: string | undefined;
  cannotSubmit: boolean;
  publish: ReturnType<typeof usePublish>;
  delist: ReturnType<typeof useDelist>;
  skillId: string;
  version: SkillVersionSummary;
  pending: boolean;
}) {
  const pendingId = `${focusTarget}-pending`;
  const refresh = useRefreshPublicationVersion(skillId);
  const [reconciling, setReconciling] = useState(false);
  const selectedRelease = publication.releases.find(
    (release) => release.version_id?.toLowerCase() === version.version_id.toLowerCase(),
  );

  if (selectedRelease && selectedRelease.version_number !== version.version_number)
    return (
      <>
        <p role="alert">
          版本序號與發佈資料對不上，暫時無法確認這一版的 Release 與 Catalog
          曝光。請重新讀取資料後再操作。
        </p>
        <button
          type="button"
          disabled={pending || reconciling}
          onClick={() => {
            setReconciling(true);
            document.getElementById(focusTarget)?.focus();
            void refresh().finally(() => setReconciling(false));
          }}
        >
          {pending || reconciling ? "等待核對完成…" : "重新讀取版本與發佈資料"}
        </button>
      </>
    );

  return (
    <>
      {pending && (
        <p className="note" id={pendingId} role="status">
          正在送出或核對發佈狀態，完成前暫停其他發佈操作。目前先顯示上次讀取的結果。
        </p>
      )}
      <PublicationFacts publication={publication} skillId={skillId} version={version} />

      <PublishDeclarations declarations={declarations} />
      <p>
        <button
          type="button"
          disabled={pending || cannotSubmit}
          aria-describedby={
            pending ? pendingId : disabledReason ? "publish-disabled-reason" : undefined
          }
          onClick={() => {
            publish.mutate({
              versionId: version.version_id,
              rightsAttested: declarations.attested,
              declaredLicense: declarations.license,
            });
            document.getElementById(focusTarget)?.focus();
          }}
        >
          {publish.isPending ? "送出中…" : `發佈 v${version.version_number}`}
        </button>
      </p>
      {disabledReason && (
        <p className="note" id="publish-disabled-reason">
          {disabledReason}
        </p>
      )}

      {publication.status === "published" && (
        <ConfirmDelete
          scopeId="publish-delist-scope"
          label="撤回"
          confirmLabel="確認撤回"
          pending={delist.isPending}
          disabled={pending}
          disabledReasonId={pendingId}
          onAsk={() => {
            delist.reset();
          }}
          onConfirm={() => {
            delist.mutate();
            document.getElementById(focusTarget)?.focus();
          }}
          scope={
            <>
              撤回「{publication.address}」後，公開頁不再提供內容或接受新的公開取得。
              既有取得副本、小工具版本與 Release 紀錄保留；名稱仍然是你的，可用同一個名稱重新發佈。
              這不會刪除小工具或其他發佈物；若也要刪除小工具，需回到資產庫另外處理。
            </>
          }
        />
      )}
    </>
  );
}

function SkillPublicationFeedback({
  publish,
  delist,
  pending,
  readError,
  target,
}: {
  publish: ReturnType<typeof usePublish>;
  delist: ReturnType<typeof useDelist>;
  pending: boolean;
  readError: unknown;
  target: string;
}) {
  if (pending) return null;
  return (
    <>
      <PublicationActionFeedback
        error={publish.error}
        readError={readError}
        action="發佈"
        target={target}
        message={writeFailureSentence(publish.error, "發佈")}
      />
      <PublicationActionFeedback
        error={delist.error}
        readError={readError}
        action="撤回"
        target={target}
        message={writeFailureSentence(delist.error, "撤回")}
      />
    </>
  );
}

function PublicationFacts({
  publication,
  skillId,
  version,
}: {
  publication: Publication;
  skillId: string;
  version: SkillVersionSummary;
}) {
  const latest = publication.releases[0];
  const selectedRelease = publication.releases.find(
    (release) => release.version_id?.toLowerCase() === version.version_id.toLowerCase(),
  );
  return (
    <>
      <p>
        公開位址：
        <Link
          tabIndex={0}
          to="/p/$publisher/$name"
          params={{ publisher: publication.publisher, name: publication.name }}
        >
          {publication.address}
        </Link>
      </p>
      <p>
        <Link
          tabIndex={0}
          to="/workspace/downloads"
          search={{ publication: `${publication.publisher}/${publication.name}` }}
        >
          在發佈與交付中查看這一筆
        </Link>
      </p>
      <p role="status">
        狀態：{publication.status === "published" ? "已發佈" : "已撤回"}（
        <Timestamp at={publication.status_changed_at} />）
      </p>
      {latest && (
        <p>
          最新 Release：v{latest.version_number}，發佈於 <Timestamp at={latest.released_at} />
        </p>
      )}
      <p className="note">
        v{version.version_number}
        {selectedRelease ? (
          <>
            {" "}
            已有 Release，建立於 <Timestamp at={selectedRelease.released_at} />。
          </>
        ) : (
          " 還沒有 Release。"
        )}
      </p>
      <DeliveryAudience publication={publication} />
      <VersionCatalogExposure skillId={skillId} publication={publication} version={version} />
    </>
  );
}
