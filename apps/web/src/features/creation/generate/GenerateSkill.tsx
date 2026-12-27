import { useRef, useState, type ChangeEvent } from "react";
import { Link } from "@tanstack/react-router";
import { ApiError, isWriteResultUnknown } from "../../../core/api/client";
import { ReadFailure } from "../../../shared/ui/LoginRequired";
import { unauthenticated } from "../../../shared/ui/LoginRequired.model";
import { useContinuationFocus } from "../../../shared/ui/useContinuationFocus";
import { useGenerateAllowance, useGenerateFailures, useGenerateSkill } from "../generate.service";
import { Timestamp } from "../../../shared/ui/Timestamp";
import {
  GENERATE_DIAGRAM_LIMIT,
  GENERATE_MAX_REFERENCES,
  generateDiagramProblem,
  generateFailureMessage,
  readGenerateDiagram,
} from "../generate.model";
import { isCategorizedFindings } from "../../../core/api/findings";
import type { GenerateDiagram } from "../../../core/api/types";
import { GenerateHistory } from "./components/GenerateHistory";
import { GenerateInFlight } from "./components/GenerateInFlight";
import { GenerateFailed } from "./components/GenerateFailed";
import { GenerateSucceeded } from "./components/GenerateSucceeded";
import { GenerateLoginRequired } from "./components/GenerateLoginRequired";
import { ReferencePicker } from "../components/ReferencePicker";

const GENERATE_MAX_TASK_RUNES = 4000; // one-number: generateMaxTaskRunes

const GENERATE_MAX_OUTPUT_TOKENS = 16000; // one-number: generateMaxOutputTokens

const GENERATE_MAX_ATTEMPTS = 2; // one-number: generateMaxAttempts

const GENERATE_COST_LOW_USD = 0.003;

const GENERATE_COST_TYPICAL_USD = 0.006;

const GENERATE_COST_HIGH_USD = 0.03;

function useGenerateDiagram() {
  const [diagram, setDiagram] = useState<GenerateDiagram>();
  const [diagramName, setDiagramName] = useState("");
  const [diagramError, setDiagramError] = useState("");
  const [reading, setReading] = useState(false);
  const diagramFileRef = useRef<HTMLInputElement>(null);

  function handleDiagramChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setDiagramError("");
    setDiagram(undefined);
    setDiagramName("");
    if (!file) return;
    const problem = generateDiagramProblem(file);
    if (problem) {
      setDiagramError(problem);
      event.target.value = "";
      return;
    }
    setReading(true);
    readGenerateDiagram(file).then(
      (read) => {
        setDiagram({
          media_type: read.media_type as GenerateDiagram["media_type"],
          data: read.data,
        });
        setDiagramName(file.name);
        setReading(false);
      },
      () => {
        setDiagramError("讀取圖片失敗，請重新選擇。");
        setReading(false);
        if (diagramFileRef.current) diagramFileRef.current.value = "";
      },
    );
  }

  function removeDiagram() {
    setDiagram(undefined);
    setDiagramName("");
    setDiagramError("");
    if (diagramFileRef.current) diagramFileRef.current.value = "";
    diagramFileRef.current?.focus();
  }

  return {
    diagram,
    diagramName,
    diagramError,
    reading,
    diagramFileRef,
    handleDiagramChange,
    removeDiagram,
  };
}

export function GenerateSkill({ initialTask = "" }: { initialTask?: string }) {
  const [task, setTask] = useState(initialTask);
  const {
    diagram,
    diagramName,
    diagramError,
    reading,
    diagramFileRef,
    handleDiagramChange,
    removeDiagram,
  } = useGenerateDiagram();
  const [references, setReferences] = useState<{ id: string; name: string }[]>([]);
  const mutation = useGenerateSkill();
  const allowance = useGenerateAllowance();
  const history = useGenerateFailures();
  const readAuthError = unauthenticated(mutation.error)
    ? undefined
    : [allowance.error, history.error].find(unauthenticated);

  function toggleReference(id: string, name: string) {
    setReferences((prev) => {
      if (prev.some((r) => r.id === id)) return prev.filter((r) => r.id !== id);
      if (prev.length >= GENERATE_MAX_REFERENCES) return prev;
      return [...prev, { id, name }];
    });
  }

  const nothingToSend = task.trim() === "" && !diagram;
  const retryProblem = reading
    ? "正在讀取流程圖，請等待讀取完成。"
    : diagramError || (nothingToSend ? "任務描述與流程圖至少要有一個。" : undefined);

  const submit = () => {
    if (mutation.isPending || retryProblem) return;
    mutation.mutate({
      task_description: task.trim() ? task : undefined,
      diagram,
      reference_skill_ids: references.length ? references.map((r) => r.id) : undefined,
    });
  };

  return (
    <section>
      <h2>讓平台依你的描述做一個</h2>
      <p className="note">
        平台會依你寫的任務描述產生一個小工具套件，放進你自己的工作區。 它
        <strong>不會進入公開目錄，也不會出現在搜尋結果裡</strong>——包括你自己搜尋的時候。
      </p>

      <GenerateTaskField task={task} onChange={setTask} disabled={mutation.isPending} />

      <details>
        <summary>附一張流程圖，或指定要參考的小工具（都是選填）</summary>

        <div className="field">
          <label htmlFor="generate-diagram-file">流程圖或架構圖（選填）</label>
          <input
            id="generate-diagram-file"
            ref={diagramFileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-describedby={`generate-diagram-note${reading ? " generate-diagram-reading" : ""}${diagramError ? " generate-diagram-error" : ""}`}
            aria-invalid={diagramError ? true : undefined}
            disabled={mutation.isPending || reading}
            onChange={handleDiagramChange}
          />
        </div>
        <p className="note" id="generate-diagram-note">
          PNG、JPEG 或 WebP，最多 {GENERATE_DIAGRAM_LIMIT}。
          圖片會傳給模型參考，平台不會保留圖片本身，只留下一串無法還原成圖片的指紋。
        </p>
        {reading && (
          <p role="status" id="generate-diagram-reading">
            正在讀取流程圖…
          </p>
        )}
        {diagramError && (
          <p role="alert" id="generate-diagram-error">
            {diagramError}
          </p>
        )}
        {(diagram || diagramError) && (
          <p>
            {diagram ? `已選擇 ${diagramName}` : "尚未選擇可用的流程圖。"}{" "}
            <button type="button" onClick={removeDiagram} disabled={mutation.isPending}>
              移除流程圖
            </button>
          </p>
        )}

        <ReferencePicker
          references={references}
          onToggle={toggleReference}
          disabled={mutation.isPending}
        />
      </details>

      <GenerateLoginRequired error={readAuthError} what="生成資訊" />
      <GenerateCostEstimate allowance={allowance} />

      {retryProblem && (
        <p className="note" id="generate-why-disabled">
          還不能送出：{retryProblem}
        </p>
      )}
      <button
        type="button"
        onClick={submit}
        aria-describedby={retryProblem ? "generate-why-disabled" : undefined}
        disabled={mutation.isPending || Boolean(retryProblem)}
      >
        {mutation.isPending ? "生成中…" : "生成一個小工具"}
      </button>

      <GenerateOutcome mutation={mutation} onRetry={submit} retryProblem={retryProblem} />

      <GenerateHistory history={history} />
    </section>
  );
}

function GenerateTaskField({
  task,
  onChange,
  disabled,
}: {
  task: string;
  onChange: (task: string) => void;
  disabled: boolean;
}) {
  const taskRunes = [...task].length;
  return (
    <div className="field">
      <label htmlFor="generate-task">任務描述</label>
      <textarea
        id="generate-task"
        rows={4}
        value={task}
        onChange={(event) => onChange(event.target.value)}
        placeholder="要完成什麼、輸入是什麼、預期產出是什麼。"
        aria-describedby="generate-task-count"
        disabled={disabled}
      />
      <p className="note field-count" id="generate-task-count">
        {taskRunes.toLocaleString("zh-TW")} / {GENERATE_MAX_TASK_RUNES.toLocaleString("zh-TW")} 字
        {taskRunes > GENERATE_MAX_TASK_RUNES && "——超過了，送出會被伺服器擋下"}
      </p>
    </div>
  );
}

function GenerateOutcome({
  mutation,
  onRetry,
  retryProblem,
}: {
  mutation: ReturnType<typeof useGenerateSkill>;
  onRetry: () => void;
  retryProblem?: string;
}) {
  const rejected =
    mutation.error instanceof ApiError &&
    mutation.error.status === 422 &&
    isCategorizedFindings(mutation.error.body)
      ? mutation.error.body
      : undefined;
  const resultTarget = useRef<HTMLDivElement>(null);
  useContinuationFocus(
    String(mutation.submittedAt),
    !mutation.isPending && Boolean(mutation.error || mutation.data),
    resultTarget,
  );
  const failure =
    mutation.error instanceof ApiError
      ? generateFailureMessage(mutation.error.status, mutation.error.message)
      : generateFailureMessage(undefined, "");

  return (
    <>
      {mutation.isPending && <GenerateInFlight />}
      {!mutation.isPending && (mutation.error || mutation.data) && (
        <div ref={resultTarget} tabIndex={-1} aria-label="生成結果">
          {unauthenticated(mutation.error) ? (
            <GenerateLoginRequired error={mutation.error} what="這次生成" />
          ) : mutation.error && !rejected ? (
            <ReadFailure error={mutation.error} what="生成小工具">
              {isWriteResultUnknown(mutation.error) ? (
                <section role="alert">
                  <h3>生成結果尚未確認</h3>
                  <p>無法確認是否已建立小工具或新版本。請先核對資產庫，再決定是否重新送出。</p>
                  <p>
                    <Link to="/library" tabIndex={0} target="_blank" rel="noopener noreferrer">
                      另開資產庫核對
                    </Link>
                  </p>
                </section>
              ) : (
                <p role="alert">{failure}</p>
              )}
            </ReadFailure>
          ) : null}
          {rejected && (
            <GenerateFailed rejected={rejected} onRetry={onRetry} retryProblem={retryProblem} />
          )}
          {mutation.data && <GenerateSucceeded result={mutation.data} />}
        </div>
      )}
    </>
  );
}

function GenerateAllowanceFacts({
  allowance,
}: {
  allowance: ReturnType<typeof useGenerateAllowance>;
}) {
  if (unauthenticated(allowance.error)) return null;
  const data = allowance.isSuccess && allowance.fetchStatus === "idle" ? allowance.data : undefined;
  const notApplied = allowance.error instanceof ApiError && allowance.error.status === 404;
  return (
    <>
      <dt>免費生成額度</dt>
      <dd id="generate-allowance" tabIndex={-1}>
        {data ? (
          <>
            今天還能生成 {data.remaining_today} 次（每天 {data.limits.daily} 次）；這{" "}
            {data.limits.window_days} 天內還有 {data.remaining_window} 次（共 {data.limits.window}{" "}
            次），
            <Timestamp at={data.window_resets_at} /> 起恢復。
          </>
        ) : notApplied && allowance.fetchStatus === "idle" ? (
          "此部署不適用免費生成額度。"
        ) : (
          <>
            {!allowance.error && allowance.fetchStatus !== "idle" && (
              <p role="status">
                {allowance.fetchStatus === "paused"
                  ? "等待連線以讀取生成額度…"
                  : "正在讀取生成額度…"}
              </p>
            )}
            <ReadFailure
              error={allowance.error}
              what="生成額度"
              retry={() => void allowance.refetch()}
              retrying={allowance.fetchStatus === "fetching"}
              paused={allowance.fetchStatus === "paused"}
              focusTarget="generate-allowance"
            />
          </>
        )}
      </dd>
    </>
  );
}

function GenerateCostEstimate({
  allowance,
}: {
  allowance: ReturnType<typeof useGenerateAllowance>;
}) {
  return (
    <>
      <dl>
        <GenerateAllowanceFacts allowance={allowance} />
        <dt>預估成本</dt>
        <dd>
          約 US${GENERATE_COST_LOW_USD.toFixed(3)}–${GENERATE_COST_HIGH_USD.toFixed(2)}
          ，多數落在 US${GENERATE_COST_TYPICAL_USD.toFixed(3)} 上下——估計值，非報價。
        </dd>
      </dl>
      <details>
        <summary>這一次的上限，以及成本這個數字的來歷</summary>
        <dl>
          <dt>這一次最多會用到</dt>
          <dd>
            模型推理加輸出合計 {GENERATE_MAX_OUTPUT_TOKENS.toLocaleString("zh-TW")} token、最多嘗試{" "}
            {GENERATE_MAX_ATTEMPTS} 次。
          </dd>
        </dl>
        <p className="note">
          上限那三個數字是伺服器實際擋你的上限，不是估計；超過第一個會被拒絕，超過第二個會直接停下、不重試。
        </p>
        <p className="note">
          成本來源：2026-08-25 對真實閘道生成 10 次的實付分布（最小 US$0.0038、中位 US$0.0062、最大
          US$0.0110，mini 級模型，皆為單次嘗試）。上緣按最多 {GENERATE_MAX_ATTEMPTS}{" "}
          次嘗試放寬並上取整，因為 10 次不是一個界。
          <strong>平台沒有為單次生成設定費用上限</strong>，所以這是估計不是保證。
          帶流程圖與帶參考各實測一次（US$0.0039、US$0.0040，2026-09-05），
          都落在區間內，但一次不是分布。
        </p>
      </details>
    </>
  );
}
