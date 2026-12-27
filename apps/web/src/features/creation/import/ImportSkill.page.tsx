import { useRef, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { Findings } from "../../../shared/ui/Findings";
import { LoginRequired, ReadFailure } from "../../../shared/ui/LoginRequired";
import { unauthenticated } from "../../../shared/ui/LoginRequired.model";
import { useMe } from "../../../core/session/me.service";
import {
  ApiError,
  SessionNotReadyError,
  isWriteResultUnknown,
  userFacingReason,
} from "../../../core/api/client";
import {
  isImportResult,
  useImportSkill,
  useSkillImportLimits,
  type ImportSource,
  type SkillImportLimits,
} from "../import.service";
import type { ImportResult, ImportedSkill, RefusedSkill } from "../../../core/api/types";
import { importRefusal, importSourceLabel, mb, sameImportSource } from "../import.model";
import { useContinuationFocus } from "../../../shared/ui/useContinuationFocus";
import { useFieldFeedback } from "../../../shared/ui/useFieldFeedback";
import "./ImportSkill.page.css";

export function ImportSkill() {
  const me = useMe();
  const [source, setSource] = useState<"url" | "upload">("url");
  const [url, setURL] = useState("");
  const [file, setFile] = useState<File>();
  const [previousImport, setPreviousImport] = useState<{
    result?: ImportResult;
    error?: unknown;
    source: ImportSource;
  }>();
  const mutation = useImportSkill();
  const limits = useSkillImportLimits();
  const rules = limits.isSuccess && limits.fetchStatus === "idle" ? limits.data : undefined;
  const identityConfirmed = me.isSuccess && me.fetchStatus === "idle";
  const blockedError = mutation.error instanceof SessionNotReadyError ? mutation.error : undefined;
  const {
    result,
    error: failure,
    source: submitted,
  } = (blockedError ? previousImport : undefined) ?? {
    result: mutation.data,
    error: mutation.error,
    source: mutation.variables,
  };
  const currentSource = sameImportSource(submitted, source === "url" ? { url } : { file });
  const resultTarget = useRef<HTMLElement>(null);
  useContinuationFocus(
    blockedError ? undefined : String(mutation.submittedAt),
    !mutation.isPending && currentSource && Boolean(result || failure),
    resultTarget,
  );
  const bindResultTarget = (element: HTMLElement | null) => {
    resultTarget.current = element;
  };
  const refusal = rules ? importRefusal(source, url, file, rules) : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!rules || refusal || !identityConfirmed || mutation.isPending) return;
    mutation.mutate(source === "url" ? { url: url.trim() } : { file }, {
      onError: (error, source) => {
        if (error instanceof SessionNotReadyError) return;
        setPreviousImport({ error, source });
      },
      onSuccess: (result, source) => setPreviousImport({ result, source }),
    });
  };

  return (
    <section className="import-page">
      <header className="import-header">
        <p className="page-eyebrow">Package intake</p>
        <h1>匯入小工具</h1>
        <p>從允許的來源收進套件，先看懂平台會檢查什麼，再選擇取得方式。</p>
      </header>

      <div className="import-workspace">
        <ImportRules limits={limits} rules={rules} />
        <section className="import-source" aria-labelledby="import-source-title">
          <p className="page-eyebrow">Source</p>
          <h2 id="import-source-title">選擇套件來源</h2>
          {unauthenticated(me.error) ? (
            <LoginRequired what="匯入小工具" />
          ) : (
            <ImportSourceForm
              source={source}
              onSourceChange={setSource}
              url={url}
              onURLChange={setURL}
              onFileChange={setFile}
              mutation={mutation}
              rulesReady={Boolean(rules)}
              refusal={refusal}
              identityConfirmed={identityConfirmed}
              onSubmit={submit}
            />
          )}
        </section>
      </div>

      {mutation.isPending && (
        <ImportSubmission source={mutation.variables} current={currentSource} />
      )}

      <ImportFailure
        error={failure}
        blockedError={previousImport ? blockedError : undefined}
        source={submitted}
        current={currentSource}
        onResultTarget={bindResultTarget}
      />

      {result && (
        <ImportOutcome
          result={result}
          source={submitted}
          current={currentSource}
          onResultTarget={bindResultTarget}
        />
      )}
    </section>
  );
}

function ImportFailure({
  error,
  blockedError,
  source,
  current,
  onResultTarget,
}: {
  error: unknown;
  blockedError?: SessionNotReadyError;
  source: ImportSource | undefined;
  current: boolean;
  onResultTarget: (element: HTMLElement | null) => void;
}) {
  const rejected =
    error instanceof ApiError &&
    error.status === 422 &&
    isImportResult(error.body) &&
    error.body.skills.length === 0
      ? error.body
      : undefined;
  return (
    <>
      <ReadFailure error={error} what="匯入小工具">
        <section className="import-failure">
          <div ref={onResultTarget} role="alert" tabIndex={-1} aria-label="匯入結果">
            {isWriteResultUnknown(error) ? (
              <>
                <h2>匯入結果尚未確認</h2>
                <p>無法確認是否已建立小工具或新版本。請先核對資產庫，再決定是否重新送出。</p>
                <p>
                  <Link to="/library" tabIndex={0} target="_blank" rel="noopener noreferrer">
                    另開資產庫核對
                  </Link>
                </p>
                <p className="note">重新送出會再次取得目前選擇的來源。</p>
              </>
            ) : rejected ? (
              <>
                <h2>匯入失敗：這個來源沒有一個小工具進得來</h2>
                <p>
                  這個工作區沒有新增任何小工具，也沒有建立新版本。下面每一則阻擋錯誤都要在來源裡修掉，再重新匯入一次；警告與資訊不擋匯入，一併列在後面。
                </p>
              </>
            ) : (
              <p>
                {userFacingReason(error) ??
                  (error instanceof ApiError && error.status === 400
                    ? "這個檔案不是可用的 zip 套件，或網址抓不到內容。"
                    : error instanceof ApiError && error.status === 413
                      ? "檔案超過上限。"
                      : error instanceof ApiError && error.status === 422
                        ? "這次匯入未被接受，但無法讀取完整檢查細節。請檢查來源後再送出。"
                        : "匯入失敗，請確認來源與目前權限後再送出。")}
              </p>
            )}
            <ImportSubmission source={source} current={current} />
          </div>
          {rejected && <RefusedList refused={rejected.refused} />}
        </section>
      </ReadFailure>
      <ReadFailure error={blockedError} what="匯入小工具" />
    </>
  );
}

function ImportSourceForm({
  source,
  onSourceChange,
  url,
  onURLChange,
  onFileChange,
  mutation,
  rulesReady,
  refusal,
  identityConfirmed,
  onSubmit,
}: {
  source: "url" | "upload";
  onSourceChange: (source: "url" | "upload") => void;
  url: string;
  onURLChange: (url: string) => void;
  onFileChange: (file: File | undefined) => void;
  mutation: ReturnType<typeof useImportSkill>;
  rulesReady: boolean;
  refusal: string | null;
  identityConfirmed: boolean;
  onSubmit: (event: FormEvent) => void;
}) {
  return (
    <form onSubmit={onSubmit}>
      <fieldset>
        <legend>來源</legend>
        <label>
          <input
            type="radio"
            name="skill-import-source"
            checked={source === "url"}
            onChange={() => onSourceChange("url")}
          />
          GitHub 或允許的 URL
        </label>{" "}
        <label>
          <input
            type="radio"
            name="skill-import-source"
            checked={source === "upload"}
            onChange={() => onSourceChange("upload")}
          />
          上傳 zip
        </label>
      </fieldset>
      {!identityConfirmed && (
        <p id="import-session-unavailable" role="status" className="note">
          登入狀態尚未確認；請先在頁首確認，再送出匯入。
        </p>
      )}
      {!rulesReady && (
        <p id="import-rules-unavailable" className="note">
          匯入限制尚未確認，請先讀取成功後再送出。
        </p>
      )}
      <ImportSourceFields
        source={source}
        url={url}
        onURLChange={onURLChange}
        onFileChange={onFileChange}
        refusal={refusal}
      />
      <button
        type="submit"
        className="action"
        disabled={!rulesReady || Boolean(refusal) || !identityConfirmed || mutation.isPending}
        aria-describedby={
          !identityConfirmed
            ? "import-session-unavailable"
            : !rulesReady
              ? "import-rules-unavailable"
              : refusal
                ? "import-refusal"
                : undefined
        }
      >
        {mutation.isPending ? "匯入中…" : "開始匯入"}
      </button>
      {mutation.isPending && (
        <p role="status" className="note">
          正在取得套件並進行靜態檢查，請保留這個分頁等待結果。
          若關閉分頁或連線中斷，請先到資產庫核對是否已有新版本，再決定是否重新匯入。
        </p>
      )}
    </form>
  );
}

function ImportSourceFields({
  source,
  url,
  onURLChange,
  onFileChange,
  refusal,
}: {
  source: "url" | "upload";
  url: string;
  onURLChange: (url: string) => void;
  onFileChange: (file: File | undefined) => void;
  refusal: string | null;
}) {
  const field = useFieldFeedback<HTMLParagraphElement>(refusal);
  const refusalMessage = refusal && (
    <span id="import-refusal" role="status" className="note import-refusal">
      {refusal}
    </span>
  );
  return (
    <>
      {source === "url" && (
        <p className="field" key="url" ref={field}>
          <label htmlFor="skill-import-url">URL</label>
          {refusalMessage}
          <input
            id="skill-import-url"
            type="url"
            required
            value={url}
            aria-invalid={refusal ? true : undefined}
            aria-describedby={refusal ? "import-refusal" : undefined}
            onChange={(event) => onURLChange(event.target.value)}
          />
        </p>
      )}
      <p
        className="field"
        hidden={source !== "upload"}
        ref={source === "upload" ? field : undefined}
      >
        <label htmlFor="skill-import-file">小工具 zip</label>
        {source === "upload" && refusalMessage}
        <input
          id="skill-import-file"
          type="file"
          required
          disabled={source !== "upload"}
          accept=".zip,application/zip"
          aria-invalid={source === "upload" && refusal ? true : undefined}
          aria-describedby={source === "upload" && refusal ? "import-refusal" : undefined}
          onChange={(event) => onFileChange(event.target.files?.[0])}
        />
      </p>
    </>
  );
}

function ImportRules({
  limits,
  rules,
}: {
  limits: ReturnType<typeof useSkillImportLimits>;
  rules: SkillImportLimits | undefined;
}) {
  return (
    <section className="import-rules" aria-labelledby="import-rules-title">
      <p className="page-eyebrow">Static inspection</p>
      <h2 id="import-rules-title" tabIndex={-1}>
        匯入前檢查
      </h2>
      <p>套件只會做靜態檢查；匯入期間不執行其中的 Script。</p>
      {limits.fetchStatus !== "idle" && (
        <p role="status">
          {limits.fetchStatus === "paused" ? "等待連線以讀取匯入限制…" : "正在讀取匯入限制…"}
        </p>
      )}
      <ReadFailure
        error={limits.error}
        what="匯入限制"
        retry={() => void limits.refetch()}
        retrying={limits.fetchStatus !== "idle"}
        focusTarget="import-rules-title"
      >
        <p role="alert">無法讀取匯入限制。請重新讀取後再送出。</p>
      </ReadFailure>
      <ul className="note">
        {rules && (
          <li>
            {rules.allowed_hosts.length === 0
              ? "這個部署不接受網址匯入，請改用上傳 zip。"
              : `來源限 ${rules.allowed_hosts.join("、")}，其他網域一律拒絕。`}
          </li>
        )}
        <li>網址必須是 https，而且不得帶帳號密碼、查詢字串或錨點。</li>
        {rules && (
          <>
            <li>
              zip 最大 {mb(rules.max_zip_bytes)}，解壓後總量最大 {mb(rules.max_unpacked_bytes)}
              ；最多 {rules.max_files} 個檔案、 單一檔案最大 {mb(rules.max_file_bytes)}、路徑最深{" "}
              {rules.max_path_depth} 層。
            </li>
            <li>
              一次匯入最多建立 {rules.max_skills_per_import} 個
              Skill（被拒的不算），超過就整批不匯入。
            </li>
          </>
        )}
        <li>
          zip 的最上層（或單一頂層資料夾）可以是一個 Skill（有 <code>SKILL.md</code>）、一個 Agent
          Plugin（有 <code>plugin.json</code>，Skill 放在 <code>skills/</code> 底下），或一棵含多個
          Skill 資料夾的目錄。
        </li>
        <li>
          每個 <code>SKILL.md</code> 的 frontmatter 都要有 <code>name</code> 與{" "}
          <code>description</code>。名稱、描述與 License 由套件讀取，不必在這一頁手打。
        </li>
      </ul>
    </section>
  );
}

function ImportSubmission({
  source,
  current,
}: {
  source: ImportSource | undefined;
  current: boolean;
}) {
  if (!source) return null;
  return (
    <p className="note">
      這次提交的來源：<code>{importSourceLabel(source)}</code>。
      {!current && <span>目前選擇的來源已有變更，尚未送出目前的來源。</span>}
    </p>
  );
}

function ImportOutcome({
  result,
  source,
  current,
  onResultTarget,
}: {
  result: ImportResult;
  source: ImportSource | undefined;
  current: boolean;
  onResultTarget: (element: HTMLElement | null) => void;
}) {
  return (
    <>
      <div ref={onResultTarget} tabIndex={-1} role="status" className="notice notice-success">
        <p>
          匯入完成，這個來源帶進 {result.skills.length} 個小工具。
          {result.plugin && (
            <>
              {" "}
              它是一個 Agent Plugin（<code>{result.plugin.name}</code>
              {result.plugin.version ? ` ${result.plugin.version}` : ""}）。
            </>
          )}
        </p>
        <ImportSubmission source={source} current={current} />
        {result.plugin && (
          <p className="note">
            整個 Plugin 以原樣存成一份套件，Plugin 裡的每個小工具都指向它，但
            <strong>試跑時只安裝該小工具自己的目錄</strong>
            ，下載得到的也只有那一個小工具的可攜套件。 平台不把整套還給你——要整套，回到原本的 Plugin
            來源。
          </p>
        )}
      </div>

      <section>
        <h2>進來的小工具（{result.skills.length}）</h2>
        <ul>
          {result.skills.map((skill) => (
            <li key={skill.version_id}>
              <SkillOutcome skill={skill} />
            </li>
          ))}
        </ul>
      </section>

      {result.refused.length > 0 && (
        <section role="alert">
          <h2>沒進來的小工具（{result.refused.length}）</h2>
          <p>
            這幾個資料夾沒有建立
            小工具，其餘的照樣進來了。每一則阻擋錯誤都要在來源裡修掉，再重新匯入一次。
          </p>
          <RefusedList refused={result.refused} />
        </section>
      )}

      {result.excluded_components.length > 0 && (
        <section>
          <h2>沒有匯入的部分（{result.excluded_components.length}）</h2>
          <p>這些是 Plugin 裡不是 Agent 小工具的部分。平台只把它們列出來，不匯入也不執行。</p>
          <Findings findings={{ errors: [], warnings: [], infos: result.excluded_components }} />
        </section>
      )}
    </>
  );
}

function SkillOutcome({ skill }: { skill: ImportedSkill }) {
  return (
    <>
      <h3>{skill.path ? <code>{skill.path}</code> : "套件根目錄"}</h3>
      <p>
        {skill.duplicate ? "相同內容已存在，沿用既有版本。" : "新版本已建立。"}版本 #
        {skill.version_number}{" "}
        <Link
          to="/skills/$skillId/versions/$versionId"
          params={{ skillId: skill.skill_id, versionId: skill.version_id }}
          tabIndex={0}
        >
          開啟 v{skill.version_number} 並繼續驗證
        </Link>
      </p>
      <p className="risk-counts">
        靜態檢查：阻擋錯誤 {skill.findings.errors.length}／警告 {skill.findings.warnings.length}
        ／資訊 {skill.findings.infos.length}
      </p>
      <details>
        <summary>靜態檢查結果</summary>
        <Findings findings={skill.findings} level={4} />
      </details>
    </>
  );
}

function RefusedList({ refused }: { refused: RefusedSkill[] }) {
  return (
    <ul>
      {refused.map((one, index) => (
        <li key={`${one.path}-${index}`}>
          <h3>{one.path ? <code>{one.path}</code> : "套件根目錄"}</h3>
          <Findings findings={one.findings} level={4} />
        </li>
      ))}
    </ul>
  );
}
