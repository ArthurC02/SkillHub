import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { Link } from "@tanstack/react-router";
import { Loading } from "../../../shared/ui/Loading";
import { ReadFailure } from "../../../shared/ui/LoginRequired";
import { unauthenticated } from "../../../shared/ui/LoginRequired.model";
import { Timestamp } from "../../../shared/ui/Timestamp";
import { ListFreshness } from "../../../shared/ui/ListFreshness";
import { ConfirmDelete } from "../../../shared/ui/ConfirmDelete";
import { useContinuationFocus } from "../../../shared/ui/useContinuationFocus";
import { usePaginationFocus } from "../../../shared/ui/usePaginationFocus";
import { focusFeedback } from "../../../shared/ui/focusFeedback";
import { API_BASE_URL, canRetainLoadedPage } from "../../../core/api/client";
import type { SkillDetail, SkillVersionSummary } from "../../../core/api/types";
import {
  useEmbeddedSkillDetails,
  useEmbeddedSkillVersions,
  useOwnSkillPages,
  ownSkillsFromPages,
} from "../../skill";
import {
  useCreateBundleVersion,
  useDelistBundle,
  useExportBundle,
  useOwnBundleOverview,
  useOwnBundles,
  usePublishBundle,
  usePendingBundlePublications,
  type BundleVersion,
  type OwnerBundlePublicationSummary,
  type OwnerBundleSummary,
} from "../publishing.service";
import {
  actionFailureSentence,
  PUBLISHING_REFUSAL_LABEL,
  writeFailureSentence,
} from "../publishing.model";
import { packagingGate, revealDownloadRecord } from "../../packaging";
import { AcquisitionFailure } from "./AcquisitionFailure";
import { DeliveryAudience } from "./DeliveryAudience";
import { PublicationActionFeedback } from "./PublicationActionFeedback";

const PLUGIN_SCOPE_NOTE = "Plugin 只含 Agent 小工具，不含 MCP 設定或宿主專屬元件。";

interface MemberChoice {
  skillId: string;
  name: string;
  versions: SkillVersionSummary[];
  needsAttestation: boolean;
  refusal?: string;
}

interface MemberGate {
  needsAttestation: boolean;
  refusal?: string;
}

function memberRefusal(detail: SkillDetail) {
  const gate = packagingGate(detail);
  if (gate !== "license_hold" && gate !== "not_redistributable" && gate !== "license_unknown")
    return undefined;
  return `成員「${detail.name}」：${PUBLISHING_REFUSAL_LABEL[gate]}`;
}

interface ContinuationChoice {
  choice: MemberChoice;
  memberVersion: SkillVersionSummary;
}

interface MemberFocus {
  skillId: string;
  bindTarget: (element: HTMLElement | null) => void;
}

function continuationFor(choices: MemberChoice[], selectedVersion?: string) {
  return choices
    .flatMap((choice) => choice.versions.map((memberVersion) => ({ choice, memberVersion })))
    .find(
      ({ memberVersion }) =>
        memberVersion.version_id.toLowerCase() === selectedVersion?.toLowerCase(),
    );
}

function useMemberChoices(): {
  query: ReturnType<typeof useOwnSkillPages>;
  choices: MemberChoice[];
  isPending: boolean;
  paused: boolean;
  error: Error | null;
  errorPaused: boolean;
  retryFailedReads: () => void;
  refresh: () => Promise<unknown>;
  fetching: boolean;
  hasNextPage: boolean;
  fetchingNextPage: boolean;
  loaded: number;
} {
  const ownSkills = useOwnSkillPages();
  const nextPageFailure = canRetainLoadedPage(ownSkills.error, ownSkills.isFetchNextPageError);
  const loadedSkills = useMemo(
    () =>
      ownSkillsFromPages(ownSkills.error && !nextPageFailure ? undefined : ownSkills.data?.pages),
    [ownSkills.error, nextPageFailure, ownSkills.data],
  );
  const skillIds = useMemo(() => loadedSkills?.skills.map((s) => s.skill_id) ?? [], [loadedSkills]);
  const details = useEmbeddedSkillDetails(skillIds);
  const versions = useEmbeddedSkillVersions(skillIds);
  const queries = [ownSkills, ...details, ...versions];
  const failedQuery = queries.find((query) => query.error);

  const choices: MemberChoice[] = [];
  skillIds.forEach((skillId, i) => {
    const detail = details[i]?.error ? undefined : details[i]?.data;
    if (!detail) return;
    const value = detail.redistribution?.value;
    choices.push({
      skillId,
      name: detail.name,
      versions: versions[i]?.error ? [] : (versions[i]?.data?.versions ?? []),
      needsAttestation: value === "self_supplied" || value === "generated",
      refusal: memberRefusal(detail),
    });
  });

  return {
    query: ownSkills,
    choices,
    isPending: queries.some((query) => query.isPending || query.fetchStatus !== "idle"),
    paused: queries.some((query) => query.fetchStatus === "paused"),
    error: failedQuery?.error ?? null,
    errorPaused: failedQuery?.fetchStatus === "paused",
    fetching: queries.some((query) => query.isFetching),
    refresh: () => Promise.all(queries.map((query) => query.refetch())),
    retryFailedReads: () => {
      if (nextPageFailure) {
        void ownSkills.fetchNextPage();
        return;
      }
      for (const query of queries) {
        if (query.error) void query.refetch();
      }
    },
    hasNextPage: ownSkills.hasNextPage,
    fetchingNextPage: ownSkills.isFetchingNextPage,
    loaded: loadedSkills?.skills.length ?? 0,
  };
}

function bundleReadBlocksPublication(
  bundles: ReturnType<typeof useOwnBundles>,
  overview: ReturnType<typeof useOwnBundleOverview>,
  publicationWriting: boolean,
) {
  return (
    bundles.fetchStatus !== "idle" ||
    overview.fetchStatus === "paused" ||
    (overview.isFetching && !publicationWriting)
  );
}

export function BundleSection({ selectedVersion }: { selectedVersion?: string }) {
  const bundles = useOwnBundles();
  const publicationWriting = usePendingBundlePublications();
  const readableBundles = bundles.error ? undefined : bundles.data;
  const [creation, setCreation] = useState<{ request: number; result?: BundleVersion }>({
    request: 0,
  });
  const createdRow = useRef<HTMLLIElement>(null);
  const createdVersion = readableBundles?.bundles.find(
    (version) =>
      version.bundle === creation.result?.bundle && version.version === creation.result.version,
  );
  const overview = useOwnBundleOverview(Boolean(readableBundles?.bundles.length));
  useContinuationFocus(
    creation.request ? String(creation.request) : undefined,
    Boolean(createdVersion) && overview.fetchStatus !== "fetching",
    createdRow,
  );
  const memberRead = useMemberChoices();
  const {
    choices,
    isPending: choicesPending,
    error: choicesError,
    hasNextPage: hasMoreChoices,
  } = memberRead;
  const { headingRef, loadMore, bindTarget, row } = usePaginationFocus(
    {
      ...memberRead.query,
      fetchStatus: memberRead.paused ? "paused" : choicesPending ? "fetching" : "idle",
      error: choicesError,
    },
    choices,
  );
  const groupedBundles = useMemo(() => {
    const groups = new Map<string, BundleVersion[]>();
    for (const bundle of bundles.data?.bundles ?? []) {
      const versions = groups.get(bundle.bundle) ?? [];
      versions.push(bundle);
      groups.set(bundle.bundle, versions);
    }
    return Array.from(groups, ([bundle, versions]) => ({ bundle, versions }));
  }, [bundles.data]);
  const overviewByBundle = useMemo(
    () =>
      new Map(
        (overview.error ? [] : (overview.data?.bundles ?? [])).map((item) => [item.bundle, item]),
      ),
    [overview.data, overview.error],
  );
  const memberGateOf = useMemo(() => {
    const bySkill = new Map(choices.map((choice) => [choice.skillId, choice]));
    return (version: BundleVersion): MemberGate => {
      const members = version.members.map((member) => bySkill.get(member.skill_id));
      return {
        needsAttestation: members.some((choice) => choice?.needsAttestation === true),
        refusal: members.find((choice) => choice?.refusal)?.refusal,
      };
    };
  }, [choices]);

  const memberPolicyKnownOf = (version: BundleVersion) =>
    !choicesPending &&
    !choicesError &&
    version.members.every((member) => choices.some((choice) => choice.skillId === member.skill_id));

  return (
    <section id="bundle-workspace">
      <h2 id="bundle-workspace-heading" tabIndex={-1} ref={headingRef}>
        Bundle
      </h2>
      <p className="note">
        每個 Bundle 是一個持續營運的產品單位；版本是不可變快照，最新建立版本不一定等於目前公開的
        Release。
      </p>
      <BundleReadStatus
        bundles={bundles}
        overview={overview}
        members={memberRead}
        loadMore={loadMore}
        buttonRef={bindTarget}
      />

      {groupedBundles.length === 0 ? (
        readableBundles && (
          <p>目前還沒有 Bundle。先把一組可一起交付的小工具版本固定成第一個 Bundle Version。</p>
        )
      ) : (
        <ul className="download-list" data-role="evidence">
          {groupedBundles.map(({ bundle, versions }) => (
            <BundleOverviewCard
              key={bundle}
              bundle={bundle}
              versions={versions}
              overview={overviewByBundle.get(bundle)}
              overviewReady={overview.isSuccess}
              overviewReading={bundleReadBlocksPublication(bundles, overview, publicationWriting)}
              readError={bundles.error ?? overview.error}
              collectionError={bundles.error}
              memberGateOf={memberGateOf}
              memberPolicyKnownOf={memberPolicyKnownOf}
              continuation={
                createdVersion?.bundle === bundle
                  ? { version: createdVersion.version, target: createdRow }
                  : undefined
              }
            />
          ))}
        </ul>
      )}

      <BundleCreationSection
        onCreateStart={() => setCreation(({ request }) => ({ request: request + 1 }))}
        onCreated={(result) => setCreation((current) => ({ ...current, result }))}
        memberFocus={row ? { skillId: row.skillId, bindTarget } : undefined}
        selectedVersion={selectedVersion}
        choices={choices}
        choicesPending={choicesPending}
        choicesError={choicesError}
        hasMoreChoices={hasMoreChoices}
      />
    </section>
  );
}

function BundleReadStatus({
  bundles,
  overview,
  members,
  loadMore,
  buttonRef,
}: {
  bundles: ReturnType<typeof useOwnBundles>;
  overview: ReturnType<typeof useOwnBundleOverview>;
  members: ReturnType<typeof useMemberChoices>;
  loadMore: () => void;
  buttonRef: (element: HTMLButtonElement | null) => void;
}) {
  const readableBundles = bundles.error ? undefined : bundles.data;
  const lists = [bundles, overview];
  return (
    <>
      {bundles.isPending && (
        <Loading what="Bundle 清單" paused={bundles.fetchStatus === "paused"} />
      )}
      <ReadFailure
        error={bundles.error}
        what="Bundle 清單"
        retry={() => void bundles.refetch()}
        retrying={bundles.isFetching}
        paused={bundles.fetchStatus === "paused"}
        focusTarget="bundle-workspace-heading"
      />
      {Boolean(readableBundles?.bundles.length) && overview.isPending && (
        <Loading what="Bundle 發佈概覽" paused={overview.fetchStatus === "paused"} />
      )}
      <ReadFailure
        error={overview.error}
        what="Bundle 發佈概覽"
        retry={() => void overview.refetch()}
        retrying={overview.isFetching}
        paused={overview.fetchStatus === "paused"}
        focusTarget="bundle-workspace-heading"
      />
      {(members.error || members.isPending) && (
        <div id="bundle-members-read-status">
          <ReadFailure
            error={members.error}
            what="可加入 Bundle 的版本"
            retry={members.retryFailedReads}
            retrying={members.fetching}
            paused={members.errorPaused}
            focusTarget="bundle-workspace-heading"
          >
            <p role="alert">暫時無法讀取可加入 Bundle 的版本。</p>
          </ReadFailure>
          {!members.error && <Loading what="可加入 Bundle 的版本" paused={members.paused} />}
        </div>
      )}
      {members.loaded > 0 && (
        <p className="note" role="status">
          已載入 {members.loaded} 個小工具
          {members.hasNextPage ? "；仍有其他小工具尚未載入。" : "。"}
        </p>
      )}
      {members.hasNextPage && !members.error && (
        <button
          type="button"
          disabled={members.fetchingNextPage || members.paused}
          aria-describedby={members.paused ? "bundle-members-read-status" : undefined}
          onClick={loadMore}
          ref={buttonRef}
        >
          {members.fetchingNextPage ? "載入中…" : "載入更多小工具"}
        </button>
      )}
      {readableBundles && !bundles.error && (
        <ListFreshness
          inFlight={false}
          showWhenIdle
          subject="Bundle"
          updatedAt={bundles.dataUpdatedAt}
          fetching={lists.some((query) => query.isFetching) || members.fetching}
          paused={lists.some((query) => query.fetchStatus === "paused") || members.paused}
          refetch={() => Promise.all([bundles.refetch(), overview.refetch(), members.refresh()])}
        />
      )}
    </>
  );
}

function BundleOverviewCard({
  bundle,
  versions,
  overview,
  overviewReady,
  overviewReading,
  readError,
  collectionError,
  memberGateOf,
  memberPolicyKnownOf,
  continuation,
}: {
  bundle: string;
  versions: BundleVersion[];
  overview?: OwnerBundleSummary;
  overviewReady: boolean;
  overviewReading: boolean;
  readError: unknown;
  collectionError: unknown;
  memberGateOf: (bundle: BundleVersion) => MemberGate;
  memberPolicyKnownOf: (version: BundleVersion) => boolean;
  continuation?: { version: string; target: RefObject<HTMLLIElement | null> };
}) {
  const delist = useDelistBundle(bundle);
  const publish = usePublishBundle(bundle);
  const [exportFeedback, setExportFeedback] = useState<Record<string, boolean>>({});
  const onExportStateChange = useCallback((version: string, active: boolean) => {
    setExportFeedback((current) =>
      (current[version] === true) === active ? current : { ...current, [version]: active },
    );
  }, []);
  const pending = usePendingBundlePublications(bundle) || publish.isPending || delist.isPending;
  const focusTarget = `bundle-${bundle}`;
  const latestVersion = versions[0];
  const publication = overview?.publication;

  const hasFeedback =
    pending ||
    publish.error ||
    delist.error ||
    versions.some((version) => exportFeedback[version.version]);
  return (
    <li className="download-item" hidden={Boolean(collectionError) && !hasFeedback}>
      <article aria-labelledby={collectionError ? undefined : `bundle-${bundle}`}>
        {collectionError ? (
          <BundleCollectionOutcome
            bundle={bundle}
            publish={publish}
            delist={delist}
            readError={readError}
            pending={pending}
          />
        ) : (
          <>
            <BundleOverviewHeader version={latestVersion} publication={publication} />

            <BundlePublicationFeedback
              bundle={bundle}
              publish={publish}
              delist={delist}
              readError={readError}
              pending={pending}
            />

            {(pending || overviewReading) && (
              <p id={`${focusTarget}-pending`} role="status" className="note">
                正在送出或核對 Bundle 發佈狀態，完成前暫停發佈與撤回。目前先顯示上次讀取的結果。
              </p>
            )}

            {publication ? (
              <BundleOverviewPublication
                publication={publication}
                delist={delist}
                disabled={pending || overviewReading}
                focusTarget={focusTarget}
              />
            ) : overviewReady && overview ? (
              <p className="note">尚未發佈。可從下方任一不可變版本建立第一個公開 Release。</p>
            ) : overviewReady ? (
              <p role="status" className="note">
                無法確認這個 Bundle 的發佈狀態；版本操作仍可使用，請重新整理後再確認。
              </p>
            ) : null}

            <h4>不可變版本</h4>
          </>
        )}
        <ul className="bundle-version-list">
          {versions.map((version, index) => (
            <li
              key={version.version}
              className={collectionError ? undefined : "bundle-version-item"}
              hidden={Boolean(collectionError) && !exportFeedback[version.version]}
              ref={continuation?.version === version.version ? continuation.target : undefined}
              tabIndex={continuation?.version === version.version ? -1 : undefined}
            >
              <BundleVersionOperations
                bundle={version}
                isLatest={index === 0}
                publication={publication}
                publicationKnown={overviewReady && Boolean(overview) && !overviewReading}
                gate={memberGateOf(version)}
                memberPolicyKnown={memberPolicyKnownOf(version)}
                publish={publish}
                pending={pending}
                focusTarget={focusTarget}
                collectionError={collectionError}
                readError={readError}
                feedbackVisible={!collectionError || exportFeedback[version.version] === true}
                onExportStateChange={onExportStateChange}
              />
            </li>
          ))}
        </ul>
      </article>
    </li>
  );
}

function BundleOverviewHeader({
  version,
  publication,
}: {
  version: BundleVersion;
  publication?: OwnerBundlePublicationSummary;
}) {
  return (
    <header className="bundle-overview-header">
      <div>
        <p className="note">Bundle</p>
        <h3 id={`bundle-${version.bundle}`} tabIndex={-1}>
          {version.bundle}
        </h3>
        <p>{version.description}</p>
      </div>
      {publication && (
        <span
          role="status"
          className={publication.status === "delisted" ? "badge badge-danger" : "badge"}
        >
          {publication.status === "published" ? "已發佈" : "已撤回"}
        </span>
      )}
    </header>
  );
}

function BundleCollectionOutcome({
  bundle,
  publish,
  delist,
  readError,
  pending,
}: {
  bundle: string;
  publish: ReturnType<typeof usePublishBundle>;
  delist: ReturnType<typeof useDelistBundle>;
  readError: unknown;
  pending: boolean;
}) {
  const message = useRef<HTMLDivElement>(null);
  useEffect(() => {
    focusFeedback(message.current);
    if (message.current && document.activeElement === message.current) {
      message.current.scrollIntoView?.({ block: "start", behavior: "instant" });
    }
  }, [pending, publish.error, delist.error]);
  if (!pending && !publish.error && !delist.error) return null;
  return (
    <div>
      <div ref={message} tabIndex={-1} role="group" aria-label={`${bundle} 的操作結果`}>
        {pending && (
          <p role="status">
            正在送出或核對「{bundle}」；目前無法讀取 Bundle 清單，核對完成前不會再次送出。
          </p>
        )}
        <BundlePublicationFeedback
          bundle={bundle}
          publish={publish}
          delist={delist}
          readError={readError}
          pending={pending}
        />
      </div>
    </div>
  );
}

function BundlePublicationFeedback({
  bundle,
  publish,
  delist,
  readError,
  pending,
}: {
  bundle: string;
  publish: ReturnType<typeof usePublishBundle>;
  delist: ReturnType<typeof useDelistBundle>;
  readError: unknown;
  pending: boolean;
}) {
  if (pending) return null;
  return (
    <>
      <PublicationActionFeedback
        error={publish.error}
        readError={readError}
        action="發佈"
        target={bundle}
        message={`v${publish.variables?.version}：${actionFailureSentence(publish.error, writeFailureSentence(publish.error, "發佈"))}`}
      />
      <PublicationActionFeedback
        error={delist.error}
        readError={readError}
        action="撤回"
        target={bundle}
        message={actionFailureSentence(delist.error, writeFailureSentence(delist.error, "撤回"))}
      />
    </>
  );
}

function BundleOverviewPublication({
  publication,
  delist,
  disabled,
  focusTarget,
}: {
  publication: OwnerBundlePublicationSummary;
  delist: ReturnType<typeof useDelistBundle>;
  disabled: boolean;
  focusTarget: string;
}) {
  return (
    <section className="bundle-publication" aria-label="Bundle 發佈狀態">
      <dl className="bundle-publication-grid">
        <div>
          <dt>公開頁</dt>
          <dd>
            <Link
              tabIndex={0}
              to="/p/$publisher/$name"
              params={{ publisher: publication.publisher, name: publication.name }}
            >
              {publication.address}
            </Link>
          </dd>
        </div>
        <div>
          <dt>目前 Release</dt>
          <dd aria-live="polite" aria-atomic="true">
            {publication.latest_release ? (
              <>
                v{publication.latest_release.bundle_version} ·{" "}
                <Timestamp at={publication.latest_release.released_at} />
              </>
            ) : (
              "尚無 Release"
            )}
          </dd>
        </div>
      </dl>
      <DeliveryAudience publication={publication} />
      <p className="note">
        發佈狀態更新於 <Timestamp at={publication.status_changed_at} />
        。公開取得的實際人數目前未量測；Artifact 下載紀錄不等於 Publication 採用數。
      </p>
      {publication.status === "published" && (
        <ConfirmDelete
          scopeId={`bundle-delist-scope-${publication.name}`}
          label="撤回"
          confirmLabel="確認撤回"
          pending={delist.isPending}
          disabled={disabled}
          disabledReasonId={`${focusTarget}-pending`}
          onAsk={() => delist.reset()}
          onConfirm={() => {
            delist.mutate();
            const heading = document.getElementById(focusTarget);
            heading?.focus();
            heading?.scrollIntoView?.({ block: "start", behavior: "instant" });
          }}
          scope={
            <>
              撤回「{publication.address}」會停止新的公開取得。既有取得副本、Bundle Version 與
              Release 紀錄保留， 可用同一個公開名稱重新發佈。這不會刪除 Bundle
              或其他發佈物；需要刪除的資料須另外處理。
            </>
          }
        />
      )}
    </section>
  );
}

interface BundleVersionActionProps {
  bundle: BundleVersion;
  publication?: OwnerBundlePublicationSummary;
  publicationKnown: boolean;
  gate: MemberGate;
  memberPolicyKnown: boolean;
  publish: ReturnType<typeof usePublishBundle>;
  pending: boolean;
  focusTarget: string;
  collectionError: unknown;
  readError: unknown;
  feedbackVisible: boolean;
  onExportStateChange: (version: string, active: boolean) => void;
}

function BundleVersionOperations({
  bundle,
  isLatest,
  publication,
  publicationKnown,
  gate,
  memberPolicyKnown,
  publish,
  pending,
  focusTarget,
  collectionError,
  readError,
  feedbackVisible,
  onExportStateChange,
}: BundleVersionActionProps & { isLatest: boolean }) {
  return (
    <div>
      {!collectionError && (
        <>
          <p>
            <strong>v{bundle.version}</strong> {isLatest && <span className="badge">最新建立</span>}
            {publication?.latest_release?.bundle_version === bundle.version && (
              <span className="badge">目前 Release</span>
            )}
          </p>
          <p>{bundle.description}</p>
          <p className="note">
            成員：{" "}
            {bundle.members.map((member, index) => (
              <span key={member.version_id}>
                {index > 0 && "、"}
                <Link
                  tabIndex={0}
                  to="/skills/$skillId/versions/$versionId"
                  params={{ skillId: member.skill_id, versionId: member.version_id }}
                >
                  {member.name} v{member.version_number}
                </Link>
              </span>
            ))}
          </p>
          <p className="note">{PLUGIN_SCOPE_NOTE}</p>
        </>
      )}
      <BundleVersionActions
        bundle={bundle}
        publication={publication}
        publicationKnown={publicationKnown}
        gate={gate}
        memberPolicyKnown={memberPolicyKnown}
        publish={publish}
        pending={pending}
        focusTarget={focusTarget}
        collectionError={collectionError}
        readError={readError}
        feedbackVisible={feedbackVisible}
        onExportStateChange={onExportStateChange}
      />
    </div>
  );
}

function BundleVersionActions({
  bundle,
  publication,
  publicationKnown,
  gate,
  memberPolicyKnown,
  publish,
  pending,
  focusTarget,
  collectionError,
  readError,
  feedbackVisible,
  onExportStateChange,
}: BundleVersionActionProps) {
  const [attested, setAttested] = useState(false);
  const exportBundle = useExportBundle(bundle.bundle, bundle.version);
  const hiddenLoginError = unauthenticated(exportBundle.error) && unauthenticated(readError);
  useEffect(() => {
    onExportStateChange(bundle.version, !exportBundle.isIdle && !hiddenLoginError);
  }, [bundle.version, exportBundle.isIdle, hiddenLoginError, onExportStateChange]);
  const [exportRequest, setExportRequest] = useState(0);
  const download = useRef<HTMLAnchorElement>(null);
  useContinuationFocus(
    exportRequest ? String(exportRequest) : undefined,
    exportBundle.isSuccess && feedbackVisible,
    download,
  );
  const { needsAttestation, refusal } = gate;
  const disabledReason =
    refusal ??
    (needsAttestation && !attested ? "發佈前需要確認你有權重新散布所有成員。" : undefined);
  const blockedReason = publicationKnown
    ? memberPolicyKnown
      ? disabledReason
      : "散布需求尚未確認；請先重新讀取可加入 Bundle 的版本。"
    : "發佈狀態尚未確認；重新整理並成功讀取概覽後才能發佈。";

  return (
    <>
      {!collectionError && (
        <>
          <BundleAttestation
            required={needsAttestation}
            checked={attested}
            onChange={setAttested}
            disabled={pending}
            disabledReasonId={`${focusTarget}-pending`}
          />
          <p className="bundle-version-actions">
            <button
              type="button"
              onClick={() => {
                setExportRequest((request) => request + 1);
                exportBundle.mutate();
              }}
              disabled={exportBundle.isPending}
            >
              {exportBundle.isPending
                ? `正在匯出 v${bundle.version}…`
                : `匯出 v${bundle.version} Plugin`}
            </button>{" "}
            <button
              type="button"
              disabled={pending || Boolean(blockedReason)}
              aria-describedby={
                pending
                  ? `${focusTarget}-pending`
                  : blockedReason
                    ? `bundle-publish-disabled-${bundle.bundle}-${bundle.version}`
                    : undefined
              }
              onClick={() => {
                publish.mutate({
                  name: publication ? undefined : bundle.bundle,
                  version: bundle.version,
                  rightsAttested: attested,
                });
                const heading = document.getElementById(focusTarget);
                heading?.focus();
                heading?.scrollIntoView?.({ block: "start", behavior: "instant" });
              }}
            >
              {publish.isPending && publish.variables?.version === bundle.version
                ? `正在發佈 v${bundle.version}…`
                : !publicationKnown
                  ? "確認發佈狀態後可操作"
                  : publication
                    ? `發佈 v${bundle.version}`
                    : `首次發佈 v${bundle.version}`}
            </button>
          </p>
          {blockedReason && (
            <p className="note" id={`bundle-publish-disabled-${bundle.bundle}-${bundle.version}`}>
              {blockedReason}
            </p>
          )}
        </>
      )}
      <BundleActionFeedback
        bundle={bundle}
        exportBundle={exportBundle}
        continuationRef={download}
        collectionError={collectionError}
        hiddenLoginError={hiddenLoginError}
        visible={feedbackVisible}
      />
    </>
  );
}

function BundleAttestation({
  required,
  checked,
  onChange,
  disabled,
  disabledReasonId,
}: {
  required: boolean;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled: boolean;
  disabledReasonId: string;
}) {
  if (!required) return null;
  return (
    <p>
      <label>
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-describedby={disabled ? disabledReasonId : undefined}
          onChange={(event) => onChange(event.target.checked)}
        />{" "}
        我確認有權重新散布此版本的所有成員
      </label>
    </p>
  );
}

function BundleActionFeedback({
  bundle,
  exportBundle,
  continuationRef,
  collectionError,
  hiddenLoginError,
  visible,
}: {
  bundle: BundleVersion;
  exportBundle: ReturnType<typeof useExportBundle>;
  continuationRef: RefObject<HTMLAnchorElement | null>;
  collectionError: unknown;
  hiddenLoginError: boolean;
  visible: boolean;
}) {
  const message = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!collectionError || !visible) return;
    focusFeedback(message.current);
    if (message.current && document.activeElement === message.current) {
      message.current.scrollIntoView?.({ block: "start", behavior: "instant" });
    }
  }, [collectionError, visible, exportBundle.status]);
  if (exportBundle.isIdle || hiddenLoginError) return null;
  return (
    <div
      role="group"
      aria-label={`${bundle.bundle} v${bundle.version} 的匯出結果`}
      ref={message}
      tabIndex={-1}
    >
      {Boolean(collectionError) &&
        (exportBundle.isPending ? (
          <p role="status">
            正在匯出「{bundle.bundle}」v{bundle.version} Plugin；目前無法讀取 Bundle
            清單，請等候結果。
          </p>
        ) : (
          <p className="note">
            「{bundle.bundle}」v{bundle.version} 的匯出結果
          </p>
        ))}
      <AcquisitionFailure
        error={exportBundle.error}
        what={`匯出「${bundle.bundle}」v${bundle.version} Plugin`}
        fallback="匯出沒有完成；請確認版本狀態後再試一次。"
      />
      {exportBundle.isSuccess && (
        <p role="status">
          <a
            ref={continuationRef}
            tabIndex={0}
            href={`${API_BASE_URL}${exportBundle.data.content_url}`}
          >
            下載 {exportBundle.data.file_name}
          </a>
          （到期時間：
          <Timestamp at={exportBundle.data.expires_at} />）{" · "}
          <Link
            tabIndex={0}
            to="/workspace/downloads"
            resetScroll={false}
            search={{ artifact: exportBundle.data.artifact_id }}
            onClick={(event) => {
              if (
                event.button === 0 &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.altKey &&
                !event.shiftKey
              )
                revealDownloadRecord(exportBundle.data.artifact_id);
            }}
          >
            查看這次交付紀錄
          </Link>
        </p>
      )}
    </div>
  );
}

interface BundleCreationEvents {
  onCreateStart: () => void;
  onCreated: (version: BundleVersion) => void;
}

function BundleCreationSection({
  onCreateStart,
  onCreated,
  memberFocus,
  selectedVersion,
  choices,
  choicesPending,
  choicesError,
  hasMoreChoices,
}: BundleCreationEvents & {
  memberFocus?: MemberFocus;
  selectedVersion?: string;
  choices: MemberChoice[];
  choicesPending: boolean;
  choicesError: Error | null;
  hasMoreChoices: boolean;
}) {
  const bundles = useOwnBundles();
  const createDetails = useRef<HTMLDetailsElement>(null);
  const hasBundles = (bundles.data?.bundles.length ?? 0) > 0;

  useEffect(() => {
    if (selectedVersion && createDetails.current) createDetails.current.open = true;
  }, [selectedVersion]);

  return (
    <section aria-label="建立 Bundle">
      <details className="bundle-create" ref={createDetails}>
        <summary>
          {bundles.error || bundles.isPending
            ? "建立 Bundle"
            : hasBundles
              ? "建立另一個 Bundle"
              : "建立第一個 Bundle"}
        </summary>
        <CreateBundleForm
          onCreateStart={onCreateStart}
          onCreated={onCreated}
          memberFocus={memberFocus}
          choices={choices}
          choicesPending={choicesPending}
          choicesError={choicesError}
          hasMoreChoices={hasMoreChoices}
          selectedVersion={selectedVersion}
        />
      </details>
    </section>
  );
}

function CreateBundleForm({
  onCreateStart,
  onCreated,
  memberFocus,
  choices,
  choicesPending,
  choicesError,
  hasMoreChoices,
  selectedVersion,
}: BundleCreationEvents & {
  memberFocus?: MemberFocus;
  choices: MemberChoice[];
  choicesPending: boolean;
  choicesError: Error | null;
  hasMoreChoices: boolean;
  selectedVersion?: string;
}) {
  const create = useCreateBundleVersion();
  const [name, setName] = useState("");
  const [version, setVersion] = useState("");
  const [description, setDescription] = useState("");
  const [selected, setSelected] = useState<Map<string, string>>(new Map());
  const appliedVersion = useRef<string | undefined>(undefined);
  const continuationSelect = useRef<HTMLSelectElement>(null);
  const nameId = useId();
  const versionId = useId();
  const descriptionId = useId();
  const noMembersId = useId();
  const continuation = useMemo(
    () => continuationFor(choices, selectedVersion),
    [choices, selectedVersion],
  );
  const choicesReady = !choicesPending && !choicesError;
  const continuationId = selectedVersion?.toLowerCase();

  function clearResult() {
    if (!create.isPending && (create.isSuccess || create.isError)) create.reset();
  }

  useEffect(() => {
    if (
      !continuation ||
      !choicesReady ||
      create.isPending ||
      appliedVersion.current === continuationId
    )
      return;
    appliedVersion.current = continuationId;
    setSelected(new Map([[continuation.choice.skillId, continuation.memberVersion.version_id]]));
  }, [choicesReady, continuation, continuationId, create.isPending]);

  useContinuationFocus(continuationId, Boolean(continuation && choicesReady), continuationSelect);

  function selectVersion(skillId: string, memberVersionId: string) {
    clearResult();
    setSelected((current) => {
      const next = new Map(current);
      if (memberVersionId) next.set(skillId, memberVersionId);
      else next.delete(skillId);
      return next;
    });
  }

  return (
    <form
      className="bundle-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (create.isPending || !choicesReady) return;
        const memberVersionIds = Array.from(selected.values());
        onCreateStart();
        create.mutate(
          {
            name: name.trim(),
            version: version.trim(),
            description: description.trim(),
            memberVersionIds,
          },
          {
            onSuccess: (result) => {
              onCreated(result);
              setName("");
              setVersion("");
              setDescription("");
              setSelected(new Map());
            },
          },
        );
      }}
    >
      <h3>建立 Bundle Version</h3>
      <BundleIdentityFields
        onEdit={clearResult}
        nameId={nameId}
        name={name}
        onName={setName}
        versionId={versionId}
        version={version}
        onVersion={setVersion}
        descriptionId={descriptionId}
        description={description}
        onDescription={setDescription}
        pending={create.isPending}
      />
      <BundleMemberChoices
        memberFocus={memberFocus}
        choices={choices}
        choicesReady={choicesReady}
        hasMoreChoices={hasMoreChoices}
        selectedVersion={selectedVersion}
        continuation={continuation}
        continuationSelect={continuationSelect}
        selected={selected}
        onSelect={selectVersion}
        pending={create.isPending}
      />
      <BundleCreationAction
        create={create}
        choicesReady={choicesReady}
        selectedCount={selected.size}
        noMembersId={noMembersId}
      />
    </form>
  );
}

function BundleCreationAction({
  create,
  choicesReady,
  selectedCount,
  noMembersId,
}: {
  create: ReturnType<typeof useCreateBundleVersion>;
  choicesReady: boolean;
  selectedCount: number;
  noMembersId: string;
}) {
  return (
    <>
      <p>
        <button
          type="submit"
          disabled={create.isPending || !choicesReady || selectedCount === 0}
          aria-describedby={
            !choicesReady
              ? "bundle-members-read-status"
              : selectedCount === 0
                ? noMembersId
                : undefined
          }
        >
          {create.isPending ? "建立中…" : "建立"}
        </button>
      </p>
      {selectedCount === 0 && (
        <p className="note" id={noMembersId}>
          先選擇至少一個要放入 Bundle 的小工具版本。
        </p>
      )}
      {create.isError && (
        <p role="alert">{actionFailureSentence(create.error, "建立沒有成功，可以再試一次。")}</p>
      )}
      {create.isSuccess && (
        <p role="status">
          已建立 {create.data.bundle} v{create.data.version}。
        </p>
      )}
    </>
  );
}

function BundleIdentityFields({
  nameId,
  name,
  onName,
  versionId,
  version,
  onVersion,
  descriptionId,
  description,
  onDescription,
  pending,
  onEdit,
}: {
  nameId: string;
  name: string;
  onName: (value: string) => void;
  versionId: string;
  version: string;
  onVersion: (value: string) => void;
  descriptionId: string;
  description: string;
  onDescription: (value: string) => void;
  pending: boolean;
  onEdit: () => void;
}) {
  return (
    <>
      <div className="field">
        <label htmlFor={nameId}>名稱</label>
        <input
          id={nameId}
          value={name}
          onChange={(event) => {
            onEdit();
            onName(event.target.value);
          }}
          required
          disabled={pending}
        />
      </div>
      <div className="field">
        <label htmlFor={versionId}>版本（semver，例如 1.0.0）</label>
        <input
          id={versionId}
          value={version}
          onChange={(event) => {
            onEdit();
            onVersion(event.target.value);
          }}
          required
          disabled={pending}
        />
      </div>
      <div className="field">
        <label htmlFor={descriptionId}>說明</label>
        <textarea
          id={descriptionId}
          value={description}
          onChange={(event) => {
            onEdit();
            onDescription(event.target.value);
          }}
          required
          disabled={pending}
        />
      </div>
    </>
  );
}

function BundleMemberChoices({
  memberFocus,
  choices,
  choicesReady,
  hasMoreChoices,
  selectedVersion,
  continuation,
  continuationSelect,
  selected,
  onSelect,
  pending,
}: {
  memberFocus?: MemberFocus;
  choices: MemberChoice[];
  choicesReady: boolean;
  hasMoreChoices: boolean;
  selectedVersion?: string;
  continuation?: ContinuationChoice;
  continuationSelect: RefObject<HTMLSelectElement | null>;
  selected: Map<string, string>;
  onSelect: (skillId: string, versionId: string) => void;
  pending: boolean;
}) {
  return (
    <fieldset>
      <legend>成員版本</legend>
      <p className="note">每個小工具明確選一個不可變版本；平台不會替你改成最新版本。</p>
      {choicesReady && !hasMoreChoices && selectedVersion && !continuation && (
        <p role="status" className="note">
          無法確認要接續的 Version，因此沒有自動選擇其他版本。
        </p>
      )}
      {choicesReady && continuation && (
        <p role="status" className="note">
          從 v{continuation.memberVersion.version_number} 接續建立 Bundle。
        </p>
      )}
      {choicesReady && !hasMoreChoices && choices.length === 0 && (
        <p className="note">還沒有可以選的小工具——先建立至少一個有版本的小工具。</p>
      )}
      {choices.map((choice) => (
        <div className="field bundle-member" key={choice.skillId}>
          <label htmlFor={`bundle-member-${choice.skillId}`}>{choice.name}</label>
          <select
            id={`bundle-member-${choice.skillId}`}
            ref={
              memberFocus?.skillId === choice.skillId
                ? memberFocus.bindTarget
                : continuation?.choice.skillId === choice.skillId
                  ? continuationSelect
                  : undefined
            }
            value={selected.get(choice.skillId) ?? ""}
            onChange={(event) => onSelect(choice.skillId, event.target.value)}
            disabled={!choicesReady || pending}
            aria-describedby={!choicesReady ? "bundle-members-read-status" : undefined}
            data-bundle-version={
              continuation?.choice.skillId === choice.skillId
                ? continuation.memberVersion.version_id
                : undefined
            }
          >
            <option value="">不加入</option>
            {choice.versions.map((memberVersion) => (
              <option key={memberVersion.version_id} value={memberVersion.version_id}>
                v{memberVersion.version_number} · {memberVersion.content_hash}
              </option>
            ))}
          </select>
        </div>
      ))}
    </fieldset>
  );
}
