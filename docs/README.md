# 文件導覽

這一頁回答兩個問題：**我要找的東西在哪一類文件裡**，以及**那一類文件能證明什麼、不能證明什麼**。它只做導覽，不另維護規則或狀態；它們各有唯一維護位置（見 [`AGENTS.md`](AGENTS.md) 的〈文件分工〉）。

第一次讀 repo，先讀根目錄 [`AGENTS.md`](../AGENTS.md) 的〈先建立心智模型〉，再回到這一頁按問題找路。Markdown 裡有大量語料與生成記錄，不是要依序讀完的清單。

## 先判斷：這份文件能證明什麼

| 類別 | 在哪裡 | 能證明 | 不能證明 |
| --- | --- | --- | --- |
| 現行要求 | [plans/](plans/README.md) 的目標、規格與工作清單；[adr/](adr/README.md) 的架構規則與理由；[design/](design/README.md) 的畫面與跨頁契約 | 團隊現在要求什麼、為什麼 | 程式已經做到；使用者已經看得到 |
| 現行程式與契約 | `contracts/`、`apps/`、`db/` 與它們的測試 | 目前的實際行為與介面形狀 | 它被要求過；它已部署；它已對使用者曝光 |
| 缺口與待決 | [`04`](plans/04-backlog-and-handoffs.md) 殘項、[`05`](plans/05-pending-rulings.md) 待裁定、[`03`](plans/03-work-items.md) 未完成工作 | 還缺什麼、誰在等誰、現在要簽什麼 | 缺口以外的部分已完成 |
| 目標設計 | [platform-experience.md](design/platform-experience.md) | 產品往哪個方向收斂 | 任何一項已上線 |
| 操作 | [development/](development/README.md)（開工前讀）與 [runbooks/](runbooks/README.md)（出事或部署時讀） | 怎麼做、做完怎麼驗 | 本機成功等於託管 CI 或正式環境成立 |
| 領域記錄與生成視圖 | [Domain Memory](domain-memory/governance.md) 的 Registry 與審核證據 | reviewed records 中的領域事實；`reviewed-empty` 表示沒有可依賴的模型 | 生成視圖本身不證明已審查；未審查內容與已知空白不能當成事實 |

兩條讀法：**要求、程式、部署是三件事**，一份文件只證明它自己那一層；規格與程式不同時，以程式確認實際行為，保留規格要求並記缺口，不以改寫規格代替修正程式。**目標不等於曝光**，曝光開關以 [`01` §10](plans/01-goals-and-plan.md) 為準。

## 依問題找路

| 你想知道 | 先讀 | 再讀 |
| --- | --- | --- |
| 系統是什麼、範圍與入口開關 | [`01`](plans/01-goals-and-plan.md) §3、§6、§10 | [`04`](plans/04-backlog-and-handoffs.md) |
| 某項功能要做到什麼才算完成 | [`02`](plans/02-specifications-and-acceptance-criteria.md)（按需求 ID） | [需求與測試對照表](plans/requirement-test-matrix.md) |
| 下一個工作、還缺什麼、我要簽什麼 | [`03`](plans/03-work-items.md)、[`04`](plans/04-backlog-and-handoffs.md)、[`05`](plans/05-pending-rulings.md) | [plans 導覽](plans/README.md) |
| 系統怎麼切、資料歸誰、Run 怎麼流動 | [ADR 索引](adr/README.md)的起步閱讀組 | 對應區域的 `AGENTS.md` 與程式內的 `doc.go` |
| 某條規則為什麼存在 | [ADR 索引](adr/README.md)的主題段落 | 規則在其他文件的寫法只寫規則本身並連回索引 |
| 畫面該長什麼樣、新畫面放哪個網址 | [design 導覽](design/README.md) | [設計系統](design/system.md)、[資訊架構](design/information-architecture.md) |
| 怎麼開工、派工、跑檢查、完成判準 | [development 導覽](development/README.md) | [開發自動化](development/automation.md) |
| 怎麼部署、重建節點、處理事故 | [Runbook 索引](runbooks/README.md) | [整體 Provision](runbooks/provisioning.md) |
| 某個契約、產生器或腳本怎麼用 | 下節的各目錄 README | 契約的唯一來源是 `contracts/` |
| 搜尋品質等量測怎麼做、量到什麼 | [意圖搜尋驗證](plans/intent-search-validation.md) | [goldenset](../tools/goldenset/README.md) |
| 威脅模型、沙箱安全基線、模型風險對照 | [威脅模型與沙箱基線](security/threat-model-and-sandbox-baseline.md) | [OWASP LLM 對照表](security/owasp-llm-top10-mapping.md) |
| 部署到新環境的順序 | [部署檢查表](runbooks/deployment-checklist.md) | [Runbook 索引](runbooks/README.md) |
| 已審查的領域事實或已知空白 | [Domain Memory 治理](domain-memory/governance.md)、[Context 索引](domain-memory/registry/contexts/index.md) | 只把 reviewed records 當事實 |

## 活文件一覽

- [plans/](plans/README.md)：目標、規格、工作、殘項與待裁定五份活文件，加上需求與測試對照表、意圖搜尋驗證。
- [adr/](adr/README.md)：架構決策，一個主題一份、永遠是現行版本。
- [design/](design/README.md)：[設計系統](design/system.md)、[資訊架構](design/information-architecture.md)與目標的[平台體驗模型](design/platform-experience.md)。
- [development/](development/README.md)：[開發自動化](development/automation.md)、[Agent 分層與派工](development/agent-instructions.md)、[Platform DDD 實務](development/platform-ddd-practices.md)、[DDD 收斂規格](development/platform-ddd-convergence.md)、[互動創作開發](development/interactive-creation.md)、[遠端開發](development/REMOTE_DEVELOPMENT.md)，以及 [harness 方法](development/harness/README.md)。
- [runbooks/](runbooks/README.md)：可重複執行的操作手冊與其依賴順序。
- [security/](security/threat-model-and-sandbox-baseline.md)：威脅模型與沙箱基線、[OWASP LLM 對照表](security/owasp-llm-top10-mapping.md)。

Domain Memory 的 Registry Markdown 是生成視圖，內含站內路徑式連結，不當成 repo 檔案導航，也不手改；從它的[索引](domain-memory/registry/contexts/index.md)讀已審查內容，規則見[治理](domain-memory/governance.md)。

## repo 內各目錄的 README

依用途找，不必逐一讀：

| 用途 | README |
| --- | --- |
| 跨程序契約 | [Trace 事件](../contracts/events/README.md)、[打包](../contracts/packaging/README.md)、[平台 Agent 考題](../contracts/agents/README.md) |
| 應用程式 | [Platform 領域導覽](../apps/platform/internal/README.md)、[LLM 能力服務](../apps/llm/README.md)、[Sandbox Provider](../apps/sandbox/README.md) |
| 函式庫與 API 型別 | [TypeScript API 型別](../packages/api-client-ts/README.md)、[Python API stub](../packages/api-stub-py/README.md) |
| 開發與 CI 工具 | [devctl](../tools/devctl/README.md)、[codegen](../tools/codegen/README.md)、[CI 腳本](../tools/ci/README.md) |
| 量測與品質語料 | [qa](../tools/qa/README.md)、[goldenset](../tools/goldenset/README.md)、[eval-regression](../tools/eval-regression/README.md)、[Skill 能力評估集](../tools/eval-regression/skill-capability/README.md)、[sec009](../tools/sec009/README.md)、[content](../tools/content/README.md) |
| 部署映像與可觀測性 | [Images](../infra/images/README.md)、[可觀測性](../infra/observability/README.md) |
| 開發容器 | [Dev Container](../.devcontainer/README.md) |

其中量測與品質語料多半保存當時的凍結證據；重跑要先讀各自 README 的覆寫限制。

## 新增或維護文件時

歸位、同步、ADR 編號與引用規則只在 [`AGENTS.md`](AGENTS.md) 維護，不在這裡重複。新增一份活文件時，同批把它加進它所屬目錄的導覽，讓第一次來的人從這一頁走得到。
