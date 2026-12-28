import { useEffect, useState } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { Loading } from "../../shared/ui/Loading";
import { ReadFailure } from "../../shared/ui/LoginRequired";
import { Timestamp } from "../../shared/ui/Timestamp";
import { formatAt } from "../../shared/ui/Timestamp.model";
import { LabelledBadge } from "../../shared/ui/LabelledBadge";
import { SOURCE_LABELS } from "../../shared/ui/LicenseBadge.model";
import { Findings } from "../../shared/ui/Findings";
import { API_BASE_URL, isNotFound } from "../../core/api/client";
import {
  useAcquirePublication,
  usePublicPublication,
  type BundleMemberChange,
  type PublicPublication as PublicPublicationData,
  type PublicRelease,
} from "./publishing.service";
import { AcquisitionFailure } from "./components/AcquisitionFailure";
import { DeliveryAudience } from "./components/DeliveryAudience";
import "./PublicPublication.page.css";

function memberChangeSentence(change: BundleMemberChange): string {
  switch (change.change) {
    case "added":
      return `${change.name}：新增（v${change.to}）`;
    case "removed":
      return `${change.name}：移除（原為 v${change.from}）`;
    default:
      return `${change.name}：v${change.from} 升到 v${change.to}`;
  }
}

const skillVersionOf = (r: PublicRelease) => `v${r.version_number}`;
const bundleVersionOf = (r: PublicRelease) => `v${r.version}`;

function ReleaseHistory({
  releases,
  versionOf,
}: {
  releases: PublicRelease[];
  versionOf: (r: PublicRelease) => string;
}) {
  if (releases.length <= 1) return null;
  return (
    <details>
      <summary>歷次 Release（{releases.length}）</summary>
      <ul>
        {releases.map((r, i) => (
          <li key={`${r.content_hash}-${i}`}>
            {versionOf(r)}，<Timestamp at={r.released_at} />，<code>{r.content_hash}</code>
            {r.changes && r.changes.length > 0 && (
              <ul>
                {r.changes.map((c) => (
                  <li key={c.name}>{memberChangeSentence(c)}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

function AcquireAction({
  acquire,
  focusAcquisitionError,
  releases,
  versionOf,
}: {
  acquire: ReturnType<typeof useAcquirePublication>;
  focusAcquisitionError: boolean;
  releases: PublicRelease[];
  versionOf: (r: PublicRelease) => string;
}) {
  const [chosenId, setChosenId] = useState("");
  const [newest, ...earlier] = releases;
  const chosen = earlier.find((r) => r.release_id === chosenId);
  return (
    <section className="publication-acquire" data-role="publication-acquire">
      <div>
        <p className="page-eyebrow">Ready to use</p>
        <h2>取得這份套件</h2>
        <p>先核對上方的靜態掃描、License 與可散布性，再下載不可變的版本。</p>
      </div>
      <div className="publication-acquire-action">
        {earlier.length > 0 && (
          <label>
            要下載的版本{" "}
            <select
              value={chosen?.release_id ?? ""}
              disabled={acquire.isPending}
              onChange={(event) => {
                setChosenId(event.target.value);
                acquire.reset();
              }}
            >
              <option value="">{versionOf(newest)}（目前版本）</option>
              {earlier.map((r) => (
                <option key={r.release_id} value={r.release_id}>
                  {versionOf(r)}，{formatAt(r.released_at, "minute")}
                </option>
              ))}
            </select>
          </label>
        )}
        {chosen && <p className="note">這不是目前的版本；上方的掃描與授權資訊屬於目前版本。</p>}
        <button
          className="action"
          type="button"
          onClick={() => acquire.mutate(chosen?.release_id)}
          disabled={acquire.isPending}
        >
          {acquire.isPending ? "建立下載中…" : "下載"}
        </button>
        {acquire.isError && <p className="note">上次下載的回饋</p>}
        <AcquisitionFailure
          error={acquire.error}
          what="這個下載"
          fallback="下載沒有成功，可以再試一次。"
          focusOnError={focusAcquisitionError}
        />
        {acquire.isSuccess && (
          <p role="status">
            <a href={`${API_BASE_URL}${acquire.data.content_url}`}>下載 {acquire.data.file_name}</a>
            （到期時間：
            <Timestamp at={acquire.data.expires_at} />）{" ｜ "}
            <Link to="/workspace/downloads" search={{ artifact: acquire.data.artifact_id }}>
              在交付紀錄查看這一份
            </Link>
          </p>
        )}
      </div>
    </section>
  );
}

function MissingPublicationContent() {
  return <p className="note">未測量——這個發佈物標記為提供中，但伺服器沒有附上版本內容。</p>;
}

function UnavailablePublication({ data }: { data: PublicPublicationData }) {
  return (
    <article className="public-publication-page">
      <header className="publication-hero">
        <p className="page-eyebrow">Public package</p>
        <h1>{data.name}</h1>
        <p role="alert">{data.availability.label}</p>
        <p className="note">{data.availability.note}</p>
      </header>
      {data.delisted_at && (
        <p className="note">
          撤回時間：
          <Timestamp at={data.delisted_at} />
        </p>
      )}
    </article>
  );
}

function PublicBundle({
  data,
  acquire,
  focusAcquisitionError,
}: {
  data: PublicPublicationData;
  acquire: ReturnType<typeof useAcquirePublication>;
  focusAcquisitionError: boolean;
}) {
  const bundle = data.bundle;
  const bundleRelease = data.bundle_release;
  if (!bundle || !bundleRelease) return <MissingPublicationContent />;

  return (
    <article className="public-publication-page">
      <header className="publication-hero">
        <p className="page-eyebrow">Public bundle</p>
        <h1>{data.name}</h1>
        <p>{bundle.description}</p>
        <p className="note">
          由 {data.publisher} 發佈，Bundle 版本 v{bundle.version}。
        </p>
      </header>
      <section>
        <h2>成員</h2>
        <ul data-role="evidence">
          {bundle.members.map((member) => (
            <li key={member.name}>
              {member.name} · v{member.version_number}
            </li>
          ))}
        </ul>
      </section>
      <DeliveryAudience publication={data} level={2} />
      <section className="publication-trust" data-role="publication-trust">
        <div className="publication-trust-card">
          <h2>靜態掃描</h2>
          <Findings findings={bundleRelease.findings} />
        </div>
      </section>
      {data.acquisition.available && (
        <AcquireAction
          acquire={acquire}
          focusAcquisitionError={focusAcquisitionError}
          releases={data.releases}
          versionOf={bundleVersionOf}
        />
      )}
      <details>
        <summary>進階資訊（識別碼）</summary>
        <p>
          內容雜湊：<code>{bundleRelease.content_hash}</code>
        </p>
      </details>
      <ReleaseHistory releases={data.releases} versionOf={bundleVersionOf} />
    </article>
  );
}

function PublicSkill({
  data,
  acquire,
  focusAcquisitionError,
}: {
  data: PublicPublicationData;
  acquire: ReturnType<typeof useAcquirePublication>;
  focusAcquisitionError: boolean;
}) {
  const skill = data.skill;
  const release = data.release;
  if (!skill || !release) return <MissingPublicationContent />;

  return (
    <article className="public-publication-page">
      <header className="publication-hero">
        <p className="page-eyebrow">Public skill</p>
        <h1>{skill.name}</h1>
        <p>{skill.summary}</p>
        <p className="note">
          由 {data.publisher} 發佈，稱為 {data.name}。
        </p>
        <p>
          目前版本：v{release.version_number}，發佈於 <Timestamp at={release.released_at} />
        </p>
      </header>
      <DeliveryAudience publication={data} level={2} />
      <section className="publication-trust" data-role="publication-trust">
        <div className="publication-trust-card">
          <h2>靜態掃描</h2>
          <Findings findings={release.findings} />
        </div>
        <div className="publication-trust-card">
          <h2>License 與可散布性</h2>
          {release.license.expression ? (
            <p>
              <code className="license-expression">{release.license.expression}</code>{" "}
              {release.license.source && (
                <span className="badge badge-license-source">
                  {SOURCE_LABELS[release.license.source] ?? release.license.source}
                </span>
              )}
            </p>
          ) : (
            <p className="note">未宣告——沒有人替這個版本宣告 License。</p>
          )}
          <p>
            <LabelledBadge kind="redistribution" value={release.redistribution} />
          </p>
        </div>
      </section>
      {data.acquisition.available && (
        <AcquireAction
          acquire={acquire}
          focusAcquisitionError={focusAcquisitionError}
          releases={data.releases}
          versionOf={skillVersionOf}
        />
      )}
      <details>
        <summary>進階資訊（識別碼）</summary>
        <p>
          內容雜湊：<code>{release.content_hash}</code>
        </p>
      </details>
      <ReleaseHistory releases={data.releases} versionOf={skillVersionOf} />
    </article>
  );
}

export function PublicPublication() {
  const { publisher, name } = useParams({ from: "/p/$publisher/$name" });
  return <PublicationContent key={`${publisher}/${name}`} publisher={publisher} name={name} />;
}

function PublicationContent({ publisher, name }: { publisher: string; name: string }) {
  const publication = usePublicPublication(publisher, name);
  const acquire = useAcquirePublication(publisher, name);
  const [acknowledgedError, setAcknowledgedError] = useState<Error | null>(null);
  const availability = publication.data?.availability.value;

  useEffect(() => {
    if (
      (publication.isPending || publication.error || availability !== "available") &&
      document.activeElement === document.body
    ) {
      document.getElementById("main-content")?.focus();
    }
  }, [publication.isPending, publication.error, availability]);

  if (publication.isPending || publication.error) {
    const missing = isNotFound(publication.error);
    const paused = publication.fetchStatus === "paused";
    return (
      <section>
        <h1>公開發佈物</h1>
        {(publication.isPending || paused) && <Loading what="這個發佈物" paused={paused} />}
        <ReadFailure
          error={publication.error}
          what="這個發佈物"
          retry={
            missing
              ? undefined
              : () => {
                  setAcknowledgedError(acquire.error);
                  void publication.refetch();
                }
          }
          retrying={publication.fetchStatus !== "idle"}
          focusTarget="main-content"
        >
          {missing && <p role="alert">沒有這個發佈物。</p>}
        </ReadFailure>
      </section>
    );
  }
  if (!publication.data) return null;
  if (publication.data.availability.value !== "available") {
    return <UnavailablePublication data={publication.data} />;
  }
  if (publication.data.kind === "bundle") {
    return (
      <PublicBundle
        data={publication.data}
        acquire={acquire}
        focusAcquisitionError={acquire.error !== acknowledgedError}
      />
    );
  }
  return (
    <PublicSkill
      data={publication.data}
      acquire={acquire}
      focusAcquisitionError={acquire.error !== acknowledgedError}
    />
  );
}
