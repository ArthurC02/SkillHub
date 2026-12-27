# 未完成的工作

只列還沒做完的工作；完成的項目從這裡刪掉，經過在 git 歷史。編號不重編、不複用。擋住工作的依賴與缺口在 [`04`](04-backlog-and-handoffs.md)。

- 每列只寫任務、允收與還缺什麼；完全符合對應的 `02:<ID>` 允收準則才刪列。
- 每一項完成都要有一個弄壞它就會變紅的測試。
- 互動創作依 GEN-016 → GEN-017～020 → GEN-021／022 → GEN-023 的順序收齊證據；補 Context 先有可信的尺（EVAL-016、EVAL-017），再加能力（GEN-024～027），最後補監控（GEN-028）。

## 內容

- [ ] CONTENT-010 對目前部署的 Runtime Image 重跑 45 筆基準，回填 `skill_runtime_compatibility` 的 (Skill Version × 該映像) 一軸。缺口：換映像後該映像沒有列，目錄仍顯示舊映像結論並附映像標籤（讀取端不比對，見 `02:DISC-002`）。`docx`／`pdf`／`pptx`／`xlsx` 因授權受限跳過，解除後須補跑。行為回歸與目錄事實兩者不互相取代（[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)）。回填走 `tools/content/backfill-agent-compatibility.sql`，須帶 `-v image=` 與 `-v since=`，否則會把新量測貼上舊映像標籤。
- [ ] CONTENT-011 重跑 CONTENT-005 增強，使被拒收依賴造成的能力缺口進入「限制」欄。（不得就地改寫；依 `02:CONTENT-005` 的 `需修改` 處置重跑增強與重新索引。對象與應揭露內容見 [infra/images/README.md](../../infra/images/README.md)「拒收」表：`pdf`、`pii-flag`、`document-format-skills` 三筆，以及 `pyarrow` 遭拒影響 Parquet 的四筆。）

## 試跑設定

- [ ] TEST-013 限制每個 Skill 的 Test Case 數量。（缺口：現無上限，列表全量實體化且 `PACK-012` 無法推導產出上限；須先裁定數值，再於建立時強制並以 `excluded_test_cases` 表示打包排除。）

## Sandbox

- [ ] SBX-002 建立經審核的 Runtime Image。部分完成：[`runtime-image.yml`](../../.github/workflows/runtime-image.yml) 流水線（digest 斷言 → build → SBOM → 掃描 → 門檻）與每週重掃已接上；豁免清單見 [infra/images/README.md](../../infra/images/README.md)。**仍不勾**：閘門 A 的節點准入探針要在真實節點上查得到 SBOM 與掃描 attestation，屬部署批（`SEC-009` 前置條件①）；新 Run 的映像准入程式另待審查，見 [`04` 甲-4](04-backlog-and-handoffs.md)。
- [ ] SBX-005 阻擋容器管理 Socket、主機敏感路徑與內部服務存取。部分完成：Socket 與主機路徑已擋（C-04／C-05／C-07）。`C-01` 的執行期半邊（兩個並行 Run 不共用可寫路徑）由本項整合測試判定，不由閘門 A 探針判。**不勾**：①P-02「Sandbox → 核心資料庫連線被實際阻擋」的常駐探針（驗收形式見[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)測項 T10）從未在生產節點跑過；②生產網路政策隔離未成立（見 SBX-007、`04` 甲-3）。判定紀律：探針輸出讀不到是錯誤（`unknown`），空字串不得判成 pass。
- [ ] SBX-007 實作預設封鎖的網路出口政策及允許清單。部分完成：預設 `--network none`，僅 `model_gateway` 出口接 `internal` 網路；設計見[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)，允許清單 `infra/egress/allowlist.yaml` 與節點套用腳本（`infra/deploy/sandbox/`）已落地。**仍不勾**：①套用腳本從未在真實節點跑過；②每 Run netns 與東西向阻擋——dev 的 `skillhub_egress` 上 sandbox 仍可互連（`SEC-009` T5-4），`dockerdrv` 只設 `NetworkMode`、不建 namespace；③LiteLLM 移到沙箱面專屬節點（IaC 在 `infra/deploy/gateway/`，缺實際部署）；④`pinned_ip` 現為 `unset`。T5-5 節點 loopback 在結構上留不下 nftables 紀錄，節點版判定表須為它寫具名例外。①②④要那台節點，③是部署動作。
- [ ] SBX-010 進行隔離、資源耗盡、網路與清理失敗測試。屬部署期驗收：逃逸測試與 gVisor 相容性需要 Linux 與巢狀虛擬化。已有的真實容器驗證不等於逃逸測試通過。`SEC-009`／`SBX-010` 未通過不得開放外部使用者提交 Skill 執行。

## 安全

- [ ] SEC-002 定義 Sandbox 最低安全基線與阻擋條件。（允收：`02` §6）**部分完成**：46 項基線、四閘門與 fail-closed 語意已定（威脅模型 §4～§5），無值語句與勾選前提已由[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)定值；靜態掃描在 Create 重新掃描並套用 `skillpkg` severity 政策，掃不成即拒；Workspace 並行上限 1 以交易內 advisory lock 強制。**仍不勾的唯一原因**：46 項基線尚未經 `SEC-009` 全數驗證。
- [ ] SEC-006 建立 Dataset、Trace 與 Artifact 保存及刪除政策。（允收：`02` §6）已成立：使用者可刪除 Run 輸入與 Artifact 並有可追蹤狀態（`CORE-007`）、`cleanup_status` 是 Run 列表一等欄位、上傳授權限定目的地大小與有效期（`SBX-008`）；對外揭露由 `GET /policy/data-retention` 承擔。**仍不勾**：①Run 列本身沒有保存期限值；②模型觀測平台沒有標的（[`05` R-24](05-pending-rulings.md)）。
- [ ] SEC-007 建立來源、License 與下架處理政策。（允收：`02` §6）第 3、4 條成立（下架不刪改既有版本與歷史 Run；授權未知或不可散布者不得進打包）。**一個缺口**：第 2 條要「重抓並與保存的雜湊比對」，而 `CheckSources` 只做一次 `HEAD`，「刪除」偵測得到，「改寫」與「License 變更」偵測不到，與 `CONTENT-009`／`INGEST-010` 同一缺口。另 `02` 要求的白名單異動記錄目前只是 [`seed-skills.json`](../../tools/content/seed-skills.json) 的散文，沒有提名人欄。第 1 條已隨 `CONTENT-004` 成立。
- [ ] SEC-008 驗證使用者與 Run 之間的資料隔離。（允收：`02` §6）已成立：Workspace Scope 取自 session（`CORE-006`），五條路徑（列表、刪除、Fork、版本差異、公開搜尋）各有具名整合測試。**要節點的兩條**：③憑證範圍（跨 Run 使用短效授權、TTL 過期後使用皆須失敗）是 `SEC-009` T6，樹裡沒有測試斷言它；④P-02 常駐探針程式已落地，但從未在生產節點跑過——「探針存在」不是「連線嘗試被實際阻擋」。
- [ ] SEC-009 進行 Sandbox 逃逸、資源濫用與權限提升測試。（允收：`02` §6）**驗收程序已定案、測試未執行**：[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)第三部分的 10 個測項 T1～T10（逃逸 PoC、syscall fuzz、資源耗盡、`runsc` 相容性、網路外洩八子項、憑證範圍、清理失敗與遺留門檻、供應鏈稽核、Provider 契約、P-02 常駐探針）。分兩個 suite：Suite 1 可在一般 Linux runner 跑（gVisor `systrap` 平台不需巢狀虛擬化，待第一台節點實測確認）；Suite 2 需生產同規格節點。前置條件三條，缺一即判 `unknown` ＝ fail：①受測映像已發佈至 GHCR 且附 SBOM 與掃描 attestation（`SBX-011`）；②`infra/nodes/gvisor-baseline.txt` 已填實際版本；③`infra/egress/allowlist.yaml` 的 `tier: sandbox` 條目已填實際 `pinned_ip` 且不是控制平面節點。**通過判準**：46 項全 pass、0 項 unknown，任一 fail 或 unknown 即不得開放外部使用者提交 Skill 執行，無例外流程。證據放 `tools/sec009/acceptance/<日期>-<節點>/`，保存 ≥ 1 年。
- [ ] SEC-010 完成安全事件回應與緊急停用 Provider 流程。（允收：`02:SEC-010`）分級、通知路徑與遮罩失敗補救程序已寫成提案作為允收準則（P1／P2／P3 分級表、GitHub issue ＋ email、遮罩失敗 runbook）。已落地：一鍵停用流程本體（`GET /admin/dispatch`、`PUT`／`DELETE /admin/dispatch/halt`，掛 `RequireOperator`）、runbook [p1-dispatch-halt.md](../runbooks/p1-dispatch-halt.md)、P1 自動第一動作改派 `SEC-012`。**仍不勾（只有一件）**：通知路徑未接——核可的要求是每個 P1／P2 開帶 `sev/*` label 的 GitHub issue、P1 有非工作時間送得到的推播；`infra/observability/` 只有 Prometheus 規則，沒有任何程式會開 issue。單人團隊裡送不到人的最高級告警等於沒有告警，屬部署期。「清理長期失敗」依分級表屬 P2，不是一鍵停用的觸發條件。
- [ ] SEC-011 實作平台 operator 角色與跨 Workspace 下架權限。（`02:SEC-011` 追加小節）已落地：`anthropics/skills` 4 筆的授權受限展示（方案 C，`skills.access_restriction`）與 operator 身分／端點 `PUT`／`DELETE /admin/skills/{id}/restriction`（理由必填、與 audit 同交易；非 operator 一律 404）。operator 動作窮舉為三項（變更目錄項可見性、停用 Skill Version、白名單異動），不得讀私有資料、代發 Run 或改寫既有版本。**仍不勾（三項）**：①只落地「授權受限展示」，停用 Skill Version 與白名單異動未實作；②授予的稽核只到清單粒度，不到「誰在何時授予」；③`contracts/openapi/public.yaml` 尚未宣告這兩個路由。`apps/web` 不做管理 UI。測試見 `operator_integration_test.go` 與 `disc_integration_test.go`。
- [ ] SEC-012 實作 P1 安全事件的**自動第一動作**：偵測到 P1 判準即立即停止派送新 Run、drain 受影響節點、保留現場，不等人接告警。（允收：`02:SEC-010`）P1 判準與升級規則取自 `02:SEC-010` 分級表；X-04 的暫停機制與 P1 停止派送是同一個開關的兩個觸發者，共用同一份狀態（`dispatch_halts`）與同一條解除路徑，解除一律人工。五條判準裡自動接上三條：`TraceMaskingStopped`（含 `for`，省掉會在低流量下誤觸並把平台自己停掉）、Reconciler 停擺、P-02 探針；另有遮罩 canary。**不勾**：①逃逸疑慮是人的判斷，②逃逸類 CVE 揭露的訊號到不了生產資料庫，兩者維持人工宣告；且 P-02 探針從未在生產節點跑過。

## 生成與互動創作

- [ ] PACK-013 把平台對這個 Skill 的理解交給下游。內容：(b) `skillhub-manifest.json` 加 `understanding` 區塊（摘要、任務範例句、生成時間、提示詞版本）；(c) `INSTALL.md` 加一句「這個 Skill 適合的任務」。兩處都標明是平台生成的、不是作者寫的（詞彙照[設計系統、信任訊號與畫面用語](../adr/README.md#設計系統信任訊號與畫面用語)），且不得進 frontmatter（[打包、授權溯源與散布](../adr/README.md#打包授權溯源與散布)／PDM-008，見 [`05` R-28](05-pending-rulings.md)）。允收：`02:PACK-001`、`02:GEN-004` 的同一條紀律。
- [ ] GEN-016 設計會話契約與 Go／Postgres 版本化快照、事件、CAS、outbox、idempotency。（對應 `02:GEN-007`、`GEN-011`；依[互動創作](../adr/README.md#互動創作)）
- [ ] GEN-017 實作 LangGraph 固定 workflow 與有界 ReAct 編排，從 Go 快照重建每個 Job。（對應 `02:GEN-007`、`GEN-011`）
- [ ] GEN-018 實作澄清、已確認 brief／驗收條件與草稿 revision 流程。（對應 `02:GEN-007`、`GEN-009`）
- [ ] GEN-019 實作流程圖理解確認、結構化結果與指紋保存／重新上傳語意。（對應 `02:GEN-008`）
- [ ] GEN-020 實作 scoped Catalog 參考檢索、缺席呈現、明確確認與 Web 會話 UI。（對應 `02:GEN-008`、`GEN-011`；依 GEN-016／019）
- [ ] GEN-021 串接 Go 驗證與經授權的私有候選試跑，回傳可修訂回饋。（對應 `02:GEN-009`、`GEN-012`）
- [ ] GEN-022 實作 revision／雜湊綁定的最終保存、取消恢復與重送冪等。（對應 `02:GEN-010`、`GEN-011`）
- [ ] GEN-023 完成會話預算、費用揭露、工具提權確認、帳號刪除／共享 write fence 的跨流程驗收與上線前量測。（對應 `02:GEN-011`、`GEN-012`；依 GEN-016～022）
- [ ] GEN-024 Run 以一組問題結束與接續 Run：執行端提問工具、Run 結果種類與問題、回答後建立指向原 Run 的新 Run、輪數上限放營運後台、評估照常觸發、畫面可作答。（對應 `02:GEN-014`）已落地，但執行端提問工具要等新的執行映像成為預設。
- [ ] GEN-025 執行時的搜尋工具：經模型閘道的搜尋端點、Skill 以 `compatibility` 宣告、試跑前權限摘要列出、查詢與來源與費用進 Trace。**費用的部分證據**：閘道已回報的任一呼叫缺少金額時，整場 Run 不以其他呼叫的金額提早結清，也不以未扣齊的費用核發改派預算；明確零元與無呼叫紀錄保持可區分。費用補齊後沿既有清理重讀並僅扣一次，已有 PostgreSQL 回歸驗證。閘道簽發器已有固定搜尋別名、金鑰與團隊的明確授權、原生搜尋攔截與實際釘選映像的免費協定驗證，見[執行時搜尋](../development/runtime-web-search.md)；Skill 的明確宣告已接進試跑權限摘要、確認紀錄及不可變 Run 政策；舊政策與不載入 Skill 的對照不補授權，平台與 Sandbox 只接受宣告支援的相符 runtime。Sandbox 已從實際映像或受信任 runner 讀取能力，在新搜尋派工前複查；Docker 使用已核對的映像 ID，同一請求重送不依賴新的能力讀取。單次生成與互動創作已提示僅為具體的執行時公開事實需求宣告搜尋，不從參考或一般補 Context 清單推定；宣告經 Python、Go、套件與不可變版本保留，已有免費跨語言驗證。平台已接受並驗證搜尋的 Trace 證據（查詢、來源、費用、截短）。runtime 搜尋工具尚待交付與驗收。（對應 `02:GEN-014`）
- [ ] GEN-026 創作端補 Context：起草前的知識缺口檢查、規則與資料收進 `references/`／`assets/`、計算進 `scripts/`、本文教執行端分類補缺口；移除「不反問」的提示與刁難題產生器；每份 Skill 隨附正反兩面的評估案例。**部分實作**：提示已移除強制單次澄清與自行套用費率；review 遇到必要規則缺口先回問、不重寫草稿；評估案例提示涵蓋缺資訊及資訊完整兩面，確認畫面列出全部輸入與條件。案例生成器已有兩種分類的結構檢查，Go 已保存內部分類，在確認、接納草稿與新候選前檢查兩種類別及有效且不同的輸入；缺少分類的舊會話也先補齊再確認，任一案例寫入失敗會回滾候選。起草前來源盤點已有內部結構與來源／檔案核對，缺來源先補問、舊草稿保存前重查；盤點完整性、規則及案例語意正確性與真模型品質仍待完成，見[創作手冊](../development/interactive-creation.md)。（對應 `02:GEN-013`）
- [ ] GEN-027 模型等級：在評估集上先量最強模型的上限，再量降一級的差距，依結果定創作與執行的模型。（對應 `02:GEN-012`、`GEN-013`）
- [ ] GEN-028 監控：追問率、搜尋次數、接續鏈長度、每場費用、評審與人工的分歧率；創作流程的追蹤接進既有 Trace；定期抽樣給人複核。**部分實作**：Run owner 已觀察最近 24 小時建立的初始 Run，提供鏈數、接續輪數與最長輪數，包含未結束與評估用途且不重複計中間節點；失敗時撤下舊數字；Creation owner 已觀察最近 24 小時建立且未到期的會話，區分已知、待結算與未知的數量，只提供已知組費用，不將未知或預留額當支出。其他監控與人工證據仍待完成，見[創作手冊](../development/interactive-creation.md)。（對應 `02:GEN-012`、`EVAL-014`）

## 評估

- [ ] EVAL-016 評審校準：以人工盲標樣本量評審設定的兩邊一致率，兩邊都達 0.85 才採信；未達就先修評審。（對應 `02:EVAL-014`）
- [ ] EVAL-017 能力評估集第一版：從已確認的失敗寫成任務，附參考解答、正確的補資訊方式、可客觀檢查的條件與只給模擬使用者的事實；同一種行為有正反兩面；分能力層與回歸層；條件寫死「不反問」的舊固定考題停用。（對應 `02:EVAL-014`）

## 非功能性需求

- [ ] HARDEN-005 平台的 log 改為結構化，並在出口套用與 Trace 同一個遮罩器；`apps/platform` 與 `sandboxd` 目前都沒有 log 遮罩層。（`02:NFR-002` 第 4 條、`02:NFR-005` 第 3 條）
- [ ] HARDEN-006 前端根層錯誤邊界：頁面元件拋出例外時顯示「重新整理／回目錄」，不是整頁空白；現況路由只設了 404 元件。（`02:NFR-007` 第 2 條）
- [ ] HARDEN-007 伺服器原文不得直接貼給使用者：後台寫入失敗（`features/admin/components/WriteFailure.tsx`）、創作過程、試跑被拒、發佈被拒、Test Case 變更失敗五處，比照生成頁「是中文句子才顯示，否則通用句加下一步」抽成共用函式。（`02:NFR-007` 第 2 條）
- [ ] HARDEN-008 資料保存政策頁說真話：`DataPolicy.page.tsx` 仍寫各類保存期限「仍在核定中」，但全部已定值；保存政策端點補回各類天數，頁面讀端點、不寫死。（`02:NFR-002` 第 1 條）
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
- [ ] HARDEN-023 效能目標第一次實測並校準：搜尋與建立 Run 在真 PostgreSQL 與實際資料量下的 p50／p95，記下環境與日期，回填告警門檻；`02:NFR-004` 至今沒有實測數字。

## 容量與高可用

- [ ] SCALE-013 負載測試：可重複執行的腳本跑 `02:NFR-008` 的負載模型，輸出 p50／p95／p99 與錯誤率並保存；CI 跑縮小版守住「多開兩份 API 仍正確」。
- [ ] SCALE-018 控制平面多節點＋負載平衡器，任一節點故障時流量自動轉走（`05` R-100）。
- [ ] SCALE-019 PostgreSQL 主備與自動切換，資料最多遺失 5 分鐘、15 分鐘內恢復（`05` R-100）。
- [ ] SCALE-020 模型閘道每日總額與每個入口的花費上限依 1000 人重新試算（`05` R-96）。每個入口已是閘道上的一個團隊（`02:CRED-010`），缺的是依花費量測定每個團隊的上限；設了之後，試跑准入改扣自己團隊的剩餘，四個入口的拒絕句要說是「這項功能今天的額度」而不是平台總額。

## 資料保存

- [ ] RETAIN-003 Run 一族與評估一族的封存：依月份與 Workspace 匯出、讀回比對、清單與刪除同交易；被封存的 Run 在清單照列、詳情標「已封存」；帳號清除涵蓋封存物件；營運者還原子命令。（`02:NFR-002b` 第 4～7 條）

## 使用量測

- [ ] BETA-002 量測搜尋到詳情、詳情到試跑、試跑到下載的漏斗。依賴 `O11Y-004`。事件與寫入已有，缺：跨表漏斗查詢不存在（`01` §11.2 的七段有五段要從既有領域表拼出）。`ANALYTICS_RETENTION` 已定值（`02` §4.8）。精度限制須在量之前寫進報表（`02:O11Y-004` 最後一條）：前兩段以 session 為單位，百分比讀作量級。

## 尚未排入

Local Runner（`02:TEST-004`）、遠端 MCP Server（`02:TEST-003`、`02:SEC-004`）。開始之前先補齊威脅模型與允收。
