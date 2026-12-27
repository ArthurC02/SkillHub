# Skill Hub MVP：工作項目列表

## 使用方式

- 現行 Context 地址以 [Platform Bounded Context 與 Context Map](../adr/README.md#platform-bounded-context-與-context-map)與 [`apps/platform/internal/README.md`](../../apps/platform/internal/README.md) 為準；`mvp/` 內的完成紀錄是里程碑當時的證據，不是現行程式導覽。
- `[ ]`：尚未完成。`[x]`：已完成並符合對應允收準則。部分完成保持 `[ ]`。
- 每個工作項目對應需求 ID（`02:<ID>`）、設計決策或可驗證成果；程式面收斂不等於部署驗收。
- 章節標題後的括號為主要對應里程碑；標「後 MVP」者不在首發範圍。
- 每列只記任務、允收與未完成條件，證據入口指向 `02`、ADR 或 `mvp/` 內的對帳報告。

## 0. 已確認的產品基線

- [x] 確認主要使用者為個人創作者。
- [x] 確認使用通用 Agent Skills 規格作為核心格式。
- [x] 確認 MVP 以探索既有 Skill 為第一入口。
- [x] 確認「試跑、評估、改善、打包下載」為核心價值閉環。
- [x] 確認初期採自建 Cloud Sandbox，並保留可抽換 Sandbox Provider 架構。
- [x] 確認本機絕對路徑透過 Local Runner 處理，不由 Cloud Sandbox 直接存取。
- [x] 建立 MVP 目標、規格允收及工作清單文件。

## 1. 待完成的產品決策（M0）

> 本節記產品參數；阻擋實作的現行決策見 [`04`](04-backlog-and-handoffs.md)。未勾項目只保留尚缺的實作或證據。

- [x] PDM-001 選定 MVP 首批三個 Skill 類別。
- [x] PDM-002 確認首批 Skill 來源與精選標準。
- [x] PDM-003 選定主要 Agent Runtime 與模型。
- [x] PDM-004 決定 SelfHostedProvider 首批支援的 Runtime 語言與版本。（現行映像定義見 `SKILLHUB_SANDBOX_IMAGE` 與 [UPGRADES.md](../../infra/images/runtime-agent-sdk/UPGRADES.md)；真實 `runsc` 完整生命週期由 `SEC-009` T4 驗收。）
- [x] PDM-005 決定 Dataset 大小、檔案類型與單次 Run 資源上限。（強制點見 `02:TEST-002`、`02:RUN-003` 與 `SBX-013`。）
- [x] PDM-006 決定 Run、Dataset、Trace 與 Artifact 的保存期限。（下界由 `02:NFR-002a` 與 `automation-check` 的 `retention-floor` 對帳。）
- [ ] PDM-007 決定 Local Runner 首批支援的作業系統。（後 MVP）
- [x] PDM-008 決定首批目標 Agent 打包 Profile。
- [x] PDM-010 決定免費 Run 額度及是否支援使用者自備模型 API Key。
- [x] PDM-011 完成意圖搜尋品質 Spike，結果回寫 M1 搜尋作法。

## 2. 已退役：使用者研究與產品驗證

`PDM-009`（封閉測試人數、招募方式與成功門檻）與 `UX-001`～`008`（使用者訪談與驗證）已退役：產品面不再以訪談、受測者或封測為工作項。ID 不重編、不複用，也不得被其他文件引用。

## 3. 資訊架構與體驗設計（M0–M4）

> `DESIGN-001`～`011` 已退役：沒有先行設計交付物，原交付未驗收，所以維持未勾；每列只指向承接它的功能項。`DESIGN-012`／`013` 是 M4 實作項，依 `02` 與 `QA-009` 驗收。

- [ ] DESIGN-001 建立全站資訊架構與導覽模型。（退役：由 `apps/web` 的路由與頁首導覽隨各功能項承接）
- [ ] DESIGN-002 設計首頁與自然語言意圖搜尋流程。（退役：由 `DISC-001`／`DISC-005` 承接）
- [ ] DESIGN-003 設計搜尋結果、篩選與排序說明。（退役：由 `DISC-002`／`DISC-003`／`DISC-004` 承接）
- [ ] DESIGN-004 設計 Skill 一般詳情與進階檔案檢視。（退役：由 `DISC-006`／`DISC-007`／`DISC-008` 承接）
- [ ] DESIGN-005 設計 Skill 靜態比較介面。（退役：由 `DISC-009` 承接）
- [ ] DESIGN-006 設計 Fork、個人工作區與版本差異流程。（退役：由 `WS-001`／`WS-002`／`WS-003`／`WS-005` 承接）
- [ ] DESIGN-007 設計 Test Case、Dataset、MCP 與工具設定流程。（退役：由 `TEST-012` 承接；MCP 與工具設定屬後 MVP，沒有承接項）
- [ ] DESIGN-008 設計執行前權限及成本摘要。（退役：由 `TEST-008`／`TEST-009`／`TEST-011` 承接）
- [ ] DESIGN-009 設計 Run 進度的一般模式與進階 Trace 模式。（退役：由 `TRACE-006`／`TRACE-007` 承接）
- [ ] DESIGN-010 設計驗收條件、評估報告與改善建議流程。（退役：由 `EVAL-003`～`EVAL-009` 承接；兩列狀態規則見[評估判定與 Judge 信任邊界](../adr/README.md#評估判定與-judge-信任邊界)。缺口：UI 分不出「引用回驗失敗」與「模型自己說不知道」）
- [ ] DESIGN-011 設計重新試跑與版本／結果比較流程。（退役：由 `EVAL-011`／`EVAL-012` 承接；兩列狀態規則同 `DESIGN-010`）
- [x] DESIGN-012 設計打包下載、安裝及驗證說明。（符合 `PACK-006`～`008` 與 `02:PACK-002`。）
- [x] DESIGN-013 完成鍵盤操作、文字標籤與錯誤訊息的無障礙檢查。（與 `QA-009` 共用 `02:NFR-007` 證據。）
- [x] DESIGN-015 打包頁乾淨掃描的判定行帶「這不等於安全」，折疊裡的同一句拿掉，整頁只講一次（`02:NFR-001` 第 6 條）。
- [x] DESIGN-014 把畫面上的名詞換成日常用語。（對照與允收見 [設計系統、信任訊號與畫面用語](../adr/README.md#設計系統信任訊號與畫面用語)與 `02:NFR-001`。）

## 4. Skill 內容與供應（M1）

> **CONTENT-007／008 屬 M2**（依賴 Test Case 與 Sandbox），其餘屬 M1。允收準則在 **`02` 第 4.7 節「內容供應與策展」**，各項行尾標註引用。

- [x] CONTENT-001 定義精選、已索引與外部結果的收錄政策。（允收：`02` §4.7）
- [x] CONTENT-002 定義來源可信度、License 與衍生關係的呈現規則。（允收：`02` §4.7）
- [x] CONTENT-003 建立首批 Skill 候選清單。（清單見 [content/curated-skill-list.md](mvp/content/curated-skill-list.md)、`tools/content/seed-skills.json`。）
- [x] CONTENT-004 對首批 Skill 完成來源及 License 檢查。（允收：`02` §4.7）11 個 repo 逐一實查 `LICENSE` 內容，License 總表見 [curated-skill-list.md §5](mvp/content/curated-skill-list.md)；`anthropics/skills` 的 source-available 內容採「授權受限展示」（只索引與展示摘要，不重現套件內容、不下載，見 `SEC-011`）。放寬此政策需負責人明確確認。
- [x] CONTENT-005 對首批 Skill 產生一般使用者可理解的摘要。（允收：`02` §4.7；審校結果見 [m1/content-review-report.md](mvp/m1/content-review-report.md) §8、[content/content-summaries.md](mvp/content/content-summaries.md)。）
- [x] CONTENT-006 對首批 Skill 完成規格及靜態掃描。（允收：`02` §4.7）
- [x] CONTENT-007 對精選 Skill 建立範例資料、Prompt 與驗收條件。**（M2：依賴 Test Case 與 Sandbox）**
- [x] CONTENT-008 對精選 Skill 完成至少一次基準試跑。**（M2：依賴 Test Case 與 Sandbox）**
- [x] CONTENT-009 建立內容更新、失效、下架與來源變更流程。（允收：`02` §4.7）
- [ ] CONTENT-010 對目前部署的 Runtime Image 重跑 45 筆基準，回填 `skill_runtime_compatibility` 的 (Skill Version × 該映像) 一軸。缺口：換映像後該映像沒有列，目錄仍顯示舊映像結論並附映像標籤（讀取端不比對，見 `02:DISC-002`）。較早映像的全量重跑見 [m2/content-baseline-report.md §14](mvp/m2/content-baseline-report.md)；`docx`／`pdf`／`pptx`／`xlsx` 因授權受限跳過，解除後須補跑。行為回歸與目錄事實兩者不互相取代（[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)）。回填走 `tools/content/backfill-agent-compatibility.sql`，須帶 `-v image=` 與 `-v since=`，否則會把新量測貼上舊映像標籤。
- [ ] CONTENT-011 重跑 CONTENT-005 增強，使被拒收依賴造成的能力缺口進入「限制」欄。（不得就地改寫；依 `02:CONTENT-005` 的 `需修改` 處置重跑增強與重新索引。對象與應揭露內容見 [infra/images/README.md](../../infra/images/README.md)「拒收」表：`pdf`、`pii-flag`、`document-format-skills` 三筆，以及 `pyarrow` 遭拒影響 Parquet 的四筆。）
- [x] CONTENT-012 同步 [content/curated-skill-list.md](mvp/content/curated-skill-list.md) §2 三張表的「依賴」欄與 `tools/content/seed-skills.json`，並依負責人裁定更正檢查 ⑥。
- [x] CONTENT-013 為已索引層補「依賴」欄或等價揭露。（已索引層的依賴揭露由 `DISC-003` 詳情頁承接。）
- [x] CONTENT-014 來源失效的判準：未滿七天「暫時無法取得」、滿七天「來源已失效」，由平台判定並回在詳情頁的來源區，只標示不下架（`02:CONTENT-009`、`02:SEC-007`）。

## 5. 核心領域與帳號（M1）

- [x] CORE-001 建立 User 與個人工作區資料模型。
- [x] CORE-002 建立 Skill、Skill Source、Skill Version 與 Fork 資料模型。
- [x] CORE-003 建立 Test Case、Run、Trace、Evaluation 與 Artifact 資料模型。
- [x] CORE-004 定義不可變 Skill Version 與歷史 Run 快照規則。
- [x] CORE-005 建立基本登入、登出與工作區存取控制。（證據：[m1-work-items-audit.md §3.1](mvp/m1/m1-work-items-audit.md)）
- [x] CORE-006 建立使用者私有內容的授權檢查。（Workspace scope 一律取自 session；非擁有者一律 404。證據同上。）
- [x] CORE-007 建立使用者資料與 Artifact 的刪除流程。
- [x] CORE-008 建立重要操作的 Audit Event。

## 6. Skill 匯入、驗證與索引（M1）

- [x] INGEST-001 支援從允許的 URL 匯入 Skill。（允收：`02:SKILL-001`）
- [x] INGEST-002 支援上傳 Skill 套件。（允收：`02:SKILL-001`）
- [x] INGEST-003 解析 `SKILL.md` 與套件檔案樹。
- [x] INGEST-004 保存來源 URL、版本／Commit、擷取時間與內容雜湊。
- [x] INGEST-005 偵測重複內容並避免覆蓋既有版本。
- [x] INGEST-006 實作 Agent Skills 規格驗證。（允收：`02:SKILL-002`）
- [x] INGEST-007 實作檔案引用、依賴、Script、外部 URL 與疑似 Secret 靜態檢查。（允收：`02:SKILL-002`）
- [x] INGEST-008 分開呈現錯誤、警告與資訊訊息。
- [x] INGEST-009 建立可搜尋索引與重新索引流程。
- [x] INGEST-010 建立外部內容失效、來源更新及人工下架流程。
- [x] INGEST-011 靜態檢查涵蓋 `SKILL.md` 內嵌可執行程式碼並揭露規模（`02:SKILL-003`）。
- [x] INGEST-012 實作 License 多層溯源：來源層級、打包器搬運 repo 層授權、SPDX 正規化（`02:SKILL-004`、[打包、授權溯源與散布](../adr/README.md#打包授權溯源與散布)）。
- [x] INGEST-013 外部 URL 揭露依主機聚合並保留完整明細（`02:SKILL-005`）。
- [x] INGEST-015 修正索引增強補跑的兩個平台缺陷（[m2/README.md 乙-12](mvp/m2/README.md)）。
- [x] INGEST-016 大小拒絕要說得出數字，並且被計數。
- [x] INGEST-014 實作匯入抓取器的 SSRF 與內部網路防護：scheme 白名單、解析後逐一比對位址封鎖清單、DNS Rebinding 防護、redirect 上限 3 跳且跨主機不帶憑證、回應體 10 MB、連線 10 秒／整體 60 秒逾時、fail-closed、錯誤訊息不洩漏內部位址。

- [x] INGEST-017 匯入接受 Agent Plugin、單一 Skill 與多 Skill 目錄樹，逐筆建立版本；找不到 `SKILL.md` 時列出搜尋位置。（允收：`02:SKILL-006`）
- [x] INGEST-018 Skill 以外的元件只揭露不匯入、也不執行：`mcp.json` 與反向網域命名空間的頂層目錄進排除揭露；沙箱只安裝該 Skill 自己的目錄。MCP server 與 hook 的定義本身就是執行指令，匯入不得替使用者決定要執行什麼（`02:SKILL-006`、實作鐵律 1）。
- [x] INGEST-019 plugin manifest 的驗證與來源事實：每個 Skill Version 記下 plugin `name`／`version`／`repository` 與相對路徑；一個 Plugin 只存一份套件物件；單次匯入超過 50 個 Skill 整批拒絕並說出兩個數字（`02:SKILL-006`）。
- [x] INGEST-020 來源事實的讀取面：詳情頁揭露它來自哪個 Plugin、在已存套件內的路徑與同一份已存套件的其他 Skill，並說出「屬於一個 Plugin」的意義（只安裝自己的目錄、其他元件不匯入不執行、下載只有單一 Skill）。同伴的判準是同一份已存套件物件，不是 `skill_sources` 的列（`02:SKILL-006`）。
- [x] INGEST-021 跨來源同名不併版本：同名 Skill 最新版本來自另一個來源時逐個拒絕（`name-held-by-another-source`），其餘照常匯入；同一來源重新匯入與單獨上傳不變（`02:SKILL-006`）。
- [x] INGEST-022 新版本不換名、下架不收新版：新版本必須帶同一個 `name`（否則 `version-name-mismatch`），已下架的 Skill 不接受新版本（`skill-taken-down`）；互動創作在既有 Skill 上建版沿用原名（`02:SKILL-006`）。
- [x] INGEST-023 MCP 工具宣告清單：營運者維護可宣告的 MCP 工具，創作只准引用清單上的名稱，匯入時以警告列出清單外的名稱；試跑以替身回應，正式執行的連線與憑證依 `TEST-003`。（允收：`02:SKILL-007`）
- [x] INGEST-024 套件版面與可攜性檢查：本文行數、巢狀 reference、長 reference 的目錄、反斜線路徑、name 保留字、description 的 XML 標籤、沒被提到的 Script／reference（資訊）；匯入警告、互動創作阻擋，創作與一次生成的提示詞同步要求。（允收：`02:SKILL-002`）

## 7. Skill Explorer（M1）

> M1 以程式面收斂為完成，不再以真人讀數驗收；曝光開關見 [`01` §10.2](01-goals-and-plan.md)。部署上線前的驗收見 [`04`](04-backlog-and-handoffs.md)。

- [x] DISC-001 實作自然語言意圖搜尋。
- [x] DISC-002 產生候選 Skill 與符合原因。
- [x] DISC-003 實作結果篩選與不可用維度的停用理由；MCP 篩選隨後 MVP 啟動。（允收階段：`02:DISC-002`）
- [x] DISC-004 實作可解釋的排序規則。
- [x] DISC-005 實作無結果、低信心及查詢補充流程。
- [x] DISC-006 實作 Skill 一般詳情頁。
- [x] DISC-007 實作 `SKILL.md` 與檔案樹進階檢視。
- [x] DISC-008 實作來源、License、風險及相容狀態展示。
- [x] DISC-009 實作至少兩個 Skill 的靜態比較。
- [x] DISC-010 驗證公開搜尋與詳情不要求登入，私有操作要求登入。
- [x] DISC-011 實作意圖分析與查詢改寫，並給中文查詢在 FTS 腿上的下界一個明文決定。（允收：`02:DISC-005` 全部七項，對照見[需求 ID × 測試對照表](requirement-test-matrix.md)）中文下界裁定為「只走向量腿」。本項不主張意圖分析的品質：golden query set 量的是召回；量測範圍見[意圖搜尋驗證](intent-search-validation.md)。
- [x] DISC-012 首頁在還沒有人搜尋時列出目錄。（允收：`02:DISC-006` 的八條）

## 8. Fork、版本與工作區（M1）

- [x] WS-001 實作 Fork 並保留來源與 License 關係。
- [x] WS-002 實作不可變版本保存。
- [x] WS-003 實作任兩版本差異比較。
- [x] WS-004 實作個人 Skill、Test Case、Run 與下載紀錄列表。
- [x] WS-005 實作私有內容刪除與狀態回饋。
- [x] WS-006 驗證不同使用者無法存取彼此私有內容。（證據：[m1-work-items-audit.md §6](mvp/m1/m1-work-items-audit.md)）

## 9. Test Case 與執行設定（M2）

> 允收逐條依 `02` 的主詞判定：系統要求以 API、契約與強制點驗證；「使用者可」或「顯示」需有使用者可到達的介面。證據見 [m2-work-items-audit.md §12](mvp/m2/m2-work-items-audit.md) 與 [m3/audit.md](mvp/m3/audit.md)。

- [x] TEST-001 實作 User Prompt 輸入與驗證。
- [x] TEST-002 實作驗收條件自動建議。（Dataset 的資料列不出境，只送欄位名與型別；LLM 失敗回 503 並保留手動路徑；`02:TEST-001` 的「可選強化」。）
- [x] TEST-003 實作驗收條件新增、修改、刪除與確認。（確認為明示同意；改寫文字即撤銷既有確認。）
- [x] TEST-004 實作 Dataset 上傳、限制、關聯與刪除。（PDM-005 §5.1 全數強制。）
- [ ] TEST-005 實作遠端 MCP 位址及短效憑證設定。（後 MVP）
- [ ] TEST-006 實作 MCP 工具發現與權限選擇。（後 MVP）
- [ ] TEST-007 實作 Local Runner 連線狀態與本機絕對路徑選擇。（後 MVP）
- [x] TEST-008 實作執行前 Dataset、Script、MCP、工具、網路與 Secrets 摘要。（八項全數揭露；讀不到時標 `unavailable`，不得呈現為「無」。）
- [x] TEST-009 實作權限異動後重新確認。（`SEC-002` 閘門 B：Run 建立時重算摘要 hash，與請求不符或無確認紀錄回 422 且不建 Run。）
- [x] TEST-011 在執行前權限摘要加上預估成本區間（區間非單值，不進權限 hash）。（允收：`02:TEST-005`）
- [x] TEST-012 實作 Test Lab 的 Test Case 與驗收條件介面：建立 Test Case、User Prompt、驗收條件的新增／編輯／刪除／確認、Dataset 列表與刪除。
- [ ] TEST-013 限制每個 Skill 的 Test Case 數量。（缺口：現無上限，列表全量實體化且 `PACK-012` 無法推導產出上限；須先裁定數值，再於建立時強制並以 `excluded_test_cases` 表示打包排除。）
- [x] TEST-014 測試題建議：依 Skill 名稱與摘要和選填方向請系統建議整組測試題，逐題採納或忽略；只提案不存，獨立的成本用途與點數門檻。（對應 `02:TEST-001`）
- [x] TEST-015 試跑存成測試題：照那次凍結的快照另存一題，不複製上傳檔案；`POST /runs/{id}/test-case`。（對應 `02:TEST-001`）
- [x] TEST-016 從檔案匯入測試題：上傳 .jsonl 或 .csv，逐列預覽，被拒就停在那一列。（對應 `02:TEST-001`）
- [x] TEST-017 用另一個版本重跑評估批次：照原批次預填題目、次數與對照，並以原批次為比較基準。（對應 `02:EVAL-014`）
- [x] TEST-010 保存實際執行使用的 Test Case 快照。（建立 Run 的同一交易內固定 Prompt、驗收條件與 Dataset 參照，單一 content hash，不可變。）

## 10. Run Orchestrator 與 Provider 契約（M2）

- [x] RUN-001 定義 Provider-neutral Run Request 與 Run Result。（`contracts/openapi/sandbox-provider.yaml`）
- [x] RUN-002 定義 Provider Capability 描述格式。（能力相容檢查屬 RUN-005）
- [x] RUN-003 定義平台 `run_id` 與 `provider_run_id` 映射。
- [x] RUN-004 實作 queued 到 cleaning_up 的標準狀態機。
- [x] RUN-005 實作 Run 排程、Provider 選擇與能力相容檢查。（不相容者在排入佇列前回 422；全滿時 Run 留在 `queued` 最多 30 分鐘；Provider 失聯滿 90 秒改派一次，第二次遺失以 provider_error 結束。）
- [x] RUN-006 實作取消、逾時、有限重試與失敗分類。（允收：`02:NFR-003` 第 1 條。只有 provider 側失敗可重試；重試窗僅涵蓋 `provisioning` 派送階段，離開後只分類不重試。）
- [x] RUN-007 實作冪等清理與遺留 Sandbox 掃描。（允收：`02:NFR-003` 第 2 條）
- [x] RUN-008 實作服務重新啟動後的 Run 狀態恢復或安全終止。（允收：`02:NFR-003` 第 3 條）
- [x] RUN-009 建立 Provider 契約測試套件。（允收：`02:NFR-006` 第 3 條。預設跑 in-repo fake；設 `SKILLHUB_PROVIDER_CONTRACT_URL`／`SKILLHUB_PROVIDER_CONTRACT_TOKEN` 即對真服務跑同一套。）

## 11. SelfHostedProvider（M2）

實作位於 `apps/sandbox/`（獨立 Go module，見[Repo 結構、CI 與驗證層](../adr/README.md#repo-結構ci-與驗證層)），部署見 [apps/sandbox/README.md](../../apps/sandbox/README.md)。允收來源為 `02:RUN-003` 與威脅模型 SEC-002 的 46 項基線（`C-xx`／`N-xx`／`D-xx`／`I-xx`／`X-xx`）。

- [x] SBX-001 決定自建 Sandbox 的隔離技術與執行節點拓撲。（[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)：gVisor 基線＋專用 VM 池；在部署平台實跑 `runsc` 屬部署期驗收。）
- [ ] SBX-002 建立經審核的 Runtime Image。部分完成：[`runtime-image.yml`](../../.github/workflows/runtime-image.yml) 流水線（digest 斷言 → build → SBOM → 掃描 → 門檻）與每週重掃已接上；豁免清單見 [infra/images/README.md](../../infra/images/README.md)。**仍不勾**：閘門 A 的節點准入探針要在真實節點上查得到 SBOM 與掃描 attestation，屬部署批（`SEC-009` 前置條件①）；新 Run 的映像准入程式另待審查，見 [`04` 甲-4](04-backlog-and-handoffs.md)。
- [x] SBX-003 實作每個 Run 的獨立環境與暫存空間。（C-01）
- [x] SBX-004 實作非 root、非特權及唯讀基礎檔案系統政策。（C-02／C-03／C-06／C-08，真實容器驗證。）
- [ ] SBX-005 阻擋容器管理 Socket、主機敏感路徑與內部服務存取。部分完成：Socket 與主機路徑已擋（C-04／C-05／C-07）。`C-01` 的執行期半邊（兩個並行 Run 不共用可寫路徑）由本項整合測試判定，不由閘門 A 探針判。**不勾**：①P-02「Sandbox → 核心資料庫連線被實際阻擋」的常駐探針（驗收形式見[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)測項 T10）從未在生產節點跑過；②生產網路政策隔離未成立（見 SBX-007、`04` 甲-3）。判定紀律：探針輸出讀不到是錯誤（`unknown`），空字串不得判成 pass。
- [x] SBX-006 實作 CPU、記憶體、磁碟、程序數與時間限制。（C-10～C-15）
- [ ] SBX-007 實作預設封鎖的網路出口政策及允許清單。部分完成：預設 `--network none`，僅 `model_gateway` 出口接 `internal` 網路；設計見[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)，允許清單 `infra/egress/allowlist.yaml` 與節點套用腳本（`infra/deploy/sandbox/`）已落地。**仍不勾**：①套用腳本從未在真實節點跑過；②每 Run netns 與東西向阻擋——dev 的 `skillhub_egress` 上 sandbox 仍可互連（`SEC-009` T5-4），`dockerdrv` 只設 `NetworkMode`、不建 namespace；③LiteLLM 移到沙箱面專屬節點（IaC 在 `infra/deploy/gateway/`，缺實際部署）；④`pinned_ip` 現為 `unset`。T5-5 節點 loopback 在結構上留不下 nftables 紀錄，節點版判定表須為它寫具名例外。①②④要那台節點，③是部署動作。
- [x] SBX-008 實作 Dataset、Skill、Secrets 與 Artifact 的短效傳遞。
- [x] SBX-009 實作完成、失敗、取消與逾時後清理。（X-01）
- [ ] SBX-010 進行隔離、資源耗盡、網路與清理失敗測試。屬部署期驗收：逃逸測試與 gVisor 相容性需要 Linux 與巢狀虛擬化。已有的真實容器驗證不等於逃逸測試通過。`SEC-009`／`SBX-010` 未通過不得開放外部使用者提交 Skill 執行。
- [x] SBX-011 把 Runtime Image 發佈流水線接上 **GHCR**，並把 SBOM 與掃描結果作為 attestation 隨 image digest 保存。
- [x] SBX-013 落地 PDM-005 §5.2a 的 token 硬上限（[m2/README.md 乙-2](mvp/m2/README.md) 的 **(a)**）。
- [x] SBX-012 實作 Reconciler 的 **in-flight orphan 表**（`provider_run_id → first_seen_round`）與**分項失敗計數器**（`gateway_revoke_failed`／`sandbox_destroy_failed`）。

## 12. Local Runner Beta（後 MVP，依 M2 後需求訊號啟動）

- [ ] LOCAL-001 定義 Local Runner 與 Skill Hub 的信任及配對流程。
- [ ] LOCAL-002 實作 Runner 能力、作業系統與版本回報。
- [ ] LOCAL-003 實作本機工具路徑、參數、工作目錄與存取範圍預覽。
- [ ] LOCAL-004 實作每次執行的明確使用者確認。
- [ ] LOCAL-005 實作執行、事件串流、取消、逾時與結果回傳。
- [ ] LOCAL-006 確保未授權的本機檔案與工具不被上傳。
- [ ] LOCAL-007 遮罩 Runner Log、Trace 與錯誤中的 Secrets。
- [ ] LOCAL-008 進行路徑穿越、命令參數、符號連結及權限邊界測試。

## 13. Trace 與平台 O11y（M2）

> 事件流向：容器內 harness 寫 JSONL 到 `/out` → sandboxd 讀出並 POST 到平台 ingestion → 平台遮罩後入庫。沙箱無網路，執行平面不碰核心 DB（鐵律 2）。事件契約見 [contracts/events/trace-event.schema.json](../../contracts/events/trace-event.schema.json)；交付摘要見 [m2/README.md](mvp/m2/README.md)。

- [x] TRACE-001 定義標準 Trace Event Schema。（契約：[contracts/events/trace-event.schema.json](../../contracts/events/trace-event.schema.json)）
- [x] TRACE-002 收集 Skill 啟用與資源讀取事件。（限制：`decision: skipped`「可用但未啟用」在 SDK 訊息流不可觀測，留給 EVAL-002。）
- [x] TRACE-003 收集 Tool Call、MCP Call 與 Script Log。（MCP 不實作，契約只留型別佔位，與 TEST-005／006 同步。）
- [x] TRACE-004 收集 Agent 輸出、錯誤、延遲、Token 與成本。
- [x] TRACE-005 實作 Secrets 與敏感欄位遮罩。（入庫前遮罩，資料庫 `CHECK (masked)` 擋跳過；一律替換為 `[REDACTED]`。）
- [x] TRACE-006 實作一般模式進度摘要。（Run 狀態取自 `runs` 表與 `run_status_transitions`；`cost_usd` 為 `null` 顯示「未回報」不顯示 0。）
- [x] TRACE-007 實作進階模式 Trace 檢視。（`?mode=advanced`；`complete: false` 時 UI 明示「部分事件未送達」；payload 一律 inert text。）
- [x] TRACE-008 處理事件排序、重送、缺失與延遲。（去重鍵為 `event_id`；終態後仍接受遲到事件並標記 `late`。）
- [x] TRACE-009 讓 `usage` 事件不再依賴 SDK 的 `result` 訊息（[m2/README.md 丙-3](mvp/m2/README.md)、[content-baseline-report.md §7.2 #4](mvp/m2/content-baseline-report.md)）。
- [x] O11Y-001 量測搜尋、Run 排隊、建立、成功、逾時與清理指標。（允收：`02:NFR-005` 第 2 條；指標清單見 [infra/observability/README.md](../../infra/observability/README.md)。）
- [x] O11Y-002 建立 Provider 健康度與錯誤監控。
- [x] O11Y-003 建立遺留 Sandbox、資源異常及安全事件告警。（規則見 `infra/observability/alerts.yml`；門檻值為首發預設非實測校準值；Alertmanager 部署與 Grafana dashboard 屬部署期。）
- [x] O11Y-004 建立核心漏斗的產品分析事件：搜尋送出、Skill 詳情查看、Session 開始、下載發起四個新事件，其餘漏斗段以既有領域表回答。**（M4）**（承接 [m4/README.md §7 差-4](mvp/m4/README.md)：`BETA-002` 要量 `01` §11.2 的七段漏斗。）

## 14. 評估與改善（M3）

> 逐項對照 `02:EVAL-001`／`002`／`003`／`013`，證據見 [m3/audit.md](mvp/m3/audit.md)。判定尺沿用 §9：準則主詞是「使用者可」就要有使用者碰得到的平面。本節各項皆已勾選。

- [x] EVAL-001 將驗收條件轉換為可執行或可判斷的檢查。（平台內建的確定性檢查，不執行使用者提供的檢查腳本，見 `02:EVAL-001`。）
- [x] EVAL-002 實作規格、啟用、執行、效果、相容與成本分類。
- [x] EVAL-003 對每項驗收條件產生通過、未通過或無法判斷及證據。
- [x] EVAL-004 產生符合、部分符合、未符合或無法判斷的整體結果。
- [x] EVAL-005 清楚標示規則判斷、模型判斷與使用者判斷。
- [x] EVAL-006 實作有幫助／無幫助及文字回饋。
- [x] EVAL-007 產生包含問題、證據、位置、修改與影響的改善建議。
- [x] EVAL-019 改善建議看得到 Run 從沒開過的 Script／reference（追蹤完整才列），據此建議 `SKILL.md` 在需要的步驟指向它。（允收：`02:EVAL-002`）
- [x] EVAL-008 區分 Skill、Runtime、MCP、工具及測試資料問題。
- [x] EVAL-009 實作逐項接受／拒絕與修改差異預覽。
- [x] EVAL-010 套用改善時建立新 Skill Version。
- [x] EVAL-011 實作使用相同 Test Case 重新試跑。（`02:EVAL-003` 第 1 條的主詞是使用者，須有介面。）
- [x] EVAL-012 實作版本、驗收、輸出、錯誤、延遲與成本比較。
- [x] EVAL-013 建立 Judge 判準的回歸集與驗證流程：以 M2 的 45 筆基準 Run 為標註資料，產出符合率與逐筆差異歸因報告；Judge prompt 或 rubric 升版即重跑。

## 15. 打包與下載（M4）

> 逐項對照 `02:PACK-001`／`02:PACK-002`，證據見 [m4/audit.md](mvp/m4/audit.md)。九項已全數勾選。

- [x] PACK-001 建立標準 Agent Skill 打包流程。
- [x] PACK-002 打包前重新執行規格驗證。
- [x] PACK-003 保留 License、作者、原始來源與衍生關係。
- [x] PACK-004 排除 Secrets、測試憑證、內部路徑與受保護資料。
- [x] PACK-005 支援選擇是否包含可散布 Test Case 與範例資料。沿目前 Workspace 擁有的 Skill 血緣讀取最近仍存在的策展來源，不複製 Test Case 或 Dataset；自己的私人資料與中間私人 Fork 的資料不入包，來源查詢失敗時回報錯誤。直接與多層 Fork 的預覽、Dataset 位元組、資料未複製及退出選擇均有 PostgreSQL 整合驗證。
- [x] PACK-006 建立首批目標 Agent 安裝 Profile。
- [x] PACK-007 產生安裝位置、依賴、環境變數與驗證步驟。
- [x] PACK-008 對未驗證 Agent 顯示清楚限制。
> **`PACK-010` 這個編號不存在。** 本節是 `PACK-001`～`009`，§19 有 `PACK-011`／`PACK-012`；不補號、不改既有編號。

- [x] PACK-009 驗證下載套件可被解壓、重新驗證與依說明安裝。

## 16. 安全、隱私與合規（M0 起跨階段）

> 允收準則在 **`02` 第 6 節「安全需求」**，取自 [m0/threat-model-and-sandbox-baseline.md](mvp/m0/threat-model-and-sandbox-baseline.md) 的 32 條威脅與 46 項基線；未定的門檻值在 `02` 標為「未涵蓋（待決策）」。

- [x] SEC-001 完成 Skill、Script、MCP、Dataset、Secrets 與 Local Runner 威脅模型。（允收：`02` §6）
- [ ] SEC-002 定義 Sandbox 最低安全基線與阻擋條件。（允收：`02` §6）**部分完成**：46 項基線、四閘門與 fail-closed 語意已定（威脅模型 §4～§5），無值語句與勾選前提已由[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)定值；靜態掃描在 Create 重新掃描並套用 `skillpkg` severity 政策，掃不成即拒；Workspace 並行上限 1 以交易內 advisory lock 強制。**仍不勾的唯一原因**：46 項基線尚未經 `SEC-009` 全數驗證。
- [x] SEC-003 建立 Skill 匯入與執行前靜態掃描政策。（允收：`02` §6）
- [ ] SEC-004 建立遠端 MCP 的 SSRF、內部網路與資料外洩防護。（後 MVP，隨 MCP 啟動）（允收：`02` §6）
- [x] SEC-005 建立 Secrets 儲存、短效注入、遮罩與撤銷流程。（允收：`02` §6）
- [ ] SEC-006 建立 Dataset、Trace 與 Artifact 保存及刪除政策。（允收：`02` §6）已成立：使用者可刪除 Run 輸入與 Artifact 並有可追蹤狀態（`CORE-007`）、`cleanup_status` 是 Run 列表一等欄位、上傳授權限定目的地大小與有效期（`SBX-008`）；對外揭露由 `GET /policy/data-retention` 承擔。**仍不勾**：①Run 列本身沒有保存期限值；②模型觀測平台沒有標的（[`05` R-24](05-pending-rulings.md)）。
- [ ] SEC-007 建立來源、License 與下架處理政策。（允收：`02` §6）第 3、4 條成立（下架不刪改既有版本與歷史 Run；授權未知或不可散布者不得進打包）。**一個缺口**：第 2 條要「重抓並與保存的雜湊比對」，而 `CheckSources` 只做一次 `HEAD`，「刪除」偵測得到，「改寫」與「License 變更」偵測不到，與 `CONTENT-009`／`INGEST-010` 同一缺口。另 `02` 要求的白名單異動記錄目前只是 [curated-skill-list.md §6](mvp/content/curated-skill-list.md) 的散文，沒有提名人欄。第 1 條已隨 `CONTENT-004` 成立。
- [ ] SEC-008 驗證使用者與 Run 之間的資料隔離。（允收：`02` §6）已成立：Workspace Scope 取自 session（`CORE-006`），五條路徑（列表、刪除、Fork、版本差異、公開搜尋）各有具名整合測試。**要節點的兩條**：③憑證範圍（跨 Run 使用短效授權、TTL 過期後使用皆須失敗）是 `SEC-009` T6，樹裡沒有測試斷言它；④P-02 常駐探針程式已落地，但從未在生產節點跑過——「探針存在」不是「連線嘗試被實際阻擋」。
- [ ] SEC-009 進行 Sandbox 逃逸、資源濫用與權限提升測試。（允收：`02` §6）**驗收程序已定案、測試未執行**：[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)第三部分的 10 個測項 T1～T10（逃逸 PoC、syscall fuzz、資源耗盡、`runsc` 相容性、網路外洩八子項、憑證範圍、清理失敗與遺留門檻、供應鏈稽核、Provider 契約、P-02 常駐探針）。分兩個 suite：Suite 1 可在一般 Linux runner 跑（gVisor `systrap` 平台不需巢狀虛擬化，待第一台節點實測確認）；Suite 2 需生產同規格節點。前置條件三條，缺一即判 `unknown` ＝ fail：①受測映像已發佈至 GHCR 且附 SBOM 與掃描 attestation（`SBX-011`）；②`infra/nodes/gvisor-baseline.txt` 已填實際版本；③`infra/egress/allowlist.yaml` 的 `tier: sandbox` 條目已填實際 `pinned_ip` 且不是控制平面節點。**通過判準**：46 項全 pass、0 項 unknown，任一 fail 或 unknown 即不得開放外部使用者提交 Skill 執行，無例外流程。證據放 `plans/mvp/m4/sec-009-acceptance/<日期>-<節點>/`，保存 ≥ 1 年。
- [ ] SEC-010 完成安全事件回應與緊急停用 Provider 流程。（允收：`02:SEC-010`）分級、通知路徑與遮罩失敗補救程序已寫成提案作為允收準則（P1／P2／P3 分級表、GitHub issue ＋ email、遮罩失敗 runbook）。已落地：一鍵停用流程本體（`GET /admin/dispatch`、`PUT`／`DELETE /admin/dispatch/halt`，掛 `RequireOperator`）、runbook [p1-dispatch-halt.md](../runbooks/p1-dispatch-halt.md)、P1 自動第一動作改派 `SEC-012`。**仍不勾（只有一件）**：通知路徑未接——核可的要求是每個 P1／P2 開帶 `sev/*` label 的 GitHub issue、P1 有非工作時間送得到的推播；`infra/observability/` 只有 Prometheus 規則，沒有任何程式會開 issue。單人團隊裡送不到人的最高級告警等於沒有告警，屬部署期（與 `RELEASE-006` 同因）。「清理長期失敗」依分級表屬 P2，不是一鍵停用的觸發條件。
- [ ] SEC-011 實作平台 operator 角色與跨 Workspace 下架權限。（`02:SEC-011` 追加小節）已落地：`anthropics/skills` 4 筆的授權受限展示（方案 C，`skills.access_restriction`）與 operator 身分／端點 `PUT`／`DELETE /admin/skills/{id}/restriction`（理由必填、與 audit 同交易；非 operator 一律 404）。operator 動作窮舉為三項（變更目錄項可見性、停用 Skill Version、白名單異動），不得讀私有資料、代發 Run 或改寫既有版本。**仍不勾（三項）**：①只落地「授權受限展示」，停用 Skill Version 與白名單異動未實作；②授予的稽核只到清單粒度，不到「誰在何時授予」；③`contracts/openapi/public.yaml` 尚未宣告這兩個路由。`apps/web` 不做管理 UI。測試見 `operator_integration_test.go` 與 `disc_integration_test.go`。
- [ ] SEC-012 實作 P1 安全事件的**自動第一動作**：偵測到 P1 判準即立即停止派送新 Run、drain 受影響節點、保留現場，不等人接告警。（允收：`02:SEC-010`）P1 判準與升級規則取自 `02:SEC-010` 分級表；X-04 的暫停機制與 P1 停止派送是同一個開關的兩個觸發者，共用同一份狀態（`dispatch_halts`）與同一條解除路徑，解除一律人工。五條判準裡自動接上三條：`TraceMaskingStopped`（含 `for`，省掉會在低流量下誤觸並把平台自己停掉）、Reconciler 停擺、P-02 探針；另有遮罩 canary。**不勾**：①逃逸疑慮是人的判斷，②逃逸類 CVE 揭露的訊號到不了生產資料庫，兩者維持人工宣告；且 P-02 探針從未在生產節點跑過。
- [x] SEC-013 **OWASP Top 10 for LLM（2025）對照與注入攻擊集**。對照表 [m0/owasp-llm-top10-mapping.md](mvp/m0/owasp-llm-top10-mapping.md)、威脅模型 [§2.10 A10](mvp/m0/threat-model-and-sandbox-baseline.md)；攻擊集、提示層圍欄、投毒題、會話遮罩與反證測試已落地，注入紅線由 Go 守門重放在 CI 判（見 `02` SEC-013）；LLM03 模型釘版與 LLM10 平台級煞車依 [`05` R-51](05-pending-rulings.md)。

## 17. 品質保證與受邀制部署（M4）

> `QA-001`～`009` 證據見 [m4/audit.md](mvp/m4/audit.md)。`BETA-001`～`005` 是受邀制准入、漏斗事件與回饋管道的軟體工作項。現況：QA 已勾選；部署期安全驗收見 [`04`](04-backlog-and-handoffs.md)。Bounded Context 邊界規則見 [Platform Bounded Context 與 Context Map](../adr/README.md#platform-bounded-context-與-context-map)與 [Query 與寫入所有權](../adr/README.md#query-與寫入所有權)。

- [x] QA-001 建立核心旅程端到端測試。
- [x] QA-002 建立 Agent Skills 規格驗證測試資料集。
- [x] QA-003 建立正常、失敗、逾時、取消與清理 Run 測試。
- [x] QA-004 建立 Dataset 與 Secrets 權限測試（MCP、Local Runner 部分隨後 MVP 啟動）。
- [x] QA-005 建立 Trace 完整性與敏感資訊遮罩測試。
- [x] QA-006 建立評估可解釋性與改善版本不可變測試。
- [x] QA-007 建立打包、License、來源及 Secrets 排除測試。
- [x] QA-008 完成主要瀏覽器與目標作業系統測試。
- [x] QA-009 完成鍵盤操作、文字標籤與色彩以外狀態提示檢查。
- [x] BETA-001 受邀制准入。（[身分、Workspace、准入與額度](../adr/README.md#身分workspace准入與額度)決策 1）`RequireInvited` 只掛在 Fork、建 Run、下載內容三條路由，未受邀回 403 ＋ 說明 ＋ 指向 `POST /feedback`（刻意不是 404）；`BETA_ALLOWLIST` 空＝閘門關閉；`beta.roster` 寫不成則誰都進不來。名單由部署設定帶入，改動後重啟生效。
- [ ] BETA-002 量測搜尋到詳情、詳情到試跑、試跑到下載的漏斗。依賴 `O11Y-004`。事件與寫入已有，缺：跨表漏斗查詢不存在（`01` §11.2 的七段有五段要從既有領域表拼出）。`ANALYTICS_RETENTION` 已定值（`02` §4.8）。精度限制須在量之前寫進報表（`02:O11Y-004` 最後一條）：前兩段以 session 為單位，百分比讀作量級。
- [x] BETA-003 蒐集評估報告與改善建議的質性回饋。管道：逐次評估回饋與全站頁尾 `FeedbackEntry.tsx`，證據 `feedback.test.tsx`；程序見 [beta-design.md](mvp/m4/beta-design.md)。
- [x] BETA-004 記錄阻斷首次成功旅程的問題。回報種類 `blocking_issue`（`POST /feedback`），頁面路徑不帶 query、可帶 run id；判定是「使用者在該段停下且沒有自行繞過」，不能從一次造訪或沒有後續事件推定。`session_started` 與 `sh_analytics` cookie 為預備資料，目前沒有自動消費端；回報沒有分析 session 欄位，是否新增回報關聯由丙-78 承接隱私決策。
- [x] BETA-005 回報需求訊號。回報種類 `need_signal`（與 `BETA-003` 共用同一個表單與 `POST /feedback`），供 MVP 範圍與優先級複審取用。

## 18. MVP 發佈檢查（M4）

> **`RELEASE-*` 的不勾理由逐項寫在各列。** 逐項的誰做什麼驗什麼與執行順序見 [m4/release-checklist.md](mvp/m4/release-checklist.md)；**勾選狀態的唯一事實來源仍是本節與 [04](04-backlog-and-handoffs.md)**。
>
> **共同阻擋**（不逐項重複）：真實 Linux 節點上的 `SEC-009`／`SBX-002`／`SBX-005`／`SBX-007` 驗收。

- [ ] RELEASE-001 所有 MVP 必要需求都有對應測試與結果。（不勾：[需求 ID × 測試對照表](requirement-test-matrix.md)已存在並逐列對帳，但表上 `GEN-013` 未實作、`NFR-004`／`NFR-008`／`SEC-009` 待真機、`SEC-001`／`CONTENT-005` 待真人，標「部分」的列只有部分準則被證明。）
- [ ] RELEASE-002 完整核心旅程通過端到端驗證。（不勾，只剩部署那一半：`TestTheCoreJourneyRunsFromIntentSearchToADownloadedPackage` 已走完搜尋到下載（`QA-001`），唯一沒被 HTTP 走過的接縫是「Run 的真實 trace 自動產生評語」；剩下的是真機部署上把核心旅程走一次（`02` §7 DoD 第 1 條）。）
- [ ] RELEASE-003 精選 Skill 內容、來源、License 與驗證狀態完成檢查。`CONTENT-004` 已成立；仍須在部署環境確認至少一個 `documents` 類精選 Skill 可下載。（允收見 [m4/release-checklist.md](mvp/m4/release-checklist.md)）
- [ ] RELEASE-004 Sandbox 與 Secrets 安全檢查完成（MCP、Local Runner 隨後 MVP 啟動時補檢）。（不勾：`SEC-002` 仍未勾，`SEC-009` 十個測項沒有一個被記為通過；T1、T2、T8 的映像半有跑過，證據在 [`m4/sec-009-acceptance/`](mvp/m4/sec-009-acceptance/)，判定表逐列寫有沒有證據，不是 pass／fail。無例外流程，基線 46 項。）
- [ ] RELEASE-005 資料保存、使用者刪除與稽核流程通過驗證。（不勾：稽核（`CORE-008`）、刪除（`CORE-007`）與保存期限值都已到位，缺的是 `SEC-006` 本身。）
- [ ] RELEASE-006 Provider 故障、Run 逾時與清理失敗有可操作處理方式。（不勾：機制與測試面完整（`QA-003`、`SEC-012` 停派送開關、`O11Y-002`／`003`），runbook 與 Alertmanager 設定也在 repo（見[控制平面 runbook](../runbooks/control-plane.md)）；缺的是 `SKILLHUB_ALERT_EMAIL` 與 SMTP 設定的值與一台部署好的控制平面。silence 政策與 Grafana dashboard 未做。）
- [x] RELEASE-007 使用者可理解執行權限、評估依據與相容性限制。（權限見 `TEST-008`／`009`／`011`，相容性見[打包、授權溯源與散布](../adr/README.md#打包授權溯源與散布)三層；評估依據：`artifact` 型引用只得 `not_checked`，帶 `evidence_required` 的條目被降成 `undetermined`，畫面標「未回驗引文」。）
- [x] RELEASE-008 下載套件可安裝且不包含受保護資料。（後半由 `PACK-004` 成立；前半：每個 target 的套件平台能收回、同輸入兩次得同一內容雜湊、授權作者溯源三檔都在；`claude-code` 本機安裝由 H-9 完成。）
- [ ] RELEASE-010 已知限制與下一階段範圍完成記錄。（不勾：已知限制的素材已齊備——[m4/audit.md](mvp/m4/audit.md) 的不勾清單、[`04`](04-backlog-and-handoffs.md) 的殘項、各 ADR 的待決策章節——缺的是收斂成一份對外限制清單。）

## 19. Skill 生成與互動創作（M5）

**目前範圍：單次生成基礎已完成；互動創作已接線，完整允收證據待收齊。** 契約見 `public.yaml` 的 `/creation-sessions`；曝光開關只依 `01` §10.2。

> 依據[從描述生成 Skill](../adr/README.md#從描述生成-skill)，允收準則見 [`02` §4.9](02-specifications-and-acceptance-criteria.md)。本節**不在 MVP 完成度計算內**（同 §12 後 MVP 的收納方式）；`PACK-011`、`EVAL-014` 兩個跨里程碑項夾在其中，不計入本節勾選數。
>
> `GEN-001`～`011` 已獲開工授權；曝光開關見 `01` §10.2。
>
> `GEN-008` 的生成入口由 `GENERATE_SKILL_EXPOSED` 控制，旗標預設關閉。
>
> 生成物一旦寫成版本，`SKILL-002`／`SKILL-003`／`WS-*`／`TEST-*`／`RUN-*`／`EVAL-*`／`PACK-*` 對它一體適用；本節只列「生成那一步」新增的東西。

- [x] GEN-001 在 `contracts/openapi/llm-internal.yaml` 定義 `POST /v1/generate-skill`。
- [x] GEN-002 在 `apps/llm` 實作該端點。
- [x] GEN-003 在 Go 側實作生成流程：呼叫 → 打包成 zip → 走 admission 的同一條驗證路徑寫版本，任一阻擋錯誤即整組拒絕、不建版本；重試恰好一次、同 prompt 同模型；平台不修改模型交出來的位元組；截斷（`finish_reason == "length"`）是另一個失敗類別，不套用重試；不引入 agent framework。（允收：`02:GEN-003`；[從描述生成 Skill](../adr/README.md#從描述生成-skill)決策 1、2）對外 HTTP 端點與 UI 在 `GEN-008`，配額強制點在 `GEN-004`。
- [x] GEN-004 生成前的成本預估與配額強制點：額度不足時在呼叫模型之前拒絕；以「一次生成」為單位扣抵、失敗不扣、與 Run 額度分開計數。（允收：`02:GEN-001`）
- [x] GEN-005 `skills.redistribution` 新增第五個值 `generated`。
- [x] GEN-006 生成物的來源紀錄與呈現：保存任務描述原文、生成時間、提示詞版本與模型識別，詳情頁顯示為「由平台依你的任務描述生成」；不得顯示為未知來源。（允收：`02:GEN-002` 第 1 條）
- [x] GEN-007 生成物不進公開目錄也不進搜尋索引（包括生成者自己搜尋），工作區 Skill 列表是唯一入口；以生成物關鍵字搜尋斷言搜不到的反證測試守住。（允收：`02:GEN-002` 第 5 條）
- [x] PACK-011 打包**之前**告訴使用者這包東西會保存多久。
- [x] PACK-012 產出的套件上限與匯入上限解耦。
- [ ] PACK-013 把平台對這個 Skill 的理解交給下游。內容：(b) `skillhub-manifest.json` 加 `understanding` 區塊（摘要、任務範例句、生成時間、提示詞版本）；(c) `INSTALL.md` 加一句「這個 Skill 適合的任務」。兩處都標明是平台生成的、不是作者寫的（詞彙照[設計系統、信任訊號與畫面用語](../adr/README.md#設計系統信任訊號與畫面用語)），且不得進 frontmatter（[打包、授權溯源與散布](../adr/README.md#打包授權溯源與散布)／PDM-008，見 [`05` R-28](05-pending-rulings.md)）。允收：`02:PACK-001`、`02:GEN-004` 的同一條紀律。
- [x] EVAL-014 重評時區分「Artifact 已過期」與「Artifact 從未被記錄」。
- [x] EVAL-015 判定失敗的評估整列凍結：不可變 trigger 涵蓋 `completed` 與 `failed` 兩種終態，放行欄位不變（`02:EVAL-001`）。
- [x] GEN-008 UI（**受曝光旗標保護，預設為關**）：無結果狀態的生成入口、生成中的進行中狀態、失敗時的兩條出路、詳情與列表上「沒有經過任何人工檢視、沒有任何試跑證據」的說明；**首頁不提供與搜尋對等的生成入口**。（允收：`02:GEN-004`）
- [x] GEN-009 生成品質基線：第一次就通過 `skillpkg.Validate` 的比率、被擋下來的錯誤分布、第一次試跑後的評估判定分布、人看了會不會留著。結果見 [m5/report-generate-baseline.md](mvp/m5/report-generate-baseline.md)。
- [x] GEN-010 資料保存政策補上生成這一類資料：任務描述原文的保存期限與刪除行為。（任務描述是使用者主動提交的自由文字，與 `O11Y-004` 分析事件「不記查詢原文」是兩件事。）（允收：`02:GEN-002`、`SEC-006`）
- [x] GEN-011 生成物可作為 `WS-001` Fork 的來源，Fork 後的版本逐字繼承 `redistribution = generated`（依[從描述生成 Skill](../adr/README.md#從描述生成-skill)）；不寫阻擋規則，繼承失效會把下載鎖回去而沒有症狀，所以要有一支具名測試。（允收：`02:GEN-002`）

- [x] GEN-012 契約與資料層：public／internal 兩份 OpenAPI schema 加 `diagram` 與 `reference_skill_ids`；`skill_sources.generation_inputs jsonb`（nullable）；三個 one-number 常數（`generateMaxDiagramBytes` 4000000、`generateMaxReferences` 3、`generateMaxReferenceChars` 20000）被 `devctl automation-check` 機械比對。（允收：`02:GEN-005`、`GEN-006`）
- [x] GEN-013 Go：`GenerateInput` 收三種可選欄位（至少一個 `task_description`／`diagram`）、`diagram` 驗證（400）、參考 Skill 的 scope／takedown／`access_restriction`／`redistribution=blocked` 拒絕規則（單一錯誤形狀 422，不指名 id 也不說原因，理由在 `02:GEN-006`）、`generation_inputs` provenance 只在使用時寫入且圖片位元組不落地。（允收：`02:GEN-005`、`GEN-006`；依據[從描述生成 Skill](../adr/README.md#從描述生成-skill)）
- [x] GEN-014。
- [x] GEN-015。

### 19.1 互動式創作（已接線，完整允收待收齊）

依賴順序：GEN-016 先定契約與 Go 資料 owner，並在建立新 package 前完成 context map 登記；GEN-017～020 接會話與 UI，GEN-021～022 接驗證及精確保存，GEN-023 收齊跨流程測量。預算／刪除機制與各 producer 同批落地。

- [ ] GEN-016 設計會話契約與 Go／Postgres 版本化快照、事件、CAS、outbox、idempotency。（對應 `02:GEN-007`、`GEN-011`；依[互動創作](../adr/README.md#互動創作)）
- [ ] GEN-017 實作 LangGraph 固定 workflow 與有界 ReAct 編排，從 Go 快照重建每個 Job。（對應 `02:GEN-007`、`GEN-011`）
- [ ] GEN-018 實作澄清、已確認 brief／驗收條件與草稿 revision 流程。（對應 `02:GEN-007`、`GEN-009`）
- [ ] GEN-019 實作流程圖理解確認、結構化結果與指紋保存／重新上傳語意。（對應 `02:GEN-008`）
- [ ] GEN-020 實作 scoped Catalog 參考檢索、缺席呈現、明確確認與 Web 會話 UI。（對應 `02:GEN-008`、`GEN-011`；依 GEN-016／019）
- [ ] GEN-021 串接 Go 驗證與經授權的私有候選試跑，回傳可修訂回饋。（對應 `02:GEN-009`、`GEN-012`）
- [ ] GEN-022 實作 revision／雜湊綁定的最終保存、取消恢復與重送冪等。（對應 `02:GEN-010`、`GEN-011`）
- [ ] GEN-023 完成會話預算、費用揭露、工具提權確認、帳號刪除／共享 write fence 的跨流程驗收與上線前量測。（對應 `02:GEN-011`、`GEN-012`；依 GEN-016～022）

**目前狀態：15 項已勾、13 項 ◐**（含 §19.2 的五項 GEN）。Python LangGraph、Go 會話／Worker／候選保存與 Web 三入口已接線；免費證據見 [開發手冊](../development/interactive-creation.md)。GEN-016～023 仍待完整允收證據，M5 曝光與付費實測另行核准。各項完成需同時提交對應 `02` Given／When／Then 的成功與拒絕證據；GEN-016／022／023 須驗證重啟、過期確認、重複工具結果、預算耗盡與刪除競態，GEN-018～021 須覆蓋三種輸入的使用者更正與草稿比較；mock、真實模型及人類採用結果分開列示。

### 19.2 補 Context 與能力評估集

依賴順序：先有可信的尺（EVAL-016～018），再加能力（GEN-024～027），最後補監控（GEN-028）；每一步都用同一份評估集逐題配對比較。依據見[互動創作](../adr/README.md#互動創作)、[評估判定與 Judge 信任邊界](../adr/README.md#評估判定與-judge-信任邊界)、[Run 編排與非同步工作流程](../adr/README.md#run-編排與非同步工作流程)。

- [ ] EVAL-016 評審校準：以人工盲標樣本量評審設定的兩邊一致率，兩邊都達 0.85 才採信；未達就先修評審。（對應 `02:EVAL-014`）
- [ ] EVAL-017 能力評估集第一版：從已確認的失敗寫成任務，附參考解答、正確的補資訊方式、可客觀檢查的條件與只給模擬使用者的事實；同一種行為有正反兩面；分能力層與回歸層；條件寫死「不反問」的舊固定考題停用。（對應 `02:EVAL-014`）
- [x] EVAL-018 量測工具：模擬使用者走完追問的多輪、程式先判、每題多次並報每次都成功的比例、兩版逐題配對加信賴區間，以及不載入 Skill 的對照。（對應 `02:EVAL-014`）
- [x] EVAL-020 評估批次的畫面：從版本頁或測試題清單開批次（選題、每題次數、是否加對照，送出前寫明試跑數），結果頁列兩邊通過率與信賴區間、逐題逐次結果連到各次 Run，暫停時說明原因並可繼續，也能與同一 Skill 的另一批次逐題配對比較。（對應 `02:EVAL-014`）
- [x] EVAL-021 從評估批次找改進：勾選開發題、其餘留著檢查，模型只讀開發題失敗的試跑提出建議；接受的建議建立新版本並記下來源，再只用留下的題目重跑並與原批次逐題比較。（對應 `02:EVAL-002`）
- [ ] GEN-024 Run 以一組問題結束與接續 Run：執行端提問工具、Run 結果種類與問題、回答後建立指向原 Run 的新 Run、輪數上限放營運後台、評估照常觸發、畫面可作答。（對應 `02:GEN-014`）已落地，但執行端提問工具要等新的執行映像成為預設。
- [ ] GEN-025 執行時的搜尋工具：經模型閘道的搜尋端點、Skill 以 `compatibility` 宣告、試跑前權限摘要列出、查詢與來源與費用進 Trace。**費用的部分證據**：閘道已回報的任一呼叫缺少金額時，整場 Run 不以其他呼叫的金額提早結清，也不以未扣齊的費用核發改派預算；明確零元與無呼叫紀錄保持可區分。費用補齊後沿既有清理重讀並僅扣一次，已有 PostgreSQL 回歸驗證。閘道簽發器已有固定搜尋別名、金鑰與團隊的明確授權、原生搜尋攔截與實際釘選映像的免費協定驗證，見[執行時搜尋](../development/runtime-web-search.md)；Skill 的明確宣告已接進試跑權限摘要、確認紀錄及不可變 Run 政策；舊政策與不載入 Skill 的對照不補授權，平台與 Sandbox 只接受宣告支援的相符 runtime。Sandbox 已從實際映像或受信任 runner 讀取能力，在新搜尋派工前複查；Docker 使用已核對的映像 ID，同一請求重送不依賴新的能力讀取。單次生成與互動創作已提示僅為具體的執行時公開事實需求宣告搜尋，不從參考或一般補 Context 清單推定；宣告經 Python、Go、套件與不可變版本保留，已有免費跨語言驗證。runtime 搜尋工具與完整 Trace 尚待交付與驗收。（對應 `02:GEN-014`）
- [ ] GEN-026 創作端補 Context：起草前的知識缺口檢查、規則與資料收進 `references/`／`assets/`、計算進 `scripts/`、本文教執行端分類補缺口；移除「不反問」的提示與刁難題產生器；每份 Skill 隨附正反兩面的評估案例。**部分實作**：提示已移除強制單次澄清與自行套用費率；review 遇到必要規則缺口先回問、不重寫草稿；評估案例提示涵蓋缺資訊及資訊完整兩面，確認畫面列出全部輸入與條件。案例生成器已有兩種分類的結構檢查，Go 已保存內部分類，在確認、接納草稿與新候選前檢查兩種類別及有效且不同的輸入；缺少分類的舊會話也先補齊再確認，任一案例寫入失敗會回滾候選。起草前來源盤點已有內部結構與來源／檔案核對，缺來源先補問、舊草稿保存前重查；盤點完整性、規則及案例語意正確性與真模型品質仍待完成，見[創作手冊](../development/interactive-creation.md)。（對應 `02:GEN-013`）
- [ ] GEN-027 模型等級：在評估集上先量最強模型的上限，再量降一級的差距，依結果定創作與執行的模型。（對應 `02:GEN-012`、`GEN-013`）
- [ ] GEN-028 監控：追問率、搜尋次數、接續鏈長度、每場費用、評審與人工的分歧率；創作流程的追蹤接進既有 Trace；定期抽樣給人複核。**部分實作**：Run owner 已觀察最近 24 小時建立的初始 Run，提供鏈數、接續輪數與最長輪數，包含未結束與評估用途且不重複計中間節點；失敗時撤下舊數字；Creation owner 已觀察最近 24 小時建立且未到期的會話，區分已知、待結算與未知的數量，只提供已知組費用，不將未知或預留額當支出。其他監控與人工證據仍待完成，見[創作手冊](../development/interactive-creation.md)。（對應 `02:GEN-012`、`EVAL-014`）

EVAL-018 的工具都已落地（多次試跑、逐題配對與 95% 信賴區間、模擬使用者、不載入 Skill 的對照、程式先判的條件種類）；用它跑出的量測數字還沒有。其餘尚未開始。

## 20. 受限環境下的可攜執行（M6，**已收束：完成 10 項、撤回 2 項、剩 0 項**）

> 依據[淨測試模式](../adr/README.md#淨測試模式)，允收準則見 [`02` §4.10](02-specifications-and-acceptance-criteria.md)（`PORT-001`～`010`），計畫與邊界見 [m6/README.md](mvp/m6/README.md)，前期量測見 [m6/report-inmemory-postgres.md](mvp/m6/report-inmemory-postgres.md)。本節**不在 MVP 完成度計算內**（`01` §7.3）。
>
> 此模式回應受限環境的 demo：機器只能執行白名單程式、不能安裝軟體，且外網僅保證模型供應商可達。
>
> **⛔ 一條邊界**：這個模式要自己在畫面上說出它不是什麼（`PORT-003`）——三條軸各一句：沙箱沒有隔離、物件儲存不驗 presigned URL、資料庫只有一條連線。它跑的是真的 Go 後端，授權、政策、狀態機與評估判定全部都在，要揭露的只有這三項。
>
> **⛔ 任何取代 PostgreSQL 的候選必須拒絕 `UPDATE skill_versions`**，以保留不可變性保證。

- [x] PORT-001 建立乾淨測試模式的資料庫承載（PGlite）。（允收：`02` §4.10）前期量測：42/42 乾淨套用，不可變性 trigger 擋下 UPDATE 與 DELETE；本項把一次性腳本變成可重複的承載，含版本釘選與 `devctl doctor` 對帳。
- [~] ~~PORT-002 SQL 抽取步驟~~ **已撤回**（依[淨測試模式](../adr/README.md#淨測試模式)）：瀏覽器對話的是真的本機後端，SQL 只有一個消費端。
- [x] PORT-003 淨測試模式的畫面揭露。（允收：`02` §4.10）以共用元件掛在所有適用畫面，不逐頁各寫一份；先例見 `apps/web/src/features/creation/components/GeneratedNotice.tsx`。
- [x] PORT-004 讓跳過出聲：報出跳過筆數與原因，並提供令跳過改為失敗的開關（CI 啟用）。（允收：`02` §4.10）任何讓畫面更綠卻沒有真的執行斷言的改動都比現狀更糟。
- [x] PORT-005 **啟動形式**。（依[淨測試模式](../adr/README.md#淨測試模式)；允收：`02` §4.10）以一個指令碼啟動；旗標未設時行為與今天完全相同且有測試在守；相依能離線帶上機器；啟動失敗要說出缺什麼。npm 與 Go 兩半的離線 bundle 各自在產出時自我驗證（npm 半 wipe `node_modules` 後 `--offline` 還原；Go 半以空 module cache 加無網路後備的 file proxy 建置三個模組）；`go.mod` 要求的工具鏈本身是一個 246 MB 的模組，離線機器沒有它在第一行程式前就死。前端已用真的 Chromium、零 cookie 驗證三句揭露全部出現。這一項解掉的是網路，不是白名單：Go 把未簽章執行檔丟進暫存目錄再執行仍是 environment-probe 的 Q2。交付形式曾假設 `file://` 全內嵌單檔，該形狀已被推翻；PGlite 的 WASM 在 `file://` 下能否載入未驗證。
- [~] ~~PORT-006 端點範圍表~~ **已撤回**（依[淨測試模式](../adr/README.md#淨測試模式)）：跑的是真的後端，端點就是端點。不受信任內容的執行仍然不行，由派送閘門強制（`PORT-010`）。
- [x] PORT-007 展示資料一律取自 repo 內可追溯的真實來源。（允收：`02` §4.10）不得為展示另行編造。
- [x] PORT-009 物件儲存的 in-process 承載，以及它不涵蓋什麼的明文記載。（允收：`02` §4.10）`TestInProcessDoesNotAuthorize` 以四條斷言（竄改簽章、拿掉簽章、過期 TTL、拿 GET 的票發 PUT）斷言這個承載不驗簽。旗標分支屬於[淨測試模式](../adr/README.md#淨測試模式)的合併入口，不在本項允收內。
- [x] PORT-010a 派送閘門改為白名單，並開出 `clean` 等級。（允收：`02` §4.10）
- [x] PORT-010b 乾淨模式的執行 Driver 本體。（允收：`02` §4.10 `PORT-010`）前期量測見 [m6/report-local-driver.md](mvp/m6/report-local-driver.md)：沒有值得加的相依，Job Object 可歸零孫行程。
- [x] PORT-010c 操作者具名放行一個未策展版本的開關。（允收：`02` §4.10 `PORT-010` 第 5 條的四條）
- [x] PORT-008 確認未引入第二份資料層。（允收：`02` §4.10）這是一條禁令而非交付物，勾選形式是一次逐項核對：沒有第二個實作 `db/gen` 查詢方法的型別、沒有第二套 schema 定義。

## 21. Credit 計價與消費控制（M5）

> 依據[Credit 計量與扣款](../adr/README.md#credit-計量與扣款)，允收準則見 [`02` §4.11](02-specifications-and-acceptance-criteria.md)（`CRED-001`～`009`）。Credit 的三道消費閘與生成入口的曝光旗標是兩件事，不互相取代；曝光開關見 `01` §10.2。
>
> 程式面已組裝：`cost_events`／`credit_accounts`／`credit_entries`／`cost_statistics` 四表、`creator/credit` 套件接進 `creator/creation` 的三個計費掛勾，`GET /me/credits`、`GET /me/credits/entries`、operator 授予端點與 Web 帳號頁已接線。尚缺的只有金流，見 [`04` 丙-185](04-backlog-and-handoffs.md)。各項勾選以對應 `02` 的 Given／When／Then 證據為準。

- [x] CRED-001 對 `credit.sql`／`cost.sql` 跑 `task gen:sql`，寫出 `credit.Store` 的真實 Postgres adapter，並在 `apiserver.NewApp`／`entrypoint/worker` 兩個組裝根建立 `credit.Service`。（對應 `02:CRED-001`）
- [x] CRED-002 把 `credit.Service` 接進 `creation.Service` 的 `CanStart`／`Reserve`／`Settle` 三個操作；組裝根須明確做 Workspace → User 的轉換，不得把 `WorkspaceID` 直接當 `userID`。（對應 `02:CRED-002`、`CRED-003`；依 CRED-001）
- [x] CRED-003 `contracts/openapi/public.yaml` 補 `GET /me/credits` 與 operator 授予端點，`router.go` 掛上兩個 handler。（對應 `02:CRED-004`、`CRED-007`）
- [x] CRED-004 註冊 `credit.RecomputeWorker` 為每日 periodic job；互動創作會話終結時寫入一列成本摘要餵給滾動窗統計。（對應 `02:CRED-006`；依 CRED-001）
- [x] CRED-005 `catalog`、`eval`、`ingest` 三個 context 各自呼叫 `credit.RecordCost`；MVP 期間只寫 `cost_events` 餵統計，不對使用者扣點。（對應 `02:CRED-005`；依 CRED-001）
- [x] CRED-006 `cmd/maintenance` 帳號刪除步驟新增 `credit.PurgeUser`，並補上 `PurgeExpiredCostEvents`／`PurgeExpiredCreditEntries` 的保存掃描排程。（對應 `02:CRED-008`；依 CRED-001）
- [x] CRED-007 `apps/platform/.golangci.yml` 補 `creator/credit` 的 depguard 規則。（依 context map；鐵律 7）
- [x] CRED-008 對真後端跑一次端到端驗收（開始前拒絕、每步負債下限、餘額顯示、operator 授予），並把面額、加成、保守常數、滾動窗長度的最終值回填部署設定。（對應 `02:CRED-002`、`CRED-004`；依 CRED-001～003）
- [x] CRED-009 試跑扣點（[`05` R-74](05-pending-rulings.md)）：建立 Run 時以閘道上界做開始前檢查，清理時依閘道實付結算、以 run id 冪等；讀不到花費只記不扣。（對應 `02:CRED-003`；依 CRED-001、CRED-002）
- [x] CRED-010 使用者花費明細（[`05` R-86](05-pending-rulings.md)）：`GET /me/credits/entries` 游標分頁，不含美金；帳號頁列出餘額與明細。（對應 `02:CRED-009`；依 CRED-001）

**目前狀態：10 項全勾。** 依 AGENTS.md 鐵律 9，每條新規則要留一次「把修法還原、對應測試變紅、改回」的證據。

## 22. 營運後台（OPS）

> 依[營運後台](../adr/README.md#營運後台)（[`05` R-77](05-pending-rulings.md)），允收準則見 [`02` §4.12](02-specifications-and-acceptance-criteria.md)。後台不是新的 Bounded Context：每項工作落在擁有該事實的 context。

- [x] OPS-001 契約 `GET /me` 加 `operator`；`apps/web` 新增 `/admin/*`（非 operator 看到「這一頁現在不存在」）。（對應 `02:OPS-001`）
- [x] OPS-002 以 email 找帳號的端點（`identity`），同一交易寫 audit；前端帳號頁。（對應 `02:OPS-002`）
- [x] OPS-003 點數餘額與分錄的端點（`credit`），同一交易寫 audit；前端帳號頁顯示並授予。（對應 `02:OPS-003`；依 OPS-002）
- [x] OPS-004 Skill 治理查詢端點；前端治理頁接三個既有動作。（對應 `02:OPS-004`）
- [x] OPS-005 名冊唯讀端點（`identity`）；前端派送煞車頁與名冊頁。（對應 `02:OPS-005`）
- [x] OPS-006 operator 動作紀錄端點（`audit` 的 query）與前端頁。（對應 `02:OPS-006`；第二批）
- [x] OPS-007 成本統計端點（`credit`）與前端頁。（對應 `02:OPS-007`；第二批）
- [x] OPS-008 每一條新 `/admin/...` 端點列入 `authz_matrix_integration_test.go`；新 query 登記在 `db/query-owners.yaml`，不加 `allow:` 例外。（依[Platform Bounded Context 與 Context Map](../adr/README.md#platform-bounded-context-與-context-map)、[Query 與寫入所有權](../adr/README.md#query-與寫入所有權)；鐵律 7、8）
- [x] OPS-009 營運趨勢圖：`apps/web` 新增 `chart.js` 依賴（[營運後台](../adr/README.md#營運後台)，§4.8 具名例外）與 `/admin/trends`；四條每日彙總端點逐條 `RequireOperator` 並列入 authz 矩陣。（對應 `02:OPS-008`；第三批）
- [x] OPS-010 模型呼叫逾時：契約六個 request schema 加 `timeout_seconds` 並由 `apps/llm` 取 `min()`；`model_call_budgets` 與 `foundation/integration/modelbudget`；三條 `RequireOperator` 端點（理由必填、與 audit 同交易）；`/admin/model-budgets`。（對應 `02:OPS-009`；[`05` R-84](05-pending-rulings.md)；第四批）
- [x] OPS-011 漏斗趨勢圖（[`05` R-78](05-pending-rulings.md)）：`GET /admin/trends/funnel`（`RequireOperator`、列入 authz 矩陣）；依帳號排行不做。（對應 `02:OPS-008`）
- [x] OPS-019 從搜尋到下載：`GET /admin/trends/journeys`，以工作階段為單位算每日與整段期間的搜尋、24 小時內下載、10 分鐘內下載與中位分鐘數；兩個窗是 `analytics` 的具名常數。（對應 `02:OPS-008`）

## 23. 測試的容器依賴

> 目標是讓 `apps/sandbox` 的測試不必有容器 daemon 也跑得完整，**但隔離證明留在 gVisor**：判準——這條測試跑在完全沒有隔離的後端上，還在測同一件事嗎？是，就是驅動契約；會變得空洞或誤導，就是隔離證明，不准搬。

- [x] SBX-014 驅動契約寫一次、每個後端各跑一次：`internal/drivertest` 的 `Subject` 只提供各後端不同的部分；`localdrv` 永遠跑，`dockerdrv` 有 daemon 才跑。搬進契約的測試必須從原檔刪掉。
- [x] SBX-015 CI 有一條沒有容器執行期可用的工作（`sandbox-nodocker`），新長出來的 daemon 依賴在那裡是紅的，不是靜默跳過；`SKILLHUB_REQUIRE_DOCKER=1` 守相反方向。
- [x] SBX-016 Linux 的 `localdrv` 以 cgroup v2 強制記憶體與行程數上限；能力是探測出來的不是宣告的，取得不到可寫的委派子樹就回報 false。`SKILLHUB_REQUIRE_CGROUP=1` 讓「環境不支援」由跳過變成失敗。
- [x] SBX-017 CI 上的上限檢查是閘門而非探測：`tools/ci/with-delegated-cgroup.sh` 以 sudo 補上 cgroup 委派，exec 之後全部非 root。

## 24. 發佈與組合散布（M7，後 MVP）

> 依[發佈、發佈者與組合散布](../adr/README.md#發佈發佈者與組合散布)（[`05` R-92～94](05-pending-rulings.md)），允收準則見 [`02` §4.13](02-specifications-and-acceptance-criteria.md)。發佈者、發佈物、Bundle 與曝光審核屬於新的 Bounded Context（該 ADR 決策 16），先在 Domain Memory 登記再建目錄。

- [x] PACK-014 登記新的 Bounded Context `publishing` 與它唯一的跨 context import（向 Identity 取 Workspace Scope）的 dependency policy，同批改 depguard；Skill 擁有者的版本與治理事實、列鎖由組合根注入。（依鐵律 7）
- [x] PACK-015 發佈者：資料表、註冊與讀取端點、名稱規則與保留字（沿用 Agent Skill 的 `name` 規則同一份實作）。（對應 `02:PACK-003`）
- [x] PACK-016 發佈與 Release：發佈、再發佈、撤回端點，散布閘與作者聲明，公開位址的匿名讀取與治理事實的即時核對；帳號頁發佈者註冊、Skill 頁發佈入口與 `/p/{發佈者}/{名稱}` 公開頁。（對應 `02:PACK-004`）
- [x] PACK-017 取得：登入後下載發佈物、下載記在取得者工作區、未受邀者的部署設定（預設關）。（對應 `02:PACK-006`）
- [x] PACK-018 Bundle：資料表與不可變守衛、建立端點與驗證、Plugin zip 匯出、信任取最壞；發佈 Bundle 與公開頁上的成員變更。（對應 `02:PACK-005`）
- [x] DISC-013 曝光審核：審核紀錄、營運者的清單／快照／核准／撤銷端點與後台頁，搜尋、目錄瀏覽、分類數量納入曝光中的發佈物，公開讀取同一次核對資格。（對應 `02:DISC-007`）

## 25. 非功能性需求補強

> 目標是讓 `02` 第 5 節每條 NFR 都有退化時會變紅的測試或機器檢查。全域容量與公平見 [`05`](05-pending-rulings.md) R-97；尚未定值的保存有效窗口見 R-99；平台花費的總額規則見 `02:CRED-010`。

**先做：漏洞與寫了沒人守的**

- [x] HARDEN-001 限流器的每個用戶端計量桶要會過期：閒置滿一個補滿週期的桶在下一次掃描時被移除。（`02:NFR-001` 第 5 條）
- [x] HARDEN-002 正式環境姿態（`APP_URL` 為 https）下 `RATE_LIMIT=off` 拒絕啟動；本機開發仍只發警告。（`02:NFR-001` 第 5 條）
- [x] HARDEN-003 稽核事件「權限確認」「刪除 Test Case」「刪除 Dataset」各有一條寫入被拿掉就變紅的測試，斷言行為者、Workspace 與附帶資料。（`02:NFR-001` 第 4 條）
- [x] HARDEN-004 Go 呼叫 Python 能力服務的每次請求都有期限：呼叫端沒給時 `llmclient` 套保底期限，給了就沿用。（`02:NFR-003`）
- [ ] HARDEN-005 平台的 log 改為結構化，並在出口套用與 Trace 同一個遮罩器；`apps/platform` 與 `sandboxd` 目前都沒有 log 遮罩層。（`02:NFR-002` 第 4 條、`02:NFR-005` 第 3 條）
- [ ] HARDEN-006 前端根層錯誤邊界：頁面元件拋出例外時顯示「重新整理／回目錄」，不是整頁空白；現況路由只設了 404 元件。（`02:NFR-007` 第 2 條）
- [ ] HARDEN-007 伺服器原文不得直接貼給使用者：後台寫入失敗（`features/admin/components/WriteFailure.tsx`）、創作過程、試跑被拒、發佈被拒、Test Case 變更失敗五處，比照生成頁「是中文句子才顯示，否則通用句加下一步」抽成共用函式。（`02:NFR-007` 第 2 條）
- [ ] HARDEN-008 資料保存政策頁說真話：`DataPolicy.page.tsx` 仍寫各類保存期限「仍在核定中」，但全部已定值；保存政策端點補回各類天數，頁面讀端點、不寫死。（`02:NFR-002` 第 1 條）
- [x] HARDEN-009 模型閘道的每日總額用盡時，使用者看到「今日額度已用完」，平台記一筆可告警的指標（`02:CRED-010`）。

**接著：量了沒人看、守的範圍太窄的**

- [ ] HARDEN-010 真的沙箱服務接進 Provider 契約測試。CI 目前只對假 Provider 跑 `TestProviderContract`，證明的是假的自洽。（`02:NFR-006` 第 3 條）
- [ ] HARDEN-011 Run 以外的佇列工作（評估、改善建議、索引增強）用盡重試後有指標與告警；現況其他工作靜默丟棄。（`02:NFR-003` 第 1 條）
- [ ] HARDEN-012 API 每條路由的回應時間分布，以及「建立 Run」p95 超過 3 秒的告警；現況沒有 HTTP 延遲指標。（`02:NFR-004` 第 2 條）
- [ ] HARDEN-013 Sandbox 從建立到可執行的時間、下載打包時間各有指標；現況前者只量到 HTTP 呼叫、後者沒有。（`02:NFR-004` 第 4 條）
- [ ] HARDEN-014 跨行程同一個請求識別碼：Go 傳給 Python 與沙箱，三邊 log 都印出；Python 能力服務 log 結構化並帶 `run_id`，並有自己的指標端點。（`02:NFR-005` 第 3 條）
- [ ] HARDEN-015 限流數值可由設定調整、依路由分開計量（現況搜尋與匯入共用一個桶），登入入口掛上限流。（`02:NFR-001` 第 5 條）
- [ ] HARDEN-016 一條 lint 禁止 `apps/platform` 的非測試程式引入 `os/exec` 與 `plugin`；第 1 條目前只靠「碰巧沒有」。（`02:NFR-001` 第 1 條）
- [ ] HARDEN-017 稽核覆蓋對照：每條寫入路由登記它寫的稽核事件或不需稽核的理由；新路由沒登記就紅。（`02:NFR-001` 第 4 條）
- [ ] HARDEN-018 三條可靠性測試：每個終止狀態 × 失敗類別都有使用者語言；同一個 outbox 事件投遞兩次只產生一次副作用；Provider 沒回報建立時間的沙箱仍會被判為孤兒。（`02:NFR-003` 第 2、3 條）
- [ ] HARDEN-019 Trace 與分析事件分割表的預設分區要有過期清理與「下一個分區不存在」告警；落進預設分區的列目前永不過期。（`02:NFR-002`）
- [ ] HARDEN-020 保存期限下界在服務啟動時檢查實際設定值，不合就拒絕啟動；`retention-floor` 只看得到 `.env.example`。（`02:NFR-002a`）
- [ ] HARDEN-021 表單欄位層級的驗證配對：有驗證的欄位帶 `aria-invalid` 與指向錯誤句的 `aria-describedby`，並加一條無障礙測試規則；全 app 目前只有 2 處。（`02:NFR-007` 第 4 條）
- [ ] HARDEN-022 Trace 上畫面 3 秒：量到畫面而不是只量到入庫，並改掉沙箱 2 秒收集＋前端 3 秒輪詢的結構性超標。（`02:NFR-004` 第 3 條）
- [x] HARDEN-024 資料庫的復原目標：還原演練對 4 小時 RTO 判定，超過就失敗並點名；完整備份保留 35 天，設定錯誤時拒絕執行；CI 備份演練確認超時會失敗、錯誤設定被拒、保留窗內的備份不被刪。（`02:NFR-003` 第 5～7 條）
- [x] HARDEN-025 物件儲存備份：`backup-objects` 每天把應用程式 bucket 複製到另一個位置、用只給它的金鑰；來源刪除的物件滿 35 天才從備份刪；每次確認完整並逐位元比對 20 個抽樣；設定不全或與來源同一個 bucket 時拒絕執行。（`02:NFR-003` 第 8 條）
- [ ] HARDEN-023 效能目標第一次實測並校準：搜尋與建立 Run 在真 PostgreSQL 與實際資料量下的 p50／p95，記下環境與日期，回填告警門檻；`02:NFR-004` 至今沒有實測數字。

## 26. 容量與高可用：同時在線 1000 人

> 目標：`02:NFR-008`。現況是一台控制平面、每個行程一份、沒有容量調校；依「不花錢就能改、且多開之前必須先改」到「要先裁定拓撲與費用」排序。每項的證據是測試或負載測試結果。

**先做：現在就會壞、或多開之前必須先改的**

- [x] SCALE-001 nginx 的請求體上限不低於 API 接受的最大請求，轉給 API 的讀取逾時長過請求內最長的模型呼叫；兩者都有測試直接比對。
- [x] SCALE-002 資料庫連線池明確設定（上限、閒置回收、取得連線的等待上限），API 與 Worker 各自可調；PostgreSQL 連線上限與共用記憶體依機器大小設定。Worker 不設等待上限，因為佇列記帳也走同一個連線池。
- [x] SCALE-003 API 伺服器的讀標頭、讀取、寫入、閒置逾時與標頭大小都有上限，寫入逾時長過最長的模型呼叫；創作串流自己解除寫入期限。
- [x] SCALE-004 創作串流由每個 API 行程的一個查詢迴圈看守，只有版本變了的串流才讀完整內容；每個 Workspace 與每個行程各有串流上限，超過回 429，前端退回定時讀取。
- [x] SCALE-005 佇列分流：試跑、模型工作、維護工作各自一條佇列與並行數；每一條送出工作的佇列都有 Worker 在服務，由測試對帳。
- [x] SCALE-006 「同一個 Workspace 同時只能生成一個」由資料庫租約保證：多份 API 互斥，持有者當掉後租約到期可被接手，使用者斷線也會釋放。
- [x] SCALE-007 限流：登入的使用者以帳號計、匿名以位址計，各路由分開計量，次數與突發量可由環境設定；計量桶存資料庫、多份 API 共用，資料庫暫時連不上時退回各行程自己計量而不是放行。
- [x] SCALE-008 搜尋的模型花費：同一個查詢的意圖分析、查詢向量與符合原因配對在每個 API 行程內快取一小時；命中時不呼叫模型、不記費用；失敗或無效的回答不快取；快取有容量上限。
- [x] SCALE-009 套件下載與資料集上傳改為串流，不再把整個檔案放進 API 行程記憶體；儲存服務不對外開放，所以不採用簽名網址轉址。
- [x] SCALE-010 每個已登入請求的身分查詢合併成一次：工作區隨登入狀態一起查出。
- [x] SCALE-011 Go 呼叫內部服務（能力服務、模型閘道管理端、沙箱提供者、創作 worker）共用一個連線池。能力服務維持單一行程；模型閘道維持單一 worker（沒有共用快取時多開 worker 等於放寬每把金鑰的速率與預算限制，要加 worker 先接共用快取）。
- [x] SCALE-012 前端輪詢：進階 Trace 在 Run 結束後停止輪詢，所有輪詢在分頁不可見時暫停。

**接著：量得到、排得了隊**

- [ ] SCALE-013 負載測試：可重複執行的腳本跑 `02:NFR-008` 的負載模型，輸出 p50／p95／p99 與錯誤率並保存；CI 跑縮小版守住「多開兩份 API 仍正確」。
- [x] SCALE-014 試跑超過執行容量時排隊：全域上限＝執行槽總數、畫面顯示前面還有幾個、每個 Workspace 的公平份額、佇列深度與等待時間告警（數值見 `05` R-97）。
- [x] SCALE-015 本機與部署組合可以把 API、Worker、能力服務各開 2 份，並有一條測試在 2 份時跑主要流程。
- [x] SCALE-016 每個容器的記憶體與 CPU 上限，一個服務吃光資源不會拖垮同機的資料庫。
- [x] SCALE-017 目錄與 Skill 詳情的 HTTP 快取標頭：目錄瀏覽器保留 30 秒並以 ETag 重新驗證；Skill 詳情、檔案與公開發行頁每次重新驗證，內容沒變時回 304。

**要先裁定：拓撲與費用**

- [ ] SCALE-018 控制平面多節點＋負載平衡器，任一節點故障時流量自動轉走（`05` R-100）。
- [ ] SCALE-019 PostgreSQL 主備與自動切換，資料最多遺失 5 分鐘、15 分鐘內恢復（`05` R-100）。
- [ ] SCALE-020 模型閘道每日總額與每個入口的花費上限依 1000 人重新試算（`05` R-96）。每個入口已是閘道上的一個團隊（`02:CRED-010`），缺的是依花費量測定每個團隊的上限；設了之後，試跑准入改扣自己團隊的剩餘，四個入口的拒絕句要說是「這項功能今天的額度」而不是平台總額。

## 27. 資料保存與平台 Agent

> 目標：`02:NFR-002b`、`02` §4.14（`OPS-010`～`013`）。架構見[資料保存、到期與封存](../adr/README.md#資料保存到期與封存)與[平台 Agent](../adr/README.md#平台-agent)。依「不需要模型就有用」到「需要 Agent 基座」排序；封存本身等報表預測越線才做。

**先做：確定性的事實與宣告**

- [x] RETAIN-001 Trace 落在 default 分割、早於最舊保留月份的列在每月輪替時刪除，期限對每一列成立。（`02:NFR-002b` 第 2 條）
- [x] RETAIN-002 `db/query-owners.yaml` 為每張表宣告處置（到期刪除、隨擁有者刪除、永久保留、永久保留可封存、工作暫存），`automation-check` 對帳缺漏與多餘。（`02:NFR-002b` 第 1 條）
- [x] OPS-012 `maintenance report`：表大小與成長、還原預算越線預測、排程維運工作上次成功時間與逾期倍數；越線與排程逾時有告警指標；各工作週期與排程檔由 `automation-check` 對帳。（對應 `02:OPS-010`）

**接著：Agent 基座**

- [x] OPS-013 登記新的 Bounded Context `operations`，同批改 depguard（它不 import 任何 context，營運者身分由組合根注入）；Agent 定義寫在程式、Worker 啟動時登記且預設停用；執行紀錄；單一與全域停用在下一步之前生效，營運者 API 與稽核。（對應 `02:OPS-011`）
- [x] OPS-014 稽核紀錄的行為者分人、Agent、系統：稽核多一欄指向 Agent 登記，資料庫保證人與 Agent 最多一個；營運者動作紀錄的 API 與後台頁分辨三者。（對應 `02:OPS-011`）
- [x] OPS-015 通用 Agent 迴圈：能力服務的「下一步」端點（回一個工具意圖或最終結果，工具結果以資料圍欄包住），Go 驅動迴圈、只提供定義允許的工具、每步前檢查停用與煞車、記錄每一步；步數、token、時間上限到即「未完成」；每次執行一把限額閘道金鑰，花費記成本事件、不扣點。（對應 `02:OPS-011`）
- [x] OPS-016 維運日報 Agent：每一項是「正常」或「需要注意」並附根據的事實，引用是指進工具回傳的 JSON Pointer，Go 在完成前核對每個引用都存在，否則執行以「失敗」結束並保留結果；Worker 每天固定時刻排一次；固定考題是一份事實快照與一組日報，CI 以測試替身跑；`/admin/agents` 顯示日報、啟停與煞車、執行紀錄。（對應 `02:OPS-012`）
- [x] OPS-018 日報的待辦收件匣：需要注意的項目在完成執行的同一交易記成待辦，以共用引用併入既有的一列，回報不再提到即「已自行恢復」、再出現則重新打開、被忽略的維持忽略；營運者接手、解決、忽略、重新打開，理由必填，轉移由 Go 決定並寫進經過與稽核。（對應 `02:OPS-012`）
- [x] OPS-017 提案與核准：動作登錄表（三級）、提案狀態機、後台核准佇列、每次轉移寫稽核。第一批動作是「立刻補跑」九個維運工作，預覽是各擁有者以與工作相同的條件算出的筆數；核准後由維運程序每五分鐘以清除角色執行，結果回寫提案。（對應 `02:OPS-013`）

**等報表說需要：封存**

- [ ] RETAIN-003 Run 一族與評估一族的封存：依月份與 Workspace 匯出、讀回比對、清單與刪除同交易；被封存的 Run 在清單照列、詳情標「已封存」；帳號清除涵蓋封存物件；營運者還原子命令。（`02:NFR-002b` 第 4～7 條）
