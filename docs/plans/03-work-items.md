# 未完成的工作

只列還沒做完的工作；完成的項目從這裡刪掉，經過在 git 歷史。編號不重編、不複用。擋住工作的依賴與缺口在 [`04`](04-backlog-and-handoffs.md)。

- 每列只寫任務、允收與還缺什麼；完全符合對應的 `02:<ID>` 允收準則才刪列。
- 每一項完成都要有一個弄壞它就會變紅的測試。
- 補 Context 先有可信的尺（EVAL-016、EVAL-017），再加能力（GEN-026、GEN-027），最後補監控（GEN-028）。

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
- [ ] SEC-007 建立來源、License 與下架處理政策。（允收：`02` §6）**仍缺**：①`02:CONTENT-009` 要求白名單異動留下提名人、日期、理由與類別，[`seed-skills.json`](../../tools/content/seed-skills.json) 沒有提名人；②License 在倉庫根目錄、Skill 在子目錄時，只改 License 偵測不到，因為重抓只比對 Skill 子目錄的雜湊。
- [ ] SEC-008 驗證使用者與 Run 之間的資料隔離。（允收：`02` §6）已成立：Workspace Scope 取自 session（`CORE-006`），五條路徑（列表、刪除、Fork、版本差異、公開搜尋）各有具名整合測試。**要節點的兩條**：③憑證範圍（跨 Run 使用短效授權、TTL 過期後使用皆須失敗）是 `SEC-009` T6，樹裡沒有測試斷言它；④P-02 常駐探針程式已落地，但從未在生產節點跑過——「探針存在」不是「連線嘗試被實際阻擋」。
- [ ] SEC-009 進行 Sandbox 逃逸、資源濫用與權限提升測試。（允收：`02` §6）**驗收程序已定案、測試未執行**：[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)第三部分的 10 個測項 T1～T10（逃逸 PoC、syscall fuzz、資源耗盡、`runsc` 相容性、網路外洩八子項、憑證範圍、清理失敗與遺留門檻、供應鏈稽核、Provider 契約、P-02 常駐探針）。分兩個 suite：Suite 1 可在一般 Linux runner 跑（gVisor `systrap` 平台不需巢狀虛擬化，待第一台節點實測確認）；Suite 2 需生產同規格節點。前置條件三條，缺一即判 `unknown` ＝ fail：①受測映像已發佈至 GHCR 且附 SBOM 與掃描 attestation（`SBX-011`）；②`infra/nodes/gvisor-baseline.txt` 已填實際版本；③`infra/egress/allowlist.yaml` 的 `tier: sandbox` 條目已填實際 `pinned_ip` 且不是控制平面節點。**通過判準**：46 項全 pass、0 項 unknown，任一 fail 或 unknown 即不得開放外部使用者提交 Skill 執行，無例外流程。證據放 `tools/sec009/acceptance/<日期>-<節點>/`，保存 ≥ 1 年。
- [ ] SEC-010 完成安全事件回應與緊急停用 Provider 流程。（允收：`02:SEC-010`）分級、通知路徑與遮罩失敗補救程序已寫成提案作為允收準則（P1／P2／P3 分級表、GitHub issue ＋ email、遮罩失敗 runbook）。已落地：一鍵停用流程本體（`GET /admin/dispatch`、`PUT`／`DELETE /admin/dispatch/halt`，掛 `RequireOperator`）、runbook [p1-dispatch-halt.md](../runbooks/p1-dispatch-halt.md)、P1 自動第一動作改派 `SEC-012`。**仍不勾（只有一件）**：通知路徑未接——核可的要求是每個 P1／P2 開帶 `sev/*` label 的 GitHub issue、P1 有非工作時間送得到的推播；`infra/observability/` 只有 Prometheus 規則，沒有任何程式會開 issue。單人團隊裡送不到人的最高級告警等於沒有告警，屬部署期。「清理長期失敗」依分級表屬 P2，不是一鍵停用的觸發條件。
- [ ] SEC-011 平台 operator 的跨 Workspace 治理權限。（`02:SEC-011` 追加小節）**仍缺**：①停用單一 Skill Version；②白名單異動；③授予 operator 的稽核只到清單，不到「誰在何時授予」。
- [ ] SEC-012 實作 P1 安全事件的**自動第一動作**：偵測到 P1 判準即立即停止派送新 Run、drain 受影響節點、保留現場，不等人接告警。（允收：`02:SEC-010`）P1 判準與升級規則取自 `02:SEC-010` 分級表；X-04 的暫停機制與 P1 停止派送是同一個開關的兩個觸發者，共用同一份狀態（`dispatch_halts`）與同一條解除路徑，解除一律人工。五條判準裡自動接上三條：`TraceMaskingStopped`（含 `for`，省掉會在低流量下誤觸並把平台自己停掉）、Reconciler 停擺、P-02 探針；另有遮罩 canary。**不勾**：①逃逸疑慮是人的判斷，②逃逸類 CVE 揭露的訊號到不了生產資料庫，兩者維持人工宣告；且 P-02 探針從未在生產節點跑過。

## 生成與互動創作

- [ ] PACK-013 把平台對這個 Skill 的理解交給下游。內容：(b) `skillhub-manifest.json` 加 `understanding` 區塊（摘要、任務範例句、生成時間、提示詞版本）；(c) `INSTALL.md` 加一句「這個 Skill 適合的任務」。兩處都標明是平台生成的、不是作者寫的（詞彙照[設計系統、信任訊號與畫面用語](../adr/README.md#設計系統信任訊號與畫面用語)），且不得進 frontmatter（[打包、授權溯源與散布](../adr/README.md#打包授權溯源與散布)／PDM-008，見 [`05` R-28](05-pending-rulings.md)）。允收：`02:PACK-001`、`02:GEN-004` 的同一條紀律。
- [ ] GEN-023 會話的上線前量測：三種輸入的真模型多輪證據與任務達成門檻。需要付費模型呼叫與經校準的評審。（對應 `02:GEN-012`）
- [ ] GEN-026 創作端補 Context：起草前的知識缺口檢查、規則與資料收進 `references/`／`assets/`、計算進 `scripts/`、本文教執行端分類補缺口；移除「不反問」的提示與刁難題產生器；每份 Skill 隨附正反兩面的評估案例。**部分實作**：提示已移除強制單次澄清與自行套用費率；review 遇到必要規則缺口先回問、不重寫草稿；評估案例提示涵蓋缺資訊及資訊完整兩面，確認畫面列出全部輸入與條件。案例生成器已有兩種分類的結構檢查，Go 已保存內部分類，在確認、接納草稿與新候選前檢查兩種類別及有效且不同的輸入；缺少分類的舊會話也先補齊再確認，任一案例寫入失敗會回滾候選。起草前來源盤點已有內部結構與來源／檔案核對，缺來源先補問、舊草稿保存前重查；盤點完整性、規則及案例語意正確性與真模型品質仍待完成，見[創作手冊](../development/interactive-creation.md)。（對應 `02:GEN-013`）
- [ ] GEN-027 模型等級：在評估集上先量最強模型的上限，再量降一級的差距，依結果定創作與執行的模型。（對應 `02:GEN-012`、`GEN-013`）
- [ ] GEN-028 監控：追問率、搜尋次數、接續鏈長度、每場費用、評審與人工的分歧率；創作流程的追蹤接進既有 Trace；定期抽樣給人複核。**部分實作**：創作步驟紀錄已可讀取；其餘數字等有告警或面板要讀時才加指標，見[創作手冊](../development/interactive-creation.md)。（對應 `02:GEN-012`、`EVAL-014`）

## 評估

- [ ] EVAL-016 評審校準：以人工盲標樣本量評審設定的兩邊一致率，兩邊都達 0.85 才採信；未達就先修評審。（對應 `02:EVAL-014`）
- [ ] EVAL-017 能力評估集的回歸層：第一版任務已備，回歸層要從付費量測確認過的失敗補進來。（對應 `02:EVAL-014`）

## 非功能性需求

- [ ] HARDEN-014 服務記錄可用 `user_id` 與 Provider 關聯；`run_id` 三邊都已帶上。（`02:NFR-005` 第 3 條）
- [ ] HARDEN-022 Trace 上畫面 3 秒：量到畫面而不是只量到入庫，並改掉沙箱 2 秒收集＋前端 3 秒輪詢的結構性超標。（`02:NFR-004` 第 3 條）
- [ ] HARDEN-023 效能目標第一次實測並校準：以 `devctl loadtest` 在真實部署與實際資料量下量 p50／p95，記下環境與日期，回填告警門檻。

## 容量與高可用

- [ ] SCALE-013 負載測試：工具是 `devctl loadtest`。缺 CI 跑縮小版守住「多開兩份 API 仍正確」，以及在真實部署跑完整版。
- [ ] SCALE-018 控制平面多節點＋負載平衡器，任一節點故障時流量自動轉走（`05` R-100）。
- [ ] SCALE-019 PostgreSQL 主備與自動切換，資料最多遺失 5 分鐘、15 分鐘內恢復（`05` R-100）。
- [ ] SCALE-020 模型閘道每日總額與每個入口的花費上限依 1000 人重新試算（`05` R-96）。每個入口已是閘道上的一個團隊（`02:CRED-010`），缺的是依花費量測定每個團隊的上限；設了之後，試跑准入改扣自己團隊的剩餘，四個入口的拒絕句要說是「這項功能今天的額度」而不是平台總額。

## 資料保存

- [ ] RETAIN-003 Run 一族與評估一族的封存：依月份與 Workspace 匯出、讀回比對、清單與刪除同交易；被封存的 Run 在清單照列、詳情標「已封存」；帳號清除涵蓋封存物件；營運者還原子命令。（`02:NFR-002b` 第 4～7 條）

## 尚未排入

Local Runner（`02:TEST-004`）、遠端 MCP Server（`02:TEST-003`、`02:SEC-004`）。開始之前先補齊威脅模型與允收。
