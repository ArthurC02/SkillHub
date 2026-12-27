import { Loading } from "../../../shared/ui/Loading";
import { ReadFailure } from "../../../shared/ui/LoginRequired";
import { canRetainLoadedPage, isWriteResultUnknown } from "../../../core/api/client";
import { ListFreshness } from "../../../shared/ui/ListFreshness";
import { usePaginationFocus } from "../../../shared/ui/usePaginationFocus";
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { isSkillAlreadyGone, useDeleteSkill, useOwnSkillPages } from "../../skill";
import { ConfirmDelete } from "../../../shared/ui/ConfirmDelete";
import { useGenerateEntryPoint } from "../../creation";
import { useCreationEntryPoint } from "../../creation";
import { CreateHub } from "../../creation";
import { StateIcon } from "../../../shared/ui/StateIcon";
import type { OwnSkill, Redistribution } from "../../../core/api/types";
import { REDISTRIBUTION_BADGE } from "./WorkspaceSkills.model";
import { TakedownMenuItem, TakedownNotice } from "./SkillTakedown";
import "./WorkspaceSkills.page.css";

function redistributionOf(value: string) {
  return Object.prototype.hasOwnProperty.call(REDISTRIBUTION_BADGE, value)
    ? REDISTRIBUTION_BADGE[value as Redistribution]
    : REDISTRIBUTION_BADGE.unknown;
}

const TILE_TONES = 4;

function toneOf(skillId: string) {
  return [...skillId].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % TILE_TONES;
}

function initialOf(name: string) {
  return Array.from(name.trim())[0]?.toUpperCase() ?? "?";
}

const MENU = ".skill-menu[open]";

function useMenuDismiss() {
  useEffect(() => {
    const onPointer = (e: PointerEvent) => {
      for (const menu of document.querySelectorAll<HTMLDetailsElement>(MENU)) {
        if (!(e.target instanceof Node && menu.contains(e.target))) menu.open = false;
      }
    };
    const onKey = (e: KeyboardEvent) => {
      const menu = document.querySelector<HTMLDetailsElement>(MENU);
      if (e.key !== "Escape" || !menu) return;
      menu.open = false;
      menu.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, []);
}

function MenuItem({ glyph, label, hint }: { glyph: string; label: string; hint: string }) {
  return (
    <>
      <span className="skill-menu-glyph" aria-hidden="true">
        {glyph}
      </span>
      <span className="skill-menu-text">
        <strong>{label}</strong>
        <span className="skill-menu-hint">{hint}</span>
      </span>
    </>
  );
}

function SkillFlags({ skill }: { skill: OwnSkill }) {
  const redistribution = redistributionOf(skill.redistribution);
  const scanned = skill.risk.scan_status === "scanned";
  const flags = [
    redistribution.danger && (
      <span key="redistribution" className="badge badge-danger">
        {redistribution.text}
      </span>
    ),
    skill.access_restriction && (
      <span key="restriction" className="badge badge-danger">
        授權保留：{skill.access_restriction}
      </span>
    ),
    skill.redistribution === "generated" && (
      <span key="generated" className="badge badge-unverified">
        平台生成，未經人工檢視
      </span>
    ),
    scanned && skill.risk.warnings > 0 && (
      <span key="warnings" className="badge badge-risk">
        <StateIcon state="fail" />
        警告 {skill.risk.warnings}
      </span>
    ),
    ...(scanned ? skill.risk.disclosures : []).map((d) => (
      <span key={d.code} className="badge badge-risk-flag">
        <StateIcon state="fail" />
        {d.label}
      </span>
    )),
  ].filter(Boolean);
  if (flags.length === 0) return null;
  return <p className="badge-row skill-card-flags">{flags}</p>;
}

function SkillCardFooter({
  skill,
  onMessage,
}: {
  skill: OwnSkill;
  onMessage: (message: string) => void;
}) {
  return (
    <div className="skill-card-footer">
      {skill.takedown && (
        <TakedownNotice skill={skill} takedown={skill.takedown} onMessage={onMessage} />
      )}
      <SkillFlags skill={skill} />
      <p className="skill-card-verification">
        <span>工作區驗證：</span>
        <strong>{skill.verification.label}</strong>
      </p>
      <Link
        className="skill-card-validation"
        tabIndex={0}
        to="/lab/test-cases"
        search={{ skill: skill.skill_id }}
      >
        測試題與試跑 <span aria-hidden="true">→</span>
      </Link>
    </div>
  );
}

function SkillCard({
  skill,
  remove,
  onMessage,
  focusRef,
}: {
  skill: OwnSkill;
  remove: ReturnType<typeof useDeleteSkill>;
  onMessage: (message: string) => void;
  focusRef?: (element: HTMLLIElement | null) => void;
}) {
  return (
    <li
      className="search-result skill-card"
      data-tone={toneOf(skill.skill_id)}
      ref={focusRef}
      tabIndex={focusRef ? -1 : undefined}
    >
      <Link
        className="skill-card-link"
        tabIndex={0}
        to="/skills/$skillId"
        params={{ skillId: skill.skill_id }}
      >
        <span className="skill-cover" aria-hidden="true" />
        <span className="skill-card-head">
          <span className="skill-mono" aria-hidden="true">
            {initialOf(skill.name)}
          </span>
          <strong className="skill-card-name">{skill.name}</strong>
        </span>
        <span className="skill-card-summary">{skill.summary}</span>
      </Link>
      <SkillCardFooter skill={skill} onMessage={onMessage} />
      <details className="skill-menu" name="skill-menu">
        <summary aria-label={`管理「${skill.name}」`}>
          管理
          <span className="skill-menu-caret" aria-hidden="true">
            ▾
          </span>
        </summary>
        <ul className="skill-menu-list">
          <li>
            <Link
              className="skill-menu-item"
              tabIndex={0}
              to="/skills/$skillId/files"
              params={{ skillId: skill.skill_id }}
            >
              <MenuItem glyph="▤" label="檔案" hint="瀏覽套件裡的每個檔案" />
            </Link>
          </li>
          <li>
            <Link
              className="skill-menu-item"
              tabIndex={0}
              to="/skills/$skillId/package"
              params={{ skillId: skill.skill_id }}
              search={{ version: undefined }}
            >
              <MenuItem glyph="↓" label="打包與下載" hint="產生可以帶走的套件" />
            </Link>
          </li>
          <li>
            <Link
              className="skill-menu-item"
              tabIndex={0}
              to="/lab/test-cases"
              search={{ skill: skill.skill_id }}
            >
              <MenuItem glyph="✓" label="測試題" hint="設計測試並試跑" />
            </Link>
          </li>
          {skill.forked_from_skill_id && (
            <li>
              <Link
                className="skill-menu-item"
                tabIndex={0}
                to="/skills/$skillId"
                params={{ skillId: skill.forked_from_skill_id }}
              >
                <MenuItem glyph="↗" label="複製來源小工具" hint="打開被複製 的原版" />
              </Link>
            </li>
          )}
          {!skill.takedown && <TakedownMenuItem skill={skill} onMessage={onMessage} />}
          <li className="skill-menu-delete">
            <ConfirmDelete
              scopeId={`skill-delete-scope-${skill.skill_id}`}
              pending={remove.isPending}
              onAsk={() => {
                onMessage("");
                remove.reset();
              }}
              onConfirm={() =>
                remove.mutate(skill.skill_id, {
                  onSuccess: (result) => onMessage(`已刪除。${result.note}`),
                })
              }
              scope={
                <>
                  刪除的是這個小工具
                  在你工作區裡的存在：它會離開這份清單與搜尋結果，也不能再拿來試跑或打包。
                  版本快照會凍結保留，不隨這次刪除消失，所以誤刪還有救； 別人 複製過的版本與歷史
                  試跑紀錄引用的內容不受影響——那是他們的溯源鏈，不是你的。
                  已經打包好的下載檔案要另外刪，在下載紀錄那一頁。
                </>
              }
            />
          </li>
        </ul>
      </details>
    </li>
  );
}

function SkillListProgress({
  shown,
  total,
  hasNextPage,
  isFetchingNextPage,
  onFetchNextPage,
  paused,
  buttonRef,
}: {
  shown: number;
  total: number;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onFetchNextPage: () => void;
  paused: boolean;
  buttonRef: (element: HTMLButtonElement | null) => void;
}) {
  return (
    <div className="skill-list-progress">
      <p className="note" role="status" aria-live="polite">
        已顯示 {shown} / {total} 個小工具
      </p>
      {hasNextPage && (
        <button
          type="button"
          disabled={isFetchingNextPage || paused}
          ref={buttonRef}
          onClick={onFetchNextPage}
        >
          {paused ? "等待連線…" : isFetchingNextPage ? "載入中…" : "載入更多"}
        </button>
      )}
    </div>
  );
}

export function WorkspaceSkills() {
  const skills = useOwnSkillPages();
  const remove = useDeleteSkill();
  const [message, setMessage] = useState("");
  const generateExposed = useGenerateEntryPoint();
  const creationExposed = useCreationEntryPoint();
  const nextPageFailure = canRetainLoadedPage(skills.error, skills.isFetchNextPageError);
  const data = skills.error && !nextPageFailure ? undefined : skills.data;
  const pages = data?.pages ?? [];
  const rows = Array.from(
    new Map(pages.flatMap((page) => page.skills).map((skill) => [skill.skill_id, skill])).values(),
  );
  const lastPage = pages[pages.length - 1];
  const total = Math.max(rows.length, lastPage?.total ?? 0);
  const hasSkills = rows.length > 0;
  const isEmpty = skills.isSuccess && skills.fetchStatus === "idle" && !hasSkills;
  const {
    loadMore,
    bindTarget,
    headingRef,
    row: continuationRow,
  } = usePaginationFocus(skills, rows);
  useMenuDismiss();

  return (
    <section>
      <h1 id="workspace-skills-heading" tabIndex={-1} ref={headingRef}>
        資產庫
      </h1>
      {hasSkills && (
        <p className="note" data-role="teaching">
          複製與匯入的都在這裡；公開目錄的不在。
        </p>
      )}

      {isEmpty && (
        <>
          <p role="status">資產庫還沒有任何小工具——這是一份空清單，不是讀取失敗。</p>
          <p className="note" data-role="teaching">
            匯入現成套件、從 Catalog 複製一份，或在開放時從 Studio 開始創作。
          </p>
        </>
      )}
      {isEmpty && <CreateHub generateExposed={generateExposed} creationExposed={creationExposed} />}

      <SkillsReadStatus
        skills={skills}
        nextPageFailure={nextPageFailure}
        readable={Boolean(data)}
        empty={!hasSkills}
      />
      {message && <p role="status">{message}</p>}
      {remove.error && (
        <ReadFailure error={remove.error} what="刪除小工具">
          <p role="alert">{deletionFailureSentence(remove.error)}</p>
        </ReadFailure>
      )}

      {hasSkills && (
        <ul data-role="evidence" className="search-results skill-grid">
          {rows.map((s) => (
            <SkillCard
              key={s.skill_id}
              skill={s}
              remove={remove}
              onMessage={setMessage}
              focusRef={s === continuationRow ? bindTarget : undefined}
            />
          ))}
        </ul>
      )}

      {hasSkills && !skills.error && (
        <SkillListProgress
          shown={rows.length}
          total={total}
          hasNextPage={skills.hasNextPage}
          isFetchingNextPage={skills.isFetchingNextPage}
          onFetchNextPage={loadMore}
          paused={skills.fetchStatus === "paused"}
          buttonRef={bindTarget}
        />
      )}

      {hasSkills && (
        <CreateHub
          generateExposed={generateExposed}
          creationExposed={creationExposed}
          explain={false}
          compact
        />
      )}

      <section className="workspace-index">
        <h2>這個工作區的其他頁</h2>
        <ul className="chip-row">
          <li>
            <Link tabIndex={0} to="/workspace">
              工作區首頁
            </Link>
          </li>
          <li>
            <Link tabIndex={0} to="/workspace/downloads">
              下載紀錄
            </Link>
          </li>
          <li>
            <Link tabIndex={0} to="/workspace/runs">
              試跑活動
            </Link>
          </li>
          <li>
            <Link tabIndex={0} to="/workspace/account">
              帳號
            </Link>
          </li>
          <li>
            <Link tabIndex={0} to="/policy">
              資料保存政策
            </Link>
          </li>
        </ul>
      </section>
    </section>
  );
}

function SkillsReadStatus({
  skills,
  nextPageFailure,
  readable,
  empty,
}: {
  skills: ReturnType<typeof useOwnSkillPages>;
  nextPageFailure: boolean;
  readable: boolean;
  empty: boolean;
}) {
  const paused = skills.fetchStatus === "paused";
  const busy = skills.fetchStatus !== "idle";
  return (
    <>
      {(skills.isPending || paused || (readable && empty && busy)) && (
        <Loading what="資產庫內容" paused={paused} />
      )}
      <ReadFailure
        error={skills.error}
        what="資產庫內容"
        retry={() => void (nextPageFailure ? skills.fetchNextPage() : skills.refetch())}
        retrying={busy}
        focusTarget="workspace-skills-heading"
      >
        {nextPageFailure && (
          <p role="alert">更多資產庫內容讀取失敗；以下僅保留已載入的紀錄，尚未讀完。請再試一次。</p>
        )}
      </ReadFailure>
      {readable && !skills.error && (
        <ListFreshness
          inFlight={false}
          showWhenIdle
          subject="資產"
          updatedAt={skills.dataUpdatedAt}
          fetching={skills.isFetching && !skills.isFetchingNextPage}
          paused={paused}
          refetch={async () => {
            const result = await skills.refetch();
            if (result.error) document.getElementById("workspace-skills-heading")?.focus();
          }}
        />
      )}
    </>
  );
}

function deletionFailureSentence(error: unknown): string {
  if (isSkillAlreadyGone(error)) return "這個小工具已經不在了；清單已重新讀取。";
  if (isWriteResultUnknown(error))
    return "尚未確認是否已刪除；清單已重新讀取，請先看過再決定要不要重按。";
  return "沒有刪成，可以再按一次。";
}
