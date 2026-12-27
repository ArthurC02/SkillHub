# Skill Hub — Coding Agent 導覽

Agent Skill 平台：Catalog、輕鬆創建、私人訂製與公開散布。架構與每條規則的理由在 [ADR 索引](docs/adr/README.md)，實作狀態在 [`01` §10](docs/plans/01-goals-and-plan.md)。

## 先建立心智模型（首次閱讀）

**旅程**：探索 → Fork 到 Workspace → 選 Version／Test Case → Run → Trace／Evaluation → 新版本改善或打包帶走。

**概念**：Skill 是資產，Version 是不可變內容；Test Case 定任務與驗收，Run 跑快照，Trace 記證據，Evaluation 判成果。**執行完成≠任務符合，目標≠曝光。**

**系統分工**：Web → Go API／Worker → Python LLM／Sandbox。Go 擁有核心資料、授權與 Run 狀態；Worker 是唯一佇列消費者；能力提供者不碰核心資料庫，模型呼叫走 LiteLLM。

**初讀**：本檔 → [`01`](docs/plans/01-goals-and-plan.md) §3／§6／§10（願景、旅程、邊界）→ [`04`](docs/plans/04-backlog-and-handoffs.md)（缺口）→ [`02`](docs/plans/02-specifications-and-acceptance-criteria.md) §2（名詞）。分清目標、現況、未驗證部分即可停。

**施工前**讀 [ADR 起步組](docs/adr/README.md#起步閱讀組)、[開發自動化](docs/development/automation.md)與 root → 目標各層 `AGENTS.md`。其餘依[總導覽](docs/README.md)深入；歷史證據不當現況。

## 狀態與曝光邊界

- 狀態只看 [`01` §10](docs/plans/01-goals-and-plan.md) 與 [`04`](docs/plans/04-backlog-and-handoffs.md)，不複寫日期／數字。**程式面收斂≠完成**：M4 部署期驗收（真實節點的沙箱測項）與 M5 完整驗收仍待收齊。
- **本專案永遠不凍結**：不得以凍結、閘門、日期或「沒有放行」延後修改程式或新增能力；品質靠測試、CI 與突變證明。舊「凍結例外」「第 N 次放行」只是歷史。
- 沒有工作項依賴受訪者、受測者或法務；生成入口是預設關閉的部署開關，見 `01` §10.2。

## 目錄地圖

| 目錄 | 內容 |
| --- | --- |
| `apps/` | `web`（React）、`platform`（Go 控制平面）、`llm`（Python 能力）、`sandbox`（執行環境） |
| `contracts/` | 跨程序／跨語言介面的唯一來源（OpenAPI-first，程式是下游） |
| `packages/` | 供其他程式 import 的 library；generated 子目錄禁止手改 |
| `db/` | Migration、query、sqlc 設定與 `query-owners.yaml` |
| `infra/`、`tools/` | 部署映像；開發／CI／維運（repo 級檢查在 `tools/devctl`） |
| `docs/plans/` | `01` 目標與里程碑、`02` 規格允收（需求 ID）、`03` 工作清單、`04` 殘項與移交、`05` 待裁定；`mvp/mX/` 是里程碑當時的紀錄 |
| `docs/adr/` | 架構決策，一個主題一份、永遠是現行版本 |
| `docs/design/` | 前端兩把尺：[system.md](docs/design/system.md) 管一頁之內、[information-architecture.md](docs/design/information-architecture.md) 管頁與頁之間；兩份都有機器測試直接解析 |
| `docs/development/` | 開發手冊；[runbooks](docs/runbooks/README.md) 管維運 |

## 實作鐵律（違反任何一條 = 架構回歸）

1. 不受信任的 Skill、Script、資料不得在 Web/API 程序內執行；匯入與掃描階段不得執行套件內 Script。
2. 執行平面不得直接存取核心資料庫；只透過任務契約、短效物件授權與事件互動。
3. 所有使用者資料查詢預設要求 Workspace Scope；不信任 UI 傳入的 `workspace_id`。
4. Skill Version、Test Case 快照、歷史 Run 不可變；採用改善建議＝建立新版本，不原地覆寫。
5. Run 狀態的唯一事實來源是 Go 擁有的 Postgres 狀態機；Python 側的程序內狀態只是暫存草稿，不得回寫成狀態。
6. Python 是能力提供者：收結構化請求、回結構化結果；政策、授權、狀態轉移、重試決策全在 Go。
7. 佇列消費者只有 Go Worker；Python 不消費佇列，由 Go 以內部 HTTP 呼叫（含逾時與取消傳遞）。
8. 所有模型呼叫走 LiteLLM 閘道，不得直連供應商；供應商金鑰只存在閘道。
9. 領域狀態變更與對外事件同交易（Transactional Outbox）；Consumer 必須冪等；`destroy`／清理可安全重複。
10. 平台 `run_id` 是永久識別；Provider 臨時 ID 不得當主鍵或永久 URL。
11. Secrets 不得出現在套件、Log、Trace 明文或分析事件；顯示前完成遮罩。
12. 跨語言介面先寫 OpenAPI schema 再實作；CI 以 codegen 檢查 drift。
13. `apps/web` 只對 `apps/platform` 的 API 說話；`apps/platform` 是唯一的控制平面。

## 慣例

- 文件用繁體中文（Run、Workspace、Provider 等術語不硬翻）；程式碼、識別字、commit message 用英文。
- **註解預設不寫**：意圖用命名，不清楚就抽函式、型別或常數。僅艱難、特殊演算法可說明運作，每區塊最多 3 行。
- **手寫程式與設定不放施工日誌、決策說明或其他公司／產品名稱**；經過、理由、需求／裁定編號、日期、量測寫 commit message 或 ADR。寫完跑 `go -C tools/devctl run . comment-lint <路徑>`（`comment-budget`）。
- 只有 ADR 與 ADR 索引寫 ADR 編號或檔名；其他地方（含程式與測試）寫規則本身，要理由就連索引的主題段落（`adr-citations` 會擋）。
- **測試以 ISTQB 為準**：寫／改／審查前載入 `istqb-test-design`，推導等價類、邊界、決策表、狀態轉移、負面案例；斷言具體結果，案例獨立。
- **回覆末段給未讀程式的人**：白話連貫說明做了什麼、發現什麼、還缺什麼，不條列、不堆檔名。

## 開發自動化（Agent 開工先讀）

完整操作與理由見[開發自動化](docs/development/automation.md)。

1. **先診斷再修改**：`task --list`，再 `task doctor`（沒有 Task 時用 `go -C tools/devctl run . doctor`）。版本不符是診斷結果，不得靠跳過檢查偽裝成通過。
2. **預設不花錢**：`task dev` 只起 Postgres 與 SeaweedFS。`task dev:model` 會產生費用，**SubAgent 一律不得自行啟動**，需要就回報。
3. **共享工作樹、單一 Writer**：
   - SubAgent 預設唯讀；同一時間只有一個 Writer，而且要有精確的 path allowlist。
   - SubAgent 不跑 repo-wide formatter、套件安裝、Compose down、Git 寫入或 lockfile 更新。
   - 他人未提交修改保留並回報；禁用 `git stash`、`git reset`、`git clean`、`git checkout -- <path>`、`git rm -f`、強制切換分支。
   - 明確 pathspec 只 stage 自己的檔；push 前 `git pull --rebase`；禁用 `--amend`、`push --force`、`--no-verify`。暫存放 scratchpad。
   - 子代理每次明確指定模型，**禁用旗艦級**；從能完成的最低級起，升級須有理由（automation.md〈共享工作樹與 SubAgent〉）。
   - 角色／技能只改 `.claude/agents/`、`.claude/skills/`；`.agents/`、`.codex/` 是生成快取，不手改、不提交（同步見 automation.md〈Harness〉）。
4. **高衝突區由主 Agent 序列化**：`contracts/`、`db/migrations/`、`db/queries/`、`db/query-owners.yaml`、generated 目錄、`go.sum`／`package-lock.json`／`uv.lock`、`Taskfile.yml` 與 `.github/workflows/`。
5. **generated files 禁止手改**：來源改完由主 Agent 跑 `task gen:sql`／`task gen:openapi`，提交前一律 `task gen:check`。
6. **修正後必做突變**：還原修正、跑對應測試確認紅、再恢復；這次紅才是 commit「修好了」的證據，綠只證明測試存在。純文案／註解免做。

## 分區指標與攔阻

**動手前沿 root → 目標父目錄讀完各層 `AGENTS.md`**（紅線、必讀、閘門）。工具不保證載入，依此表明確讀取。

| 你要動 | 先讀 |
| --- | --- |
| `apps/web/` | [`apps/web/AGENTS.md`](apps/web/AGENTS.md) |
| `apps/platform/` | [`apps/platform/AGENTS.md`](apps/platform/AGENTS.md)（route、Bounded Context、query 所有權的紅線）；動 `internal/` 再讀 [`internal/AGENTS.md`](apps/platform/internal/AGENTS.md)＋目標套件的 `doc.go` |
| `apps/llm/` | [`apps/llm/AGENTS.md`](apps/llm/AGENTS.md) |
| `apps/sandbox/` | [`apps/sandbox/AGENTS.md`](apps/sandbox/AGENTS.md) |
| `infra/images/` | [`infra/images/AGENTS.md`](infra/images/AGENTS.md)（改 runtime 映像要升版本、先問負責人） |
| `docs/` | [`docs/AGENTS.md`](docs/AGENTS.md)（文件維護規則） |

`.claude/` 的 rules、角色、技能、workflows、`skillhub-guards` 只提早攔阻，不取代文件（automation.md〈Harness〉）。

## 去哪看

| 你要做的事 | 先看 |
| --- | --- |
| 狀態全貌、里程碑與曝光開關 | [`01` §10](docs/plans/01-goals-and-plan.md) |
| 還缺什麼、誰在等誰（殘項總數唯一來源） | [`04`](docs/plans/04-backlog-and-handoffs.md) |
| 待裁定、我現在要簽什麼 | [`05`](docs/plans/05-pending-rulings.md) |
| 某功能的允收準則 | [`02`](docs/plans/02-specifications-and-acceptance-criteria.md)（按需求 ID） |
| 下一個工作項目 | [`03`](docs/plans/03-work-items.md) |
| 某條規則為什麼存在、系統邊界與資料模型 | [ADR 索引](docs/adr/README.md)，各主題的「待決策」是未決議題 |
| 派工流程、稽核 workflow、跨工具契約 | [agent-instructions.md](docs/development/agent-instructions.md) |
| 已審查的領域事實或已知空白 | [Domain Memory](docs/domain-memory/)；只把 reviewed records 當事實，`reviewed-empty` 代表尚無可依賴的模型 |
| 派送被停了怎麼判斷與解除 | [p1-dispatch-halt.md](docs/runbooks/p1-dispatch-halt.md) |
| 畫面該長什麼樣、新畫面放哪個網址 | [system.md](docs/design/system.md) §3、[information-architecture.md](docs/design/information-architecture.md) §0（先過這關再寫） |
| 部署上線前要做什麼 | [release-checklist](docs/plans/mvp/m4/release-checklist.md) |
| 資料保存期限與到期 | [資料保存、到期與封存](docs/adr/README.md#資料保存到期與封存)、[`02` NFR-002](docs/plans/02-specifications-and-acceptance-criteria.md) |
| 新增、升級或移除一個依賴 | automation.md〈依賴的准入、更新與閘門〉 |
