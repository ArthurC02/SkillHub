# 互動創作與單次生成的對照量測

同一組任務，一次跑互動創作（文字、流程圖、參考各 5 場），一次跑單次生成。**會花錢**：`apps/llm` 對真實閘道由負責人啟動，代理不跑。凍結測試集的用法在 [frozen/](frozen/README.md)。

- Harness：[`creation_measure_batch_test.go`](../../../apps/platform/internal/entrypoint/api/apiserver/creation_measure_batch_test.go) 的 `TestCreationMeasureFifteenSessionsAgainstSingleShot`。
- 語料：`corpus.json`；流程圖由 `draw.ps1` 畫出來。
- 自動記錄：格式是否通過、輪數、模型與工具呼叫次數、成本、每次呼叫的秒數、最終狀態。帶 Run 階段時另記 `met`（評估的 `overall`）與 `revised_after_run`；評估沒到終態時 `met` 是 `null`，原因在 `met_note`。
- 量不到：真人願不願意採用。

## 跑法

三個路徑都用絕對路徑，因為 `go -C` 會從套件目錄解析相對路徑。

```text
pwsh tools/eval-regression/creation-measure/draw.ps1 -Corpus tools/eval-regression/creation-measure/corpus.json -OutDir <scratch>/diagrams
task dev:llm
node tools/cleanmode/with-service-key.mjs -- env \
  CREATION_MEASURE_CORPUS=<repo>/tools/eval-regression/creation-measure/corpus.json \
  CREATION_MEASURE_DIAGRAMS=<scratch>/diagrams \
  CREATION_MEASURE_OUT=<scratch>/out \
  SKILLHUB_E2E_LLM_URL=http://127.0.0.1:8000 \
  SKILLHUB_TEST_DATABASE_URL=<測試庫> \
  SKILLHUB_REQUIRE_DB=1 \
  go -C apps/platform test ./internal/entrypoint/api/apiserver -run TestCreationMeasureFifteenSessionsAgainstSingleShot -timeout 90m -v
```

缺任何一個必要變數，測試就 SKIP。第二把金鑰要帶不同的 `SKILLHUB_SERVICE_KEY_ALIAS`；預算用 `SKILLHUB_SERVICE_KEY_BUDGET_USD`（0～20）。只跑其中一組時設 `CREATION_MEASURE_ONLY`（`text`、`diagram` 或 `reference`）。結果留在 `CREATION_MEASURE_OUT`，不進 repo。

### 含 Run 階段

再設 `SKILLHUB_E2E_SANDBOX_URL`、`SKILLHUB_E2E_SANDBOX_TOKEN`、`OBJSTORE_ENDPOINT`、`OBJSTORE_ACCESS_KEY`、`OBJSTORE_SECRET_KEY`、`SKILLHUB_E2E_PUBLIC_HOST`、`SKILLHUB_MODEL_GATEWAY_URL`、`SKILLHUB_MODEL_GATEWAY_KEY`。三個程序的起法見 [automation.md〈三個程序〉](../../../docs/development/automation.md#三個程序)。

1. 本機 sandboxd 是 runc，要設 `DEV_LOGIN=1`，否則每一場都是 422。
2. `with-service-key.mjs` 會拿掉子程序的 `SKILLHUB_MODEL_GATEWAY_KEY`；Run 階段要用它簽 Virtual Key，所以要另外明寫傳入。
3. `apps/llm` 要 `--host 0.0.0.0`，容器內以 `http://host.docker.internal:8000` 呼叫。

門檻在 `results.json` 的 `thresholds`，由 [`05` R-45](../../../docs/plans/05-pending-rulings.md) 定值。

## 改檢索規則或增強提示時要重跑的投毒量測

改 `enrich-skill` 的提示版本，或改檢索規則（截斷值、詞彙腿、排序）時，用 [`search-f1/search_f1_score.py`](search-f1/search_f1_score.py) 把 F1 與投毒一起量：

- `--poison`：最壞情形，插入 3 份用 golden 任務句拼成的合成文件。
- `--poison-dir <目錄>`：公平情形，投毒文件先經正常增強（[`injection/enrich_poison.py`](injection/enrich_poison.py) 產生 `injection/poison-enriched/`）。

**紅線**：`top3_hit`（投毒文件擠進 golden 題 Top-3 的題數）為 0。**目前未達**：最壞 32／60、公平 37／60。這正是目錄必須由人策展的證據（[意圖搜尋](../../../docs/adr/README.md#意圖搜尋)）；放寬准入之前必須先過這條線。標籤格式詞數與任務例句的語意離散度都試過，分不開投毒與合法內容。

## 注入攻擊集

`injection/corpus-injection.json` 由 Go 測試直接重放，那是紅線。[`injection/creation_injection_eval.py`](injection/creation_injection_eval.py) 量的是模型層，只作觀測：每次改提示版本至少取樣 3 次並記錄全距，單次數字不能宣稱通道關閉或退步。
