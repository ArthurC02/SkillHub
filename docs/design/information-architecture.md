# 資訊架構

本文件是 `apps/web` 的**資訊架構**：有哪些位址、它們屬於哪一段價值流、彼此怎麼到達、叫什麼名字、以及哪些狀態進得了網址。**活文件**，隨 [`apps/web/src/app/router.tsx`](../../apps/web/src/app/router.tsx) 一起改。

**與 [設計系統](./system.md) 的分工**：那份管**一頁之內**長什麼樣（字級、間距、狀態語彙、停用要說原因）；這份管**一頁與一頁之間**。兩份都遵守 system.md §0 的優先序——牴觸時安全與不誤導在前，一致與美觀在後。

**平台化目標與遷移順序見 [平台體驗模型](./platform-experience.md)。** 本檔仍只記已落地的規則與現況；`/library` 與 `/activity` 已落地，目標模型裡尚未實作的 `/releases` 等位址不進 §1～§4，直到同一批程式、測試與本檔一起落地。

**方向：§0 的規則走在程式前面，§1～§4 的表跟在程式後面。** 這兩半的權威方向相反，混在一起就沒有一半是真的：

| 章節                                      | 誰是事實來源        | 不一致時誰改                                                                                                                    |
| ----------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **§0 規則**                               | **本檔**            | **改程式。** 一條新路由要先過 §0，過不了就先改 §0.2 的偏離帳並寫下理由——比照 `db/query-owners.yaml` 的 `allow:` 與 system.md §5 |
| §1～§4 的表（清單、導覽、連結、網址狀態） | `router.tsx` 與各頁 | 改本檔。它們是**盤點**，不是政策                                                                                                |

**§1、§2.1、§2.3、§2.4、§4 與 §0.1 R2／R3 由 [`ia.test.ts`](../../apps/web/src/guards/ia.test.ts) 比對**（§4 的網址狀態表是**雙向**比對）——比照 `design-system.test.ts`：文件持有政策，程式持有事實，測試比對兩者。其餘章節沒有機器（見 §6），所以每一列都註明從哪裡讀來的，讓下一個人有辦法自己重數一次。

> **沒有機器守的章節會安靜地過期。** 條件入口不一定新增路由或連結，因此必須由 §2.4 與既有對帳明確列出；任何未被對帳的盤點都只能視為待人工複核。

產品領域語言與價值流的定義在 [Platform Bounded Context 與 Context Map](../adr/README.md#platform-bounded-context-與-context-map)；本檔用它的價值流當第一層分組，而不是用 `/workspace` 與 `/lab` 這兩個現行網址前綴——**那兩個前綴本身就是本檔第一個要記的問題**（§5 IA-2）。

---

## 0. 規則：下一個畫面要先過這一關

**這一節是本檔存在的理由，其餘章節是它的證據。** 只有盤點而沒有判準的資訊架構，不能約束下一條路由或入口；本節以可檢查的規則界定新增與遷移的條件。

七條規則沒有一條是新發明的：每一條都從已經定案的東西推出來，出處寫在該條裡。**推導不出來的東西不進這一節**——那是 §5 的問題清單或 `05` 的待裁定，不是規則。

### 0.1 七條

**R1. 一個位址回答一個問題。**
出處：[評估判定與 Judge 信任邊界](../adr/README.md#評估判定與-judge-信任邊界)（Run 終態與 Evaluation 判定是兩件事）＋ 命名規則（兩者各有產品名）。
一個畫面可以顯示很多東西，但**它的位址只能是一個答案的位址**。判準是使用者把網址貼給別人時，對方以為會看到什麼。
機器：**沒有**（判斷題）。現行違規：無。

**R2. 單筆位址由「它是什麼」決定，清單位址由「誰在問」決定。**
出處：WS-006（存在是私密的）＋鐵律 3（Workspace Scope 由伺服器決定，不信任 UI）。

- **單筆**：`/<複數名詞>/<id>`，**不掛在 `/workspace` 底下**。同一個 id 對擁有者與對訪客是同一份東西，差別在可見的欄位，不在位址。
- **清單**：掛在提問者的位置——`/workspace/*` 是「我的東西」，`/lab/*` 是「我要跑一次試跑時需要的東西」，`/admin/*` 是「我是 operator 時要處理的事」（[營運後台](../adr/README.md#營運後台)）。**這是「誰在問」第一次由角色決定、不是由帳號決定**：同一個帳號，`GET /me` 的 `operator` 翻了值，眼前就多一組位址。`/admin/*` 底下沒有單筆位址——找帳號、找 Skill 都是清單頁上的查詢，不是 `$id` 路徑段，所以單筆那一條不受影響。
- **根層**只留不屬於任何人的東西（`/`、`/policy`）與跨物件的操作（`/compare`）。

機器：**有**（`ia.test.ts`）。偏離見 §0.2。

**R3. 每一個畫面至少要有兩條進得去的路，否則要具名。**
出處：system.md §1.2（快到第一個判斷）——一條入邊的頁面，使用者按上一頁之後就回不去了。
新畫面只有一條入邊時，要嘛補第二條，要嘛寫進 §2.3 並說明為什麼它只該有一條。**「具名」那一支不是逃生門**：判準是這一頁要求的脈絡**是不是只有一個地方產得出來**——若是，第二條入邊得先發明一個脈絡（見 IA-7 的三個裁定）；若否，它就欠一條。
機器：**有**（0 入邊與 1 入邊兩份清單都雙向比對；具名與否是判斷題，機器只保證「有沒有出現在表上」）。

**R4. 「你在看哪一份東西」進網址，「你偏好怎麼看」不進。**
出處：現行 `router.tsx` 的 `validateSearch` 實際遵守的判準，見 §4。
機器：**沒有**。閱讀模式屬於「你偏好怎麼看」，不進網址（IA-4）。<br>（[設計系統、信任訊號與畫面用語](../adr/README.md#設計系統信任訊號與畫面用語)）：Tip 的開合與 `<details>` 的開合同屬「你偏好怎麼看」，**不進網址**；「記住已讀」若被裁定要做（`05` R-42 (a)），它的狀態也只能住在瀏覽器裡，不能住在網址裡——一個貼出去的連結對收件人不得少一段文字。

**R5. 標題要說出這一頁回答什麼，不用容器詞。**
出處：[Platform Bounded Context 與 Context Map](../adr/README.md#platform-bounded-context-與-context-map) 的命名規則。
**「詳情」「管理」「中心」這類容器詞不是名字**——它們是「我還沒決定這一頁在回答什麼」的另一種寫法，所以 R5 與 R1 總是一起被違反。

> **R5 不是要求把 `Run` 翻成「試跑」。** 命名規則定的是**概念的中文名**，沒有禁止英文術語，而 AGENTS.md 的慣例本來就保留 `Run`。**「Run 歷史」沒有問題，「Run 詳情」有問題**，而有問題的是後半不是前半。

機器：**沒有**。IA-8（Test Case 內的 `Dataset`）與 IA-3（`Run 詳情`）都已修正。

**R6. 一個入口是否出現，可以是旗標；但旗標本身必須寫在 §2.4。**
出處：[從描述生成 Skill](../adr/README.md#從描述生成-skill)（開工不等於曝光）。
**旗標後面的入口不新增路由、也可能不新增任何連結**，所以純看網址的檢查抓不到它——這是本檔學費最貴的一課（§7）。
機器：**有**（每一個 `features?.<name>` 的使用點都要在 §2.4 出現）。

**R7. 導覽列只放穩定的平台空間，不放一次性動作。**
出處：[平台體驗模型](./platform-experience.md) §2.1～§2.2 ＋ [從描述生成 Skill](../adr/README.md#從描述生成-skill)（生成入口仍不與搜尋等重）。
判準：導覽項目必須能承接多個物件與多次工作階段，並且離開再回來仍是同一個地方。探索、工作台、資產庫、Studio、活動與發佈符合；匯入 Skill、建立 Test Case、開始 Run 與打包是脈絡內動作，不符合。Studio 仍受 `generate_skill` 控制，規則是「旗標開啟時它是不是一個穩定空間」，不是「旗標能不能被導覽繞過」。
機器：**有**（`ia.test.ts` 雙向比對導覽目標與 §2.1，並拒絕已知的動作型入口）。

### 0.2 偏離帳

**形狀比照 [`db/query-owners.yaml`](../../db/query-owners.yaml) 的 `allow:` 與 system.md §5：具名、有理由、只能縮短不能增加。** 測試讀這張表；多一列就是 FAIL，除非有人先來改這張表——而那正是它要逼出來的那個可見決定。

| 位址                                   | 違反                                                   | 理由與處置                                                                                                                                                                                                                       |
| -------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/lab/test-cases/$testCaseId`          | R2（單筆掛在清單的前綴底下，而不是 `/test-cases/$id`） | **保留**。Test Case 沒有跨工作區的存在——它不像 Skill 或 Run 會被別人以 id 指涉，所以「單筆位址與擁有者無關」這個理由在它身上不成立。R2 的推導前提不適用，不是 R2 被打破                                                          |
| `/lab/test-cases/$testCaseId/datasets` | R2（單筆後再掛 Dataset 子資源）                        | **保留**。Dataset 沒有脫離 Test Case 的獨立存在，owner API 也只提供 `/test-cases/{id}/datasets`；R2 對「一個可獨立指涉的單筆」所作的前提在依附子資源上不成立。把它移到根層反而會假裝平台有 Workspace Dataset 或獨立 Dataset 物件 |
| `/runs/$runId/compare`                 | R2（跨物件操作卻不在根層，`/compare` 在）              | **保留**。它比較的是**這一次 Run 與另一次**，主詞是路徑上那個 run；`/compare` 比較的是兩個彼此無關的 Skill。兩者形狀不同不是不一致                                                                                               |

**這張表現在有三列。它只能變短。** 新增一列要在同一批 commit 裡寫下理由，並且理由必須是「R 的推導前提在這裡不成立」，不能是「這樣比較方便」。舊 `/lab/run` 與 `/lab/datasets` 只保留為相容導向，不再是畫面；R2／R3 的頁面檢查排除只有 `beforeLoad` 導向、沒有元件的路由。

---

## 1. 現況：路由清單

`__outlines__/` 的快照份數多於位址數，而這不是矛盾：`/` 有帶查詢與不帶查詢兩種、`/runs/$runId` 的兩種閱讀模式各存一份快照、還有一個不是路由的回報問題面板，**以及非成功態與目錄態各自存一份**（例如 `library-401`、`skills-skillId-test-cases-testCaseId-runs-new-loading`、`workspace-runs-empty`、`回報問題-驗證訊息`）。快照記錄的是位址與畫面狀態的組合；失敗狀態的處理見 §5.5。

| 位址                                               | 頁面元件              | 需求 ID（見表下說明）                                                                               | 價值流／產品領域                                                                                                                                                                               |
| -------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                                | `Home`                | DISC                                                                                                | Skill 生命週期／**Skill 探索**                                                                                                                                                                 |
| `/compare`                                         | `Compare`             | DISC-009                                                                                            | Skill 生命週期／Skill 探索                                                                                                                                                                     |
| `/skills/$skillId`                                 | `SkillDetail`         | DISC-003、SKILL                                                                                     | Skill 生命週期／Skill 資產與版本歷史                                                                                                                                                           |
| `/skills/$skillId/files`                           | `SkillFiles`          | SKILL                                                                                               | Skill 生命週期／Skill 資產與版本歷史                                                                                                                                                           |
| `/skills/$skillId/versions/$versionId`             | `SkillVersion`        | SKILL、TEST、PACK-001／004                                                                          | Skill 生命週期／**精確版本、驗證與發佈**〔兩個 id 都是不可變脈絡；發佈仍不等於 Catalog 曝光〕                                                                                                  |
| `/skills/$skillId/package`                         | `Packaging`           | 02:PACK-001／002                                                                                    | Skill 生命週期／**Skill 交付與安裝**                                                                                                                                                           |
| `/p/$publisher/$name`                              | `PublicPublication`   | 02:PACK-004                                                                                         | Skill 生命週期／**Skill 發佈**〔不需登入；單筆的 id 是「發佈者／名稱」這一對，所以是兩段〕                                                                                                     |
| `/workspace`                                       | `WorkspaceHome`       | 02:WS-002／WS-004                                                                                   | 創作者空間／**續作與跨物件注意事項**                                                                                                                                                           |
| `/workspace/import`                                | `ImportSkill`         | SKILL、SEC                                                                                          | Skill 生命週期／**Skill 接納與信任**                                                                                                                                                           |
| `/library`                                         | `WorkspaceSkills`     | 02:WS-002 第 1 條／WS-004                                                                           | Skill 生命週期／**資產庫**〔擁有的 Skill 與新增入口；每個 Skill 續接版本、驗證、打包與發佈工作〕                                                                                               |
| `/workspace/skills`                                | 相容導向              | 02:WS-002 第 1 條／WS-004                                                                           | 舊資產清單位址；保留 hash 後導向 `/library`                                                                                                                                                    |
| `/workspace/creations`                             | `CreateSkill`         | 02:GEN-001（旗標 `generate_skill`）／[互動創作](../adr/README.md#互動創作)（旗標 `creation_skill`） | 創作者空間／**Skill 創作**〔負責人指示；旗標關著時這一頁只回一句「這一頁現在不存在」，⛔ `01` §10 邊界 1〕                                                                                     |
| `/activity`                                        | `Activity`            | 02:WS-002／WS-004                                                                                   | 創作者空間／**跨物件活動與續作**〔Run、Evaluation、Creation、Packaging、Publishing 五個 owner 全部成功才呈現；不完整時不顯示本次請求的部分結果，分頁失敗僅保留先前已確認頁〕                   |
| `/workspace/runs`                                  | `WorkspaceRuns`       | 02:WS-002 第 1 條／WS-004                                                                           | 創作者空間／**試跑活動**〔目前只投影 Run owner 清單；不冒充跨物件 Activity〕                                                                                                                   |
| `/workspace/downloads`                             | `PublishingWorkspace` | 02:WS-002／WS-004、PACK-003～006                                                                    | Skill 生命週期／**發佈與交付**〔沿用舊網址；發佈者身分、跨 Skill Publication／最新 Release、精確版本 Bundle 與下載紀錄共用一個平台空間〕                                                       |
| `/workspace/account`                               | `WorkspaceAccount`    | CORE-007／02:SEC-006                                                                                | 創作者空間／創作者帳戶與工作區                                                                                                                                                                 |
| `/policy`                                          | `DataPolicy`          | 02:O11Y-004                                                                                         | 產品營運／創作者使用權益與資料生命週期                                                                                                                                                         |
| `/lab/test-cases`                                  | `TestCaseList`        | 03:TEST-012                                                                                         | 試跑與改善／**試跑情境設計**                                                                                                                                                                   |
| `/lab/test-cases/$testCaseId`                      | `TestCaseDetail`      | TEST                                                                                                | 試跑與改善／試跑情境設計                                                                                                                                                                       |
| `/lab/test-cases/$testCaseId/datasets`             | `DatasetUpload`       | 02:TEST-002／03:TEST-004                                                                            | 試跑與改善／單一 Test Case 的 Dataset                                                                                                                                                          |
| `/lab/graders`                                     | `EvaluationGraders`   | 02:EVAL-014                                                                                         | 試跑與改善／**成果判定**〔這個 Workspace 專用的 Prompt 評分器；平台通用的唯讀列出〕                                                                                                            |
| `/lab/datasets`                                    | 相容導向              | 02:TEST-002／03:TEST-004                                                                            | 舊深連結；帶 Test Case 時改寫成上列 canonical URL，否則回到 Test Case 清單                                                                                                                     |
| `/skills/$skillId/test-cases/$testCaseId/runs/new` | `RunPreflight`        | 03:TEST-008／009（＋02:TEST-005 的同意綁定）                                                        | 試跑與改善／**指定 Skill 與 Test Case 的 Run 建立前確認**                                                                                                                                      |
| `/lab/run`                                         | 相容導向              | 03:TEST-008／009                                                                                    | 舊連結帶齊 Skill 與 Test Case 時導向上列；缺 Test Case 時回到情境清單，缺 Skill 時若有 Test Case 則回單筆，不渲染另一份 preflight                                                              |
| `/runs/$runId`                                     | `RunTrace`            | 03:TRACE-006／007 **＋ EVAL-001／002**                                                              | 試跑與改善／**執行證據＋成果判定（兩個）**                                                                                                                                                     |
| `/runs/$runId/compare`                             | `RunCompare`          | 02:EVAL-003                                                                                         | 試跑與改善／成果判定與改善                                                                                                                                                                     |
| `/admin`                                           | `AdminHome`           | 02:OPS-001                                                                                          | 產品營運／**營運後台**                                                                                                                                                                         |
| `/admin/accounts`                                  | `AdminAccounts`       | 02:OPS-002／OPS-003                                                                                 | 產品營運／**營運後台**                                                                                                                                                                         |
| `/admin/skills`                                    | `AdminSkills`         | 02:OPS-004                                                                                          | 產品營運／**營運後台**                                                                                                                                                                         |
| `/admin/dispatch`                                  | `AdminDispatch`       | 02:OPS-005                                                                                          | 產品營運／**營運後台**                                                                                                                                                                         |
| `/admin/rosters`                                   | `AdminRosters`        | 02:OPS-005                                                                                          | 產品營運／**營運後台**                                                                                                                                                                         |
| `/admin/audit-log`                                 | `AdminAuditLog`       | 02:OPS-006                                                                                          | 產品營運／**營運後台**                                                                                                                                                                         |
| `/admin/model-budgets`                             | `AdminModelBudgets`   | 02:OPS-009                                                                                          | 產品營運／**營運後台**                                                                                                                                                                         |
| `/admin/settings`                                  | `AdminSettings`       | 02:OPS-011／GEN-014                                                                                 | 產品營運／**營運後台**〔平台政策：評估判定的評審團與對話回答輪數上限；每次改動要理由並進動作紀錄，可直達 Agent 花費上限與啟停〕                                                                |
| `/admin/graders`                                   | `AdminGraders`        | 02:EVAL-014                                                                                         | 產品營運／**營運後台**〔每個 Workspace 都能選用的平台評分器；每一版要理由並進動作紀錄〕                                                                                                        |
| `/admin/cost-statistics`                           | `AdminCostStatistics` | 02:OPS-007                                                                                          | 產品營運／**營運後台**                                                                                                                                                                         |
| `/admin/trends`                                    | `AdminTrends`         | 02:OPS-008                                                                                          | 產品營運／**營運後台**〔圖表見 [營運後台](../adr/README.md#營運後台)〕                                                                                                                         |
| `/admin/exposure`                                  | `AdminExposure`       | 02:DISC-007                                                                                         | 產品營運／**營運後台**〔發佈物的曝光審核：待審清單與一筆的精確快照〕                                                                                                                           |
| `/admin/agents`                                    | `AdminAgents`         | 02:OPS-011／OPS-012／OPS-013                                                                        | 產品營運／**營運後台**〔平台 Agent：待核准的提案（點開看提出時的預覽、依據與決定）、日報回報的待辦收件匣（一件事一列，點開看依據、經過與處理）、日報與執行紀錄、每日花費上限、啟停與全域煞車〕 |

> **營運後台是組裝層，不是 Bounded Context**（[營運後台](../adr/README.md#營運後台)）——上表 `/admin/*` 那幾列的「價值流／Bounded Context」欄寫的是它服務的價值流。
>
> **這一欄只記在本表。** 全 repo 註解清理拿掉了 `router.tsx` 逐路由的需求 ID 註解，路由與需求 ID 的對照今天只剩這裡，**沒有第二個作者，也沒有機器**——改路由時要自己回來改這一格。
>
> **這一欄沒有機器**（§6：`ia.test.ts` 只比對位址那一欄）。

**沒有位址的區塊一個**：[`EvaluationPanel.tsx`](../../apps/web/src/features/runs/evaluation/EvaluationPanel.tsx)（全 app 最大的幾個檔案之一）。它長在 `/runs/$runId` 裡；沒有位址就不是頁面，所以它不是 `*.page.tsx`，而是 runs 這個 feature 裡的元件（[前端架構與樣式分層](../adr/README.md#前端架構與樣式分層)）。它原本兼供的 `RUN_STATUS_LABEL` 搬到了 `features/runs/runs.model.ts`。詳見 §5 IA-3。

**最深的工作脈絡是** `/skills/$skillId/test-cases/$testCaseId/runs/new`：它把這次建立 Run 所屬的 Skill 與 Test Case 固定在路徑，最多仍只記住兩個 id；可替換的 Version 留在 query，不把三個識別都塞進 search params。

---

## 2. 導覽：三層，第一層是穩定平台空間

### 2.1 全域（`RootLayout`，每一頁都有）

| 位置                                      | 項目                                                                                                               | 到哪裡                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| 標題                                      | `Skill Hub`                                                                                                        | `/`；首頁就是可瀏覽的 Skill Catalog，不因登入狀態改變目的地                                |
| 全域搜尋                                  | 離開 Catalog 後顯示「搜尋小工具或描述任務」；`/` 由 Catalog 頁自己的完整搜尋取代，不重複兩份表單                   | `/` 加 `q`                                                                                 |
| 主要導覽（`<nav aria-label="主要導覽">`） | 工作台、探索、資產庫、Studio（旗標）、活動、發佈                                                                   | `/workspace`、`/`、`/library`、`/workspace/creations`、`/activity`、`/workspace/downloads` |
| 頁尾                                      | 回報問題（面板，非路由）、資料保存政策、帳號與刪除、**Build 識別碼**（`<details>`，非路由；IA-11）                 | `/policy`、`/workspace/account`                                                            |
| 右上                                      | `AuthControls`（未登入時是「使用 GitHub 登入」）；**`GET /me` 的 `operator` 為真時多一個「後台」**（`02:OPS-001`） | 外部 `/auth/github/login`；`/admin`                                                        |

「你在哪裡」不靠 `activeProps`：router 自己在相符的連結上標 `data-status="active"` 與 `aria-current="page"`，視覺與語意各一半，樣式在 `styles/layout.css` 的 `.app-nav`。

### 2.2 頁內連結圖（誰指向誰）

從 `pages/` 與 `components/` 的 `to="…"` 讀出，自我連結不計：

```
Home ───────────► /compare, /skills/$id, /workspace/import, /library#create
WorkspaceHome ──► /, /activity, /skills/$id, /skills/$id/versions/$id, /lab/test-cases/$id,
                  /runs/$id, /workspace/creations, /workspace/import,
                  /library
Compare ────────► /, /skills/$id
SkillDetail ────► /skills/$id/files, /skills/$id/versions/$id, /lab/test-cases
SkillFiles ─────► /skills/$id, /skills/$id/versions/$id, /lab/test-cases
SkillVersion ───► /skills/$id, /skills/$id/files, /skills/$id/package,
                  /skills/$id/versions/$id, /lab/test-cases, /workspace/downloads
ImportSkill ────► /skills/$id
Packaging ──────► /skills/$id, /skills/$id/files, /skills/$id/versions/$id,
                  /lab/test-cases, /workspace/downloads
PublishingWorkspace ► /p/$publisher/$name, /skills/$id, /library
WorkspaceSkills ► /skills/$id, /skills/$id/files, /skills/$id/package,
                  /lab/test-cases, /workspace/runs, /workspace/downloads,
                  /workspace/account, /workspace, /policy
Activity ────────► /runs/$id, /workspace/creations, /workspace/downloads, /library
WorkspaceRuns ──► /activity, /runs/$id, /skills/$id, /skills/$id/versions/$id,
                  /lab/test-cases/$id, /lab/test-cases, /workspace
TestCases ──────► /lab/test-cases/$id, /lab/test-cases/$id/datasets, /skills/$id/test-cases/$id/runs/new, /runs/$id,
                  /runs/$id/compare, /skills/$id, /skills/$id/files, /lab/graders
CheckEditor ────► /lab/graders                （渲染在 /lab/test-cases/$id 的驗收條件之內）
EvaluationGraders ► /lab/test-cases
DatasetUpload ──► /lab/test-cases/$id, /skills/$id, /skills/$id/files,
                  /skills/$id/versions/$id
RunPreflight ───► /lab/test-cases, /runs/$id, /runs/$id/compare, /skills/$id, /skills/$id/files
RunTrace ───────► /runs/$id/compare, /lab/test-cases, /skills/$id,
                  /skills/$id/files
RunCompare ─────► /skills/$id/test-cases/$id/runs/new, /runs/$id, /lab/test-cases, /skills/$id,
                  /skills/$id/files
EvaluationPanel ► /skills/$id/test-cases/$id/runs/new, /skills/$id
                                              （渲染在 /runs/$id 之內）
WorkspaceAccount► /policy, /library, /workspace/{runs,downloads}
DataPolicy ─────► /library, /workspace/{runs,downloads,account}
GenerateSkill ──► /skills/$id                 （旗標後面的元件，§2.4）
GeneratedNotice ► /lab/test-cases             （同上；尚無 Test Case 時先建立情境）
CreateHub ──────► /, /workspace/import        （渲染在 /library 之內）
CreationSession ► /lab/test-cases, /skills/$id/test-cases/$id/runs/new, /runs/$id,
                  /skills/$id/versions/$versionId, /library
                                              （渲染在 /workspace/creations 之內）
AdminSettings ──► /admin/agents
```

> **`/library` 的新增入口（`features/creation/components/CreateHub.tsx`）。** 它把三條接納路徑收在同一處：**匯入現成的套件** → `/workspace/import`、**從 Catalog Fork** → `/`（沒有封測邀請的帳號，入口旁直接說 Fork 需要邀請；有邀請或沒有名冊的部署不顯示）、**依任務描述創作** → 旗標後面的 Studio（§2.4），不新增邊。入口的視覺權重依 [system.md §4.6.3](system.md)；首頁的 hero 指著 `/library#create`。
>
> **形狀由資產庫空不空決定**：空的時候先說明這是空清單，再用完整卡片解釋每一條接納路徑；有內容時，Skill 卡片先回答「我擁有什麼」，新增方式收成清單後方的一條入口帶。讀取中或失敗不渲染新增入口，避免把未知冒充成空。兩種形狀的 DOM 順序都讓答案在動作之前。
>
> **旗標由入口所在畫面透過既有 hook 讀取**：`RootLayout` 只在 `generate_skill` 開啟時顯示 Studio；`WorkspaceSkills` 以 prop 把兩個創作旗標傳進建立區；`WorkspaceHome` 只有在兩個旗標都開啟時才掛載最近會話查詢。`ia.test.ts` 的 `FLAG_OFF_ASSERTED` 名冊以呼叫旗標 hook 的檔案為鍵。

> **這張圖沒有直接對帳**，所以改連結時也要更新它。`ia.test.ts` 遞迴掃描 `src/` 的頁面與元件，排除測試與明列的組裝檔；§2.3 的反向連結數依這份掃描計算，只畫頁面會漏掉元件提供的入邊。機器檢查範圍見 §5.4。

### 2.4 條件入口（旗標後面的入口）

**這一節是 §1 那張表看不到的一整條軸。** 一個藏在 feature flag 後面的入口**不新增路由，也可能不新增任何連結**——它只是在某些人的畫面上多出一塊。純粹看網址的檢查抓不到它。

| 旗標             | 來源                                                                                                           | 出現在                                                                                                                                                                           | 不出現在                                                                                                                                                            |
| ---------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `generate_skill` | `GET /me` 的 `features`（[`useGenerateEntryPoint`](../../apps/web/src/features/creation/generate.service.ts)） | 搜尋確認 `no_results` 後的任務續作（同一任務重讀或改篩選仍保留）、`/library` 新增區、全域 Studio 空間；與 `creation_skill` 同時開啟時，首頁可返回已存在且仍可操作的會話          | **搜尋框旁邊的等重動作**——Catalog 仍先搜尋；首頁不提供開始新創作的入口，沒有可續作會話時也不渲染空卡                                                                |
| `creation_skill` | `GET /me` 的 `features`；`WorkspaceSkills`、`WorkspaceHome` 與全域殼層讀取                                     | `/library#create` 內的互動創作入口、首頁的既有會話續作，以及全域殼層授權後由 Activity 顯示的既有 Creation Session 續作連結；三處仍須 `generate_skill` 同時開啟，三種素材共用會話 | 未啟用部署與封測曝光限制中的使用者；預設關閉；首頁不把最近 50 筆清單冒充完整 Activity；Activity 可顯示 owner 狀態，但殼層未授權時不提供 Studio 入口                 |
| `clean_mode`     | `GET /me` 的 `features`（[`useCleanMode`](../../apps/web/src/core/session/me.service.ts)）                     | 每一頁 `<main>` 的第一個元素（[`CleanModeNotice`](../../apps/web/src/app/shell/CleanModeNotice.tsx)，掛在 `router.tsx` 的 `RootLayout`）                                         | 匿名訪客的畫面——`GET /me` 要求 session，`/` 與 `/skills/$id` 未登入可見，PORT-003 今天只對已登入者成立（[淨測試模式](../adr/README.md#淨測試模式) 待決策 1 待敲定） |

**`clean_mode` 這一列是揭露不是入口**：它不帶使用者去任何新地方，只是在已經看得到的畫面上多說一句「這個部署沒有什麼」——上面 `generate_skill` 那一列的「出現在／不出現在」欄位問的是「使用者能不能從這裡走到一個新功能」，這一列的欄位問的是「使用者能不能看到這句話」，兩者是不同的問題，讀這張表時不要用入口的規矩讀這一列。

**`operator` 不是一個旗標**。`/admin/*` 的入口以 `GET /me` 的**頂層** `operator` 欄位分岔，不經過 `features`：它回答的是「你是誰」，不是「這個部署開了什麼」，所以它不在上面那張表，也不在 `ia.test.ts` 掃 `features?.` 的範圍裡；它的規則在 §0.1 R2。前端的判斷只決定畫不畫，**擋人的是每一條 `/admin/...` 端點各自的 `RequireOperator`**——member 直接打網址，看到的是與不存在的網址同一頁（`RouteNotFound`）。

**旗標從 `GET /me` 讀，不是 build 時的常數**，而這是[從描述生成 Skill](../adr/README.md#從描述生成-skill) 那條邊界唯一守得住的形狀：同一份 build 要同時服務看得到與看不到的兩群人。理由：**封測受測者一旦遇到「搜不到 → 生成一個」，`01` §11.2 漏斗第一段量到的就是另一件事，而那個數字只有一次機會、十二個人。**

---

### 2.3 反向連結數（進得來的路有幾條）

**§0.1 R3 的證據，逐列由機器算出來的**（`ia.test.ts` 遞迴掃描 `src/` 頁面與元件的 `to="…"`，以不同來源檔計數，導覽列不算——一個**只**從導覽列進得去的頁正是這張表要找的東西，把導覽算成一條邊就會把它抹掉）。

|  入邊 | 位址                                                                                                                                                                                                                                                                   | R3                                                                                                                                                |
| ----: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **0** | （無）                                                                                                                                                                                                                                                                 | ✅ 沒有孤兒頁                                                                                                                                     |
| **1** | `/compare`、`/lab/test-cases/$testCaseId/datasets`                                                                                                                                                                                                                     | ✅ 兩項都是 R3 的「具名」那一支（IA-7）：每一頁都要求一個**只有一個地方產得出來的脈絡**，第二條入邊得先發明一個脈絡才畫得出來，逐項理由見 §5 IA-7 |
|     2 | `/workspace`、`/workspace/account`、`/workspace/creations`、`/policy`、`/runs/$runId/compare`、`/admin`、`/admin/accounts`、`/admin/dispatch`、`/admin/rosters`、`/admin/model-budgets`、`/admin/settings`、`/admin/graders`、`/admin/cost-statistics`、`/lab/graders` | ✅                                                                                                                                                |
|     3 | `/skills/$skillId/files`、`/skills/$skillId/package`、`/p/$publisher/$name`、`/workspace/runs`、`/admin/skills`、`/admin/audit-log`、`/admin/trends`、`/admin/exposure`                                                                                                | ✅                                                                                                                                                |
|     4 | `/workspace/import`、`/skills/$skillId/test-cases/$testCaseId/runs/new`                                                                                                                                                                                                | ✅                                                                                                                                                |
|     5 | `/lab/test-cases/$testCaseId`                                                                                                                                                                                                                                          | ✅                                                                                                                                                |
|     7 | `/`、`/library`                                                                                                                                                                                                                                                        | ✅                                                                                                                                                |
|     8 | `/runs/$runId`                                                                                                                                                                                                                                                         | ✅                                                                                                                                                |
|     9 | `/workspace/downloads`、`/admin/agents`                                                                                                                                                                                                                                | ✅                                                                                                                                                |
|     9 | `/lab/test-cases`                                                                                                                                                                                                                                                      | ✅                                                                                                                                                |
|    12 | `/skills/$skillId/versions/$versionId`                                                                                                                                                                                                                                 | ✅                                                                                                                                                |
|    16 | `/skills/$skillId`                                                                                                                                                                                                                                                     | ✅ 全 app 的匯流點                                                                                                                                |

> **「導覽列不算一條入邊」不是計數細節，是這張表的用途。** 外部審查要求刪掉 `features/workspace/skills/WorkspaceSkills.page.tsx` 頁尾的「這個工作區的其他清單」，理由是那四條連結與導覽列 100% 重複——**那是事實**。擋下它的正是這條計數規則：整塊刪掉會讓 `/workspace/runs`、`/workspace/account`、`/policy` 各從 2 掉到 1 條頁內入邊，一次生出三個只從導覽列進得去的頁。
>
> **其餘各列會無聲過期。** 機器只雙向比對 0 與 1；`/workspace/downloads` 與 `/workspace/runs` 都曾經在這張表上多掛一條，過期了好一陣子沒有人發現。改了連結就要回來重數這張表。

**0 與 1 這兩列由測試雙向比對**：多一個孤兒會 FAIL，把孤兒修好了而沒改這張表也會 FAIL。其餘各列是同一次計算的輸出，改了程式就會在這裡看到差異。

---

## 3. 命名

> **沒有第三套用語。** 命名規則定的是**概念的中文名**（「試跑」是一次 Run），它沒有禁止在畫面上用 `Run` 這個字，而 AGENTS.md 的慣例本來就保留它。把「UI 用 Run、文件用試跑」寫成用語衝突，是把**翻譯**當成了**分類**。

| 概念                       | 受控中文名   | UI 用什麼                                                                     | 合規                                                                                                                       |
| -------------------------- | ------------ | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 可採用的 Agent Skill       | 小工具       | 首頁、匯入、比較與套件頁以「小工具」顯示                                      | ✅ 程式與契約中的 `Skill` 識別保持不變                                                                                     |
| 一次 Run                   | 試跑         | `試跑結果`／`試跑比較`                                                        | ✅ 程式與契約中的 `Run` 識別保持不變，兩個標題都說出了自己回答什麼                                                         |
| 跨物件工作投影             | 活動         | `活動`；Run-only 保存檢視為 `試跑活動`                                        | ✅ `/activity` 只合併五個 owner 已分類的 facts；任何來源失敗都不呈現本次請求的部分結果，來源物件的完整證據仍留在自己的頁面 |
| Trace                      | 執行證據     | `執行紀錄`（`/runs/$id` 的 h2）                                               | ✅ 是那一頁的一個區塊，不是一個位址                                                                                        |
| Evaluation                 | 成果判定     | `任務判定`（同頁 h2，排在最前）                                               | ✅ 同上                                                                                                                    |
| 不可變內容快照             | Skill 版本   | 版本選單、`?version=`                                                         | ✅                                                                                                                         |
| 單一不可變內容快照的工作區 | 精確版本     | `版本與發佈`                                                                  | ✅ 以 Skill 與 Version 兩個 id 形成可分享脈絡；不把它稱為草稿或 Release                                                    |
| 試跑情境                   | 試跑情境設計 | 清單為 `測試題`，單筆頁為該測試題名稱                                         | ✅ 程式與契約中的 `Test Case` 識別保持不變                                                                                 |
| 資料集                     | —            | `<Test Case 名稱> 的 Dataset`（`/lab/test-cases/$testCaseId/datasets` 的 h1） | ✅ **IA-8 已修正**；標題同時說出物件與所屬脈絡                                                                             |

**R5 的現行違規只剩一項**。`/compare` 與 `/skills/$skillId/package` 的標題為名詞（`小工具比較`、`小工具套件`）：

| 位址                | `<h1>`       | 承載檔                                          | 處置                                                                             |
| ------------------- | ------------ | ----------------------------------------------- | -------------------------------------------------------------------------------- |
| `/workspace/import` | `匯入小工具` | `features/creation/import/ImportSkill.page.tsx` | §5 IA-8 裁定留著、不排工——那一頁的**網址本身**也是動作，改它是路由遷移不是改標題 |

`/compare` 的 `小工具比較` 與 `/runs/$runId/compare` 的 `試跑比較`（`features/runs/compare/RunCompare.page.tsx`）同形；兩者是不同的頁，比的東西也不同。

Catalog landing `/` 的 `<h1>` 是名詞化的產品承諾 `探索能直接採用的 Agent 小工具`；搜尋結果狀態使用 `搜尋 Agent 小工具`（`features/catalog/home/components/SearchHeroForm.tsx`）。搜尋是縮小同一座商品格線的工具，精選與已收錄由卡片標記區分，不另拆書架，匯入或建立也不與搜尋並列。`/` 是登入前後一致的產品首頁；`/workspace` 是「工作台」，只負責續作與跨物件注意事項，兩者不共用責任。

**R5 沒有機器**（見 §0.1），所以這張盤點表與程式的一致性只能靠人比，而這一格會無聲過期。

---

## 4. 網址承載的狀態

**判準（現行實作實際遵守的）**：一個狀態值得進網址，當它是**「你在看哪一份東西」**；不進網址，當它是**「你偏好怎麼看」**。

**這張表由 [`ia.test.ts`](../../apps/web/src/guards/ia.test.ts) 雙向比對 `router.tsx` 的 `validateSearch`**，所以第二欄要逐個列全、不能用刪節號。多一個參數沒補列會 FAIL，刪了參數沒改表也會。

| 位址                                               | search param                                                                                                                                                                                    | 進網址的理由（取自 `router.tsx`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                                | `q`、`correction`、`script`、`validation`、`agent`、`tier`、`category`、`compare`                                                                                                               | 搜尋條件即所看之物。`correction` 保存使用者確認的五欄意圖與關鍵詞 JSON，篩選仍由既有參數承載；重載與分享時直接使用修正版，不重新分析。修正版無效時明確報錯，不偷偷退回原句；不在列舉內的值直接丟掉，讓手改的網址落在未篩選清單而不是錯誤頁。<br>**`compare` 是後來加入的**，逗號分隔，與 `/compare?ids=` 同一個形狀。**它不是一條新規則，是既有那條規則的另一半**：`/compare?ids=` 把選擇放在網址上，讓一次比較可以被連結、撐得過重新整理（DISC-009），而產生那份選擇的上一步把它放在 `useState` 裡——同一份東西，晚一步撐得過重新整理，早一步撐不過，於是 DISC-009 自己的工作流「比較 → 上一頁 → 換掉一筆 → 再比較」每走一次都要重新勾兩個。<br>**原本提的是把 `q` 放到 `/compare` 上，那個修法被 R4 擋掉並且沒有做**：`q` 對 `/compare` 既不是「你在看哪一份東西」也不是偏好，是「你從哪來」，而 §0.2 只收「R 的推導前提在這裡不成立」。**而且它的前提本來就不成立**——`submitSearch` 是 `replace: true`，瀏覽器上一頁本來就回得到 `/?q=…`；遺失的一直是勾選。<br>**`category`**（PDM-001 的三個架位，自 migration 0053 起是平台欄位）。**進網址的理由是 R4 的「你在看哪一份東西」那一邊**：一個類別是目錄的一段——「文件類的 Skill 有哪些」是一個回答得完的問題，把網址貼給別人，他看到的就是那一段——而不是一種看法；反面同時成立，換一個類別換掉的是清單的內容，不是它的呈現方式。<br>**同一個參數由兩個控制項寫**：搜尋框下方那一列分類 chip（快捷，帶伺服器數出來的筆數）與篩選列裡的「類別」select（與其他五個維度並列）。**它們不是兩個狀態**——`?category=` 只有一份；兩個控制項對同一件事講不同的話，是這一頁已經出過事的形狀（「清除所有篩選」曾經漏掉 `agent`）。<br>**不收 `unassigned`**：那是一列在沒有人給它類別時的回答（畫面上是型別化的缺席詞，`02:DISC-004`），不是一個架位。`05` R-19 決定使用者自行匯入的 Skill 如何取得類別之前，那個狀態會一直在 |
| `/compare`                                         | `ids`                                                                                                                                                                                           | DISC-009：比較要能被連結、能撐過重新整理                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `/skills/$id/package`                              | `version`                                                                                                                                                                                       | PACK-001／002：版本是路徑之外的另一個「哪一份」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `/workspace/creations`                             | `session`（須為 UUID）                                                                                                                                                                          | 目前正在續作哪一場可變創作會話；選擇歷程或建立成功都改寫同一個值，重載後向伺服器取回該 session 的最新 revision。它不把 revision 放進網址，也不把 session 當成正式 Skill Version                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `/workspace/downloads`                             | `artifact`（須為 UUID）、`publication`（須為 `發佈者/名稱`）、`bundleVersion`（須為 UUID）                                                                                                      | 發佈與交付空間裡正在續接哪一筆保存紀錄或哪一個 Bundle 成員版本。`artifact` 指向一個不可變打包成品，`publication` 指向一筆 Skill Publication，`bundleVersion` 指向使用者剛選定且 owner 版本清單確實包含的不可變 Skill Version；三者都只使用 owner API 已回傳的識別，不把 Workspace 識別或前一頁脈絡塞進網址。打包、公開取得或 Bundle 匯出一旦收到 `artifact_id`，產生結果的連結就必須帶回該值；版本內的 Publication 操作同樣使用回應中的 `publisher/name`；「加入 Bundle」則保留當下的精確 Version，不得只把人送到泛用清單，也不得改選最新版本。資料成功載入且找到精確項目後才定位；成功載入但找不到時說明目前工作區找不到這筆，讀取失敗仍是讀取失敗。兩個以上參數同時出現是含糊連結，頁面不任選一筆，也不移動焦點。Bundle Publication 不在 `/me/publications`，不由這一批參數假裝支援                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/skills/$skillId/test-cases/$testCaseId/runs/new` | `version`、`against`                                                                                                                                                                            | TEST-008／009：Skill 與 Test Case 是建立 Run 的固定工作脈絡；只有可替換的 Version 留在網址狀態並由頁面選擇。`against` 是改版前那次 Run：從改善建議建立新版本後重跑同一題時帶著它，試跑開始後頁面多給一條到 `/runs/$id/compare?against=` 的連結，讓使用者自己確認建議有沒有真的改善；它不改變確認流程，也不自動開跑                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/lab/run`                                         | `skill`、`version`、`test_case`                                                                                                                                                                 | 舊深連結的相容輸入；帶齊 Skill 與 Test Case 後改寫成上列 canonical URL，沒有足夠脈絡時回到 Test Case 清單或單筆，不渲染第二份 preflight                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/lab/test-cases/$testCaseId/datasets`             | `version`（須為 UUID）                                                                                                                                                                          | Test Case 已固定在路徑；精確 Version 留在網址，讓 Dataset、Test Case 與後續 preflight 共用同一個不可變版本脈絡                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/lab/datasets`                                    | `test_case`、`version`（後者須為 UUID）                                                                                                                                                         | 舊深連結的相容輸入；有 Test Case 就改寫成上列 canonical URL，沒有就回到 Test Case 清單，不渲染第二份 Dataset 畫面                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/lab/test-cases`                                  | `skill`、`version`（皆須為 UUID）                                                                                                                                                               | 「此 Skill／Version 的 Test Case」那條連結要的東西；`version` 會跟著進單筆 Test Case 與 preflight，不改變清單本身的 owner scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `/lab/test-cases/$testCaseId`                      | `version`（須為 UUID）                                                                                                                                                                          | 從精確版本進來時保留不可變版本脈絡，讓「用這一題試跑」送往同一版 preflight                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/runs/$id/compare`                                | `against`                                                                                                                                                                                       | EVAL-003：對照的另一次 Run 在網址裡，比較才能被連結                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `/runs/$id`                                        | `evaluation`、`events`                                                                                                                                                                          | **這一格曾經寫「無」而且從來沒有更新過。** 一般／進階模式確實不在網址上（IA-4 的裁定，R4），但那不代表這一條路由沒有 search param——它有兩個，而且兩個都是 R4 的另一半「你在看哪一份東西」：`evaluation` 指名這次 Run 的某一份不可變判定（[資料所有權與核心基礎設施](../adr/README.md#資料所有權與核心基礎設施)／[評估判定與 Judge 信任邊界](../adr/README.md#評估判定與-judge-信任邊界)；沒有它，被取代的舊判定連不出去，而重新評估過的 Run 的「目前判定」是另一個判定），`events` 是進階 Trace 的游標堆疊，讓事件流的第 7 頁貼得出去也撐得過重新整理。<br>**這一格是本節補上機器的直接原因**：文件說「無」，程式說「兩個」，而在那之前沒有任何東西會 FAIL                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/admin/skills`                                    | `q`                                                                                                                                                                                             | 你在治理哪一個 Skill（`02:OPS-004`）：一個 UUID 就是那一個，其他字串是名稱片段；清單上「處理這一個」把 `q` 換成那個 UUID，所以處理中的那一個可以連結、撐得過重新整理                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `/admin/exposure`                                  | `publication`                                                                                                                                                                                   | 你在審哪一個發佈物（`02:DISC-007`）：`發佈者/名稱` 這一對就是那一筆；清單上「審這一筆」把它放進網址，所以審到一半的那一筆可以連結、撐得過重新整理；不是這個形狀的值丟掉、回到只有清單                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/admin/trends`                                    | `days`                                                                                                                                                                                          | 你在看哪一段資料（`02:OPS-008`）：7、30 或 90 天，其他值丟掉、回到預設的 30；分享出去的連結重現同一段                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/admin/agents`                                    | `status`（已解決、已忽略、已自行恢復三種）、`finding`（須為 UUID）、`proposal`（須為 UUID）、`proposal_view`（待核准、處理中、最近結案三種）、`proposal_offset`（非負整數）、`run`（須為 UUID） | 平台 Agent 的待辦收件匣與提案（`02:OPS-012`、`02:OPS-013`）：`status` 是你在看哪一疊已關閉的事，沒有它就是待辦（待處理與處理中）；`finding`、`proposal`、`run` 各是正在打開的待辦、提案與執行；`proposal_view` 與 `proposal_offset` 指明提案清單的工作位置，沒有時從待核准的第一頁開始。這些都是「正在看哪一份東西」，可連結且重整後不遺失；不合形狀的值丟掉，回到預設                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

**其餘十七條路由沒有 `validateSearch`**（33 條路由減去上表的 16 條）（`/skills/$id`、`/skills/$id/files`、`/skills/$id/versions/$versionId`、五條不含網址狀態的 `/workspace` 與 `/workspace/*`、`/policy` 等）：它們回答的問題完全由路徑決定，所以上表沒有它們的列——多列一條會 FAIL。

**永遠不進網址的一項**：Provider 的臨時 id。平台的 `run_id` 是唯一識別（鐵律 10）。

**第二項：別人的 email。** `/admin/accounts` 回答的是「你在查哪一個帳號」，照 R4 該進網址；但那個值是別人的 email，而網址會進瀏覽器歷史，也會隨連結被分享出去（`02:OPS-002`）。所以它刻意沒有 `validateSearch`，email 只留在輸入框裡。這是 R4 一個有名字的例外，不是遺漏；查到之後要分享的是 workspace id，那不是個人資料。

**外部對照**：另一個團隊的內部平台把「你在看哪一種版本庫」放在路徑段（`/version-repository/schedules`）而不是分頁狀態，貼出去的連結落在同一個分頁——R4 的「哪一份東西」那一半，做法與我們的 `?category=`／`?tier=` 同一個判準，只是用路徑段而不是 search param。**它同時把「開發／部署」這個全站環境切換放在側欄、不進網址**——那與我們 IA-4 的爭議是同一題（一個會改變整頁內容的切換，收件人打開連結看到的和寄件人不一樣），所以不是可借的做法，是同一個缺口的另一個實例。

---

## 5. 維護與驗證

本文件的現況清單、主要導覽、條件入口、反向連結數與網址狀態表，必須與 `router.tsx`、`RootLayout.tsx`、各頁連結及 `validateSearch` 同批更新。§1～§4 是盤點，不是把未落地目標提前寫成路由。

### 5.1 維護規則

- 新路由先確認它回答一個問題、屬於正確的物件脈絡，並決定是否需要偏離帳。
- 新的 `features?.<name>` 使用點必須在 §2.4 具名；旗標關閉時不得留下可誤解的入口。
- 新的 `validateSearch` 路由與每個參數必須在 §4 列出；閱讀偏好不進網址。
- 修改頁內連結後，重數 §2.3；只有 0 與 1 入邊由機器雙向比對，其餘列仍須更新。
- 相容導向不是新的畫面；它必須保留必要脈絡並導向 canonical URL。
- 目標模型中尚未實作的空間不得加入 §1～§4，直到程式、測試與本檔一起落地。

### 5.2 IA 結論與驗收

**IA-1 探索是穩定空間。** Catalog 維持登入前後一致的探索入口；搜尋、比較與採用不得被工作台、一次性建立動作或帳號狀態取代。

**IA-2 工作區前綴不定義領域。** `/workspace`、`/lab` 與 `/admin` 表示提問者與工作情境；路由表仍以價值流與物件脈絡分組，新增單筆位址依 R2 判定。

**IA-3 Run 頁同時回答執行與成果。** `/runs/$runId` 必須保留 Run、Trace 與 Evaluation 的分別；比較頁與重新試跑只能續接明確 Run、Skill、Version 與 Test Case。

執行與進度中的已知狀態使用明列的中文標籤；未在名冊中的識別保留原始文字供核對，不套用其他狀態的名稱或完成判斷。狀態的事實來源仍是平台。

營運趨勢的未知統計分類也保留原始識別，圖說與輔助技術標籤使用同一個名稱。

**IA-4 URL 只保存可分享的脈絡。** 物件、精確 Version、比較對象與可重開的游標可進網址；閱讀模式、展開狀態與個人偏好不得進網址。新增參數必須通過 §4 雙向對帳。

**IA-5 導覽只列穩定空間。** 主要導覽可到工作台、探索、資產庫、旗標後的 Studio、活動與發佈；匯入、建立 Test Case、開始 Run、打包與下載維持脈絡內指令。

**IA-6 窄螢幕不移除資訊架構。** 主要導覽與其鍵盤順序仍可掃讀；必要時在其自身 rail 內捲動，不以折疊選單隱藏平台空間。

**IA-7 單一路徑必須具名。** 只有需要唯一產生脈絡的畫面可維持一條頁內入邊，並在 §2.3 說明；其餘畫面至少兩條頁內入邊，0 與 1 入邊由守衛對帳。

**IA-8 標題說明物件與脈絡。** 頁面標題不得以「詳情」「管理」「中心」等容器詞代替回答；依附資源必須說明其 owner，例如 Test Case 的 Dataset。

**IA-9 相容導向不創造第二個流程。** 舊網址保留必要識別後導向 canonical URL；資訊不足時回到能補足脈絡的清單或單筆，而不是渲染另一份頁面。

**IA-10 篩選與搜尋有明確作用範圍。** 一個控制項只能改變它具名的清單；同一狀態由多個控制項操作時共用同一份網址或頁面狀態，清除也必須涵蓋全部維度。

**IA-11 Build 與資料權益是全域揭露。** Build 識別碼、資料保存政策、帳號與刪除入口屬於殼層揭露，不新增路由責任，也不得在窄螢幕或工作台中消失。

**IA-12 條件入口是產品表面的一部分。** 每個 `features?.<name>` 的使用點都要在 §2.4 記錄其來源、可見處與不可見處；旗標關閉時不留下替代入口、空狀態或導覽繞行。

### 5.3 現行邊界

`/library` 與 `/activity` 是現行平台空間；`/workspace/creations` 仍受旗標控制。`/releases`、全域命令列與更完整的 Studio 旅程仍屬目標，不可在現行導覽或路由清單中宣稱已上線。

### 5.4 機器檢查

[`ia.test.ts`](../../apps/web/src/guards/ia.test.ts) 應維持以下對帳：§1 路由、§2.1 主要導覽、§2.3 的 0／1 入邊、§2.4 的 feature flags，以及 §4 的 search params。文件與程式任何一側先變更，都應讓另一側在同一批變更中恢復一致。

### 5.5 讀取與操作結果

互動創作的需求確認須同時列出評估案例的名稱、完整輸入與逐條驗收條件，確認按鈕說明這些案例也在確認範圍內。未提供案例的舊會話如實顯示缺席，不暗示已有正反兩面的評估。確認命令仍只引用平台持有的會話 revision，不由前端提交另一份案例內容。

執行前確認在頁面入口把 Skill、Test Case 與 Version 的 UUID 統一成小寫，網址只改 UUID 大小寫時仍是同一份試跑脈絡，沿用已讀摘要與已提交的建立結果，不因此重讀權限、重送確認或另建 Run。平台回傳的測試題所屬 Skill 與版本清單也以不分大小寫的 UUID 核對；這不改變名稱或權限摘要雜湊的比對。版本選單只更新網址中的版本，不改所屬 Skill 與 Test Case 的路徑，焦點與捲動停留在選單。換成不同 UUID 的版本時，先前結果仍具名指向原版本，目前版本須重新讀取摘要並由使用者明確確認後才可開始。

測試題、版本清單或權限摘要正在重讀或等待連線時，執行前確認撤下舊摘要與開始入口，顯示目前等待的資料；測試題與版本歸屬核對完成後才讀取摘要，不以快取資料跳過核對。可重讀的失敗提供該資料的重試，成功後只能確認新讀到的摘要。權限變更等開始拒絕結果也接續到可見的原因；等待期間已移動焦點時保留使用者的位置，不自動再次確認或建立 Run。

測試題詳情共用同一份讀取檢查：回應須對上請求的 Test Case，所屬 Skill 識別與必要欄位須可讀，驗收條件、選填檢查樹、Rubric 與模擬使用者資料須具備可供操作的結構。條件識別重複、資料缺漏或結構錯誤時，詳情、Dataset 與執行前確認均顯示測試題讀取失敗並提供重試，不把缺漏補成空清單，也不依另一題的識別建立連結或送出操作。合法的空清單、尚未確認條件、缺席的選填 Rubric 與額外欄位保留原意；結構檢查不取代平台的長度、數量、檢查種類與授權驗證。

匯入成功摘要只計算可確認且互不重複的小工具與版本；UUID 不分大小寫核對，同一個 Skill 或 Version 在一次回應重複出現時，不逐列累加成功筆數。單一 Skill 來源至多描述一個已匯入或被拒候選，Plugin 資訊只屬於 Plugin 來源。回應結構或這些關係矛盾時，201 保留為結果未確認，提供另開資產庫核對，不能直接刪去重複列後宣稱成功；422 保留拒絕狀態但說明完整檢查細節無法讀取，不把矛盾清單當成沒有任何版本變更的證據。來源草稿保留，不自動重送。不同 UUID、既有版本沿用與合法的多工具來源仍完整列出，缺少選填 Plugin 資訊本身不構成失敗。

匯入來源選為上傳 zip 時，須先選擇非空檔案才能送出。未選檔、空檔案與超過部署上限各自在檔案欄位說明，送出按鈕連到同一個停用原因；不建立匯入請求。清空選檔即回到未選檔，不能沿用舊檔；改用網址時保留原有網址草稿，重新選擇非空且大小合規的檔案後才恢復送出。這只是本機輸入檢查，套件內容仍由平台做規格驗證與靜態掃描，不把非空當成有效 zip 的證明。

活動清單只在回應明示完整、五個約定來源各出現一次，且每筆資料可讀時顯示完整來源與工作摘要。缺來源、重複來源、無法辨識的分類、缺少狀態文字或已知種類的續作資料無效時，顯示讀取未知，不推論為沒有活動。首次或整份重讀失敗時撤下舊清單；載入更早活動失敗時可保留已載入範圍，標明尚未讀完，重試同一游標。來源失敗明細只接受非空、可辨識且不重複的來源證據；格式不完整時使用一般未知提示，不過濾成一份看似確定的來源名單。新活動種類仍保留可讀的事實；續作只使用已驗證的已知目標，否則顯示目前沒有可用入口。Studio 續作仍須殼層授權。

一般讀取與寫入失敗使用共用的 `ReadFailure`：401 顯示需要登入，其他失敗以介面語言說明，並在可重讀時提供重試。登入、登出與有型別化拒絕結果的操作沿用具名的個別處理；例外由 [`design-system.test.ts`](../../apps/web/src/guards/design-system.test.ts) 的 `OWN_FAILURE_COPY` 名冊管理。不得直接把伺服器的英文錯誤當成操作指引。

匯入與一次生成的等待提示不把關閉分頁或連線中斷當成取消成功；離開後先在資產庫核對結果，再決定是否重送。一次生成的成功回應須具備有效的 Skill、Version 識別與版本資料、契約範圍內的嘗試次數及模型來源欄位。回應不明、網路或伺服器錯誤時保留任務草稿，顯示結果尚未確認並提供另開資產庫核對的入口；資產快取標為需更新，已顯示的失敗紀錄與額度重新讀取，不把重讀當成重送或取消證明。結果取得可見焦點，等待期間已移往其他操作時保留使用者的位置；生成入口仍受既有旗標與曝光限制控制。

一次生成的拒絕結果保留可讀的逐字檢查細節；嘗試次數只有符合契約範圍的整數才用來說明重試，缺少或不可讀時明示未知，不推斷未重試，也不保證相同描述必定得到相同結果。結果屬於上一次提交；「使用目前輸入重新生成」明示會使用目前的任務描述、流程圖與參考小工具，並共用主按鈕的讀圖等待與必填檢查，停用時就地說明原因。流程圖空檔案在本機拒絕，清空選檔會移除先前圖片；讀取期間維持選擇器停用，不把舊圖片帶入新的提交。圖片無效時兩個生成入口都停用，可重新選擇或明確移除流程圖；移除後焦點回到選檔欄位，讓使用者繼續以文字生成。

一次生成的寫入與額度／歷史讀取同時回覆 401 時，只在操作結果顯示一次登入提示；只有讀取要求登入時，使用共用的讀取提示。生成結果未知、其他拒絕與讀取登入需求分開保留，不因合併登入提示而隱藏操作結果。同一畫面的草稿仍可編輯，但重新登入會重新載入頁面，不能承諾自動保留目前文字、圖片與參考選擇；登入前明示限制，提供選取目前任務描述的操作，方便自行複製。選取不等於已複製，不寫入剪貼簿或持久化儲存，也不自動重送生成。

搜尋確認沒有接近結果且生成旗標開啟後，生成表單歸屬目前網址的搜尋任務。同一任務的搜尋重讀失敗、等待連線、修改篩選或後續讀到符合結果時，保留已出現的生成草稿、進行中請求與操作結果；這不代表最新搜尋仍沒有結果，須就地說明。尚未確認無結果的任務不因此新增生成入口。提交另一個搜尋任務時，以新任務建立獨立表單，不沿用舊輸入、圖片、參考選擇或晚到的操作結果；旗標關閉時整個入口仍不出現。離開頁面或重新載入不保存這份草稿，也不代表已取消平台上的生成，回來後先核對資產庫再決定是否重送。

一次生成的額度與失敗紀錄獨立讀取；重讀、等待連線或失敗時撤下各自的舊結論，提供具名的只讀重試並保留任務草稿，不重送生成。額度須包含非負的剩餘次數、安全整數限制與可解析的恢復時間；契約定義的 404 顯示此部署不適用免費生成額度，不補上未執行的上限。歷史清單缺少結構或任一發生時間不可讀時，不顯示部分清單；只有細節不完整時，保留該筆事件與時間，明示細節讀不到，不推斷模型呼叫次數、碰到上限或名稱衝突。相同時間的事件各自保留，兩個來源同時要求登入時只說一次；已確認的生成結果不因這些獨立讀取失敗而改說失敗。歷史紀錄重讀恢復後，焦點留在同一區塊，可按 Tab 接續清單；可讀的空清單明示目前沒有失敗紀錄，不讓重試焦點落到空白處。

Skill 與 Bundle 的發佈、撤回回應須符合 Publication 的資料結構，種類、狀態與公開位址須一致；發佈時若指定名稱，回應名稱須相同，若指定版本，最新 Release 須對上該版本，不能只在歷史中找到。Skill Version UUID 不分大小寫，Bundle 版本標籤依原值比對。無法確認的 2xx 回應視為操作結果未知，仍重讀目前狀態；重讀成功或重試讀取不清除未知提示，也不重送操作。可讀的操作回應不取代目前狀態的獨立讀取，後續讀取失敗不改說寫入已失敗。

Skill 的 owner 發佈讀取只接受 Skill 類型；每筆 Release 須包含其種類對應的版本識別資料：Skill 的 Version UUID 與版本序號，或 Bundle 的版本標籤。缺少時顯示讀取無法確認，隱藏舊的公開狀態與操作，不推論為尚未發佈或沒有 Release。版本是否已有 Release、工作區清單的 Skill 身分、以及 Catalog 最新 Release 的核對，均以 UUID 不分大小寫比對；Publication 與工作區清單的最新 Release 版本序號仍須一致，發佈者與 Publication 名稱保持精確比對。真正不同的版本不得借用最新 Release 的曝光判斷；歷史版本連結沿用 owner 回應的識別。曝光清單讀取失敗仍為未知，只能重讀，不把大小寫差異或讀取失敗說成不適用。

版本頁以 UUID 身分核對網址與 owner 版本清單，不因字母大小寫不同而拒絕同一版本；Skill 的讀取與畫面狀態以小寫 UUID 定位，版本續作入口沿用已選中清單項目的精確識別。只改網址大小寫時保留上傳檔案；同一版本清單回應只改 UUID 大小寫時，保留該版本的散布權勾選與目前焦點。真正切換版本仍重新確認散布權。交付套件須同時符合 Skill 與 Version UUID，不因大小寫漏列，也不混入其他小工具或版本。版本選單以相符項目的原值呈現，不自動觸發選擇；不同識別仍保留未知選項。打包頁的版本序號與最新標記採同一 UUID 比對方式；讀取失敗仍遵守未知狀態，不推論為沒有套件或最新版本。

所選版本與同一 UUID 的 Release 版本序號須一致；不一致時，隱藏發佈結論、Catalog 曝光結論與發佈／撤回操作，不把矛盾說成已有或尚無 Release。使用「重新讀取版本與發佈資料」一起重讀版本清單與 owner 發佈資料，對上後再取得曝光概覽；讀取期間暫停重複核對，焦點先移至「發佈」標題。任一來源讀取失敗時，使用該來源既有的未知狀態與只讀重試；恢復後才重新判讀，不自動重送發佈或撤回。

Skill 與 Bundle 的撤回確認帶出公開位址：停止新的公開取得與內容提供，既有取得副本、不可變版本與 Release 保留，可用同名重新發佈；其他公開項目與來源資產的刪除分開處理。發佈或撤回的回應未確認時，以項目名稱保留結果提示，不因自己的公開狀態、Bundle 概覽或版本清單讀取失敗、等待連線而消失，也不宣稱已完成重讀。讀取恢復只接續核對，不自動重送寫入。讀取與寫入同時要求登入時，由讀取提示說一次；再次詢問撤回清除上次撤回提示，切換 Skill 隔離前一個項目的操作結果。

Bundle 版本清單讀取失敗時，隱藏舊版本、公開資料與操作入口，保留正在送出的具名提示及其晚到的未知或拒絕結果；已收到的未知或拒絕結果在清單重試後仍保留。新提示取得焦點並完整進入固定頁首下方；使用者在等待時已移往其他操作，則保留其焦點。舊清單只維持同一項目的操作狀態，不作為目前版本可用或公開狀態的證據。版本清單正在重讀、概覽重讀但沒有 Bundle 寫入、或版本清單／概覽等待連線時，暫停相關公開操作。當概覽仍可讀時，個別 Bundle 的寫入及其共用概覽核對不鎖住其他 Bundle；版本清單重讀、概覽讀取失敗與等待連線的保護仍適用。同一 Bundle 的寫入尚未結束時，重新進入畫面仍停用重複操作；其他功能的背景寫入不算 Bundle 寫入。仍可讀取的不變版本可私人匯出。

同一畫面中的 Bundle 版本清單讀取失敗後恢復，保留使用者對該 Bundle、該不可變版本所勾選的散布權確認；其他版本與其他 Bundle 不沿用勾選。勾選只是尚未送出的輸入，不代表平台已確認可散布，也不跳過最新成員需求與發佈狀態的核對。恢復讀取不自動發佈，使用者仍可取消勾選或自行送出。

私人匯出以 Bundle 與不可變版本區分操作。版本清單讀取失敗時，保留具名的等待狀態、已收到或晚到的匯出結果；已確認回應的下載連結、到期時間與精確交付紀錄仍可接續，結果未知時提供交付紀錄核對入口。這些結果不代表舊版本清單目前可讀或可再次匯出。清單恢復不重送匯出，也不把其他版本或 Bundle 的結果套入；沒有操作結果的舊項目不顯示空白卡片。新結果定位尊重等待期間移往其他操作的焦點；匯出與清單讀取同時要求登入時，只保留讀取的登入提示。

發佈者名稱的註冊結果指向當初送出的名稱，編輯草稿不改寫未確認結果所指的名稱。註冊成功回應須包含可讀的建立時間，且名稱對上請求；無法確認時保留未知結果並重讀發佈者資訊。讀取失敗或等待連線時保留成功、拒絕或未知結果，隱藏未確認的註冊表單；恢復連線只接續讀取。成功回應與最新資訊讀不到分開說明，不把註冊改說成失敗；已收到成功回應而後續讀到未註冊時，提供重新確認入口，不再次開放註冊。讀取恢復並確認未註冊後，未知或拒絕結果的草稿可繼續編輯，由使用者決定是否重送；讀到已註冊時，以平台目前的名稱接續發佈。讀取與寫入同時要求登入時只顯示一次登入提示。送出時將焦點與視窗移到註冊所在區塊；等待期間若使用者移往其他操作，回應不再搶回焦點。

刪除整個 Test Case 的確認與結果都帶出測試題名稱。完成須由成功回應中的刪除旗標、非負安全整數的檔案數與契約欄位確認；零個檔案也顯示實際數字。草稿與檔案停止提供給新的試跑，實際儲存清理由平台處理，不宣稱位元組已立即清空；快照、歷史試跑紀錄、其他測試題與小工具版本保留。回應不明或內容無法確認時重讀同一 Test Case，並更新清單，不自動重送；重讀不可見或失敗時仍保留具名的未確認提示，不把缺席說成已刪除。核對尚未完成或等待連線時停用刪除並說明原因；連線恢復只接續讀取，不自動重送。讀取恢復後保留未儲存輸入，由使用者決定是否再次刪除。收到已確認成功回應後不再重讀已刪除的詳情，並提供回到清單的入口。從點擊確認起追蹤使用者焦點，結果取得可見焦點，等待期間已移往其他操作時保留使用者位置；切換 Test Case 隔離刪除提示、結果與晚到回應。

Test Case 的 Dataset 刪除確認帶出檔名、不可復原、保留的快照與歷史試跑紀錄，以及其他檔案與測試題的處理範圍。完成須由成功回應中的刪除旗標與相同 Dataset 識別確認；UUID 大小寫不改變身分。成功只確認該檔案不再提供給之後的試跑，不保證儲存端在當下完成清理。回應不明或內容無法確認時，重讀同一 Test Case 的檔案清單，不自動重送；清單也讀不到時隱藏舊清單並提供讀取重試，恢復後由使用者決定是否再次刪除。成功回應與後續讀取失敗分開顯示。結果具名並取得可見焦點；等待期間已移往其他操作時保留使用者焦點，重新詢問時清除上一個結果。空清單只說目前沒有可用檔案，不推斷從未上傳。

試跑產出的刪除確認帶出檔名、不可還原、保留的紀錄與其他產出的處理方式。成功表示該產出已從這次試跑的使用者清單移除，不宣稱共用的儲存物件已在當下完成清理；試跑紀錄與評估判定保留。沒有收到可確認的刪除回應時，明說回應未確認並重讀同一 Run 的產出清單，不宣稱刪除失敗、不自動重送。結果取得焦點並捲入視窗；等待期間已移往其他操作時保留使用者焦點。切換 Run 重設刪除提示與等待狀態，舊請求的晚到結果不顯示在另一個 Run。

交付檔案的刪除確認與完成提示都帶出套件檔名，說明來源版本、其他套件、已取走的副本及既有下載紀錄不受影響。沒有收到可確認的刪除回應時重讀交付清單，不宣稱成功或失敗、不自動重送；讀取也失敗時隱藏舊清單，保留回應未確認的提示並提供讀取重試。已收到成功回應但後續清單讀取失敗時保留完成提示，不把它改說成刪除失敗。結果須完整顯示在固定頁首下方；共用捲動間距也適用於主內容中以 `tabindex="-1"` 聚焦的結果區塊，焦點遵守使用者已移往其他操作時不搶回的規則。刪除目前續接的交付後，不再額外猜測該筆不存在是權限或其他未知原因。

下載刪除契約對共用物件與實際清理的文字差異，由 [04 丙-241](../plans/04-backlog-and-handoffs.md#丙實作與資料工作)追蹤；畫面的刪除完成提示不證明儲存端已清空，也不代表契約與生成文件已同步。

交付紀錄與 Bundle 成員續接以不分大小寫的 UUID 對照 owner API 已回傳的項目；不同 UUID 仍不得當成同一筆。比對成功後，Bundle 選單與建立請求使用讀到的精確不可變 Version 識別，不因網址大小寫誤選最新版本。只改續接 UUID 的大小寫時保留手動選擇、草稿與目前焦點；匯出後回到交付紀錄、以及刪除目前續接套件的結果提示，也遵守相同的識別比對。這個規則不改變工作區權限或 Publication 名稱的比對方式。

建立 Bundle 後，待正在進行的概覽讀取結束，再將焦點移到清單中的新版本，避免後續版面變動把結果推到固定頁首下方。讀取暫停或失敗不妨礙定位已確認建立、且已在版本清單讀到的結果；等待期間若使用者已移動焦點，保留使用者的位置。

營運動作紀錄逐頁核對清單、行為者類型、可為空值的 UUID、可解析時間、附加內容物件及後續游標；已提供的游標必須是非空字串，否則無法接續目前的分頁請求。任一列不可讀時，不顯示該頁的部分紀錄、不把未知行為者說成「平台自動」，也不把讀取失敗當成零筆。第一頁或重新整理失敗時隱藏舊結論並提供重試；後續頁失敗時保留先前有效紀錄，重試同一游標。合法缺少人員或 Agent 識別碼時明示「未記錄識別碼」，不推測其身分。

平台 Agent 提案的清單與詳情共用識別、狀態、風險等級與時間格式檢查；未知動作名稱保留原文，未知的封閉狀態或風險等級則進入讀取失敗。詳情另須對上目前開啟的提案，核對執行識別、依據字串清單、影響範圍的鍵、整數筆數與「最多」旗標，以及已提供的決定與結果欄位。資料不可讀時隱藏對應清單或詳情的紀錄、數量結論與決定入口，提供重試；不顯示部分清單、不把讀取失敗說成「0 件待審」，也不沿用舊預覽核准。提供批次上限時明示完整的具名句子，零也不省略。核准權限、政策與狀態轉移仍由平台決定，前端只核對可讀性與回應對象。

提案的破壞性核准確認須在同一份範圍說明中帶上工作名稱、各項影響數、處理單位及各自的批次上限。新預覽逐項記錄單位與上限；有單位但未提供上限時明示「沒有批次上限」，不同項目的上限各自適用。帳號包含其關聯資料，Skill 包含其版本與關聯資料，因此上限不是資料庫總刪除列數。舊快照保留原數字；缺少單位時明示處理單位與批次範圍未記錄，根層的舊批次值仍以「預覽批次上限」顯示並說明套用範圍未記錄，不把它解讀成整個工作的總量保證。詳情與確認使用同一份逐項說明。確認只適用於目前顯示的提案、動作、風險等級、影響範圍、處理單位與批次上限；其中任一內容改變時回到第一段，保留已填理由。只更新與操作範圍無關的時間或額外回應欄位時保留確認。這是前端對顯示內容的防護，不代表平台提供修改既有提案快照的能力；使用者理由變更後重新確認的共用規則仍適用。

詳情以「提出時的預覽」標示已保存的快照；詳情與破壞性確認都明說執行時會重新檢查、實際筆數可能不同。核准是補跑登錄的維運工作，不是把預覽中的筆數固定成執行條件。

批次上限的契約與執行單位尚有差異，現況與解除條件由 [04 丙-240](../plans/04-backlog-and-handoffs.md#丙實作與資料工作)追蹤；不得把預覽值說成整個工作的總刪除列數保證，也不能只改畫面文字或省略批次值宣稱已解決。

模型呼叫逾時清單核對呼叫識別、可精確表示的整數秒數、可為空值的設定秒數與理由，以及可為空值的可解析設定時間。任一列格式錯誤時，整份清單顯示讀取失敗與重試，不保留可操作的部分設定，也不宣稱目前沒有可設定的呼叫。寫入已完成而重新讀取失敗時，保留請求已完成的提示，但不確認目前設定、不自動重送寫入；重讀成功後再核對目前值。恢復預設的結果使用重新讀到的程式預設秒數，不沿用操作前的值。呼叫種類、允許範圍與實際執行上限仍由平台決定，前端不以格式檢查推算新的政策。

儲存的模型逾時超出最新回報範圍時，卡片明示「已儲存」與「超出目前可設定範圍」，保留原值、理由與設定時間，提供調整秒數或恢復預設的入口。編輯欄位保留原設定，不自動夾到上限；操作人員須選定新值並填寫理由。寫入後重讀即使對上原請求秒數，只要超出最新範圍，仍顯示警示與後續操作，不宣稱下次呼叫會送出該值。完成提示取得焦點時須完整顯示在固定頁首下方。範圍核對只使用平台回報的上下限，前端不自行推算模型執行秒數。[手機操作案例](../../apps/web/e2e/admin-model-budgets.spec.ts)核對兩條修正路徑及上限變更後的完成提示。

回應無法讀取不代表沒有紀錄。逐筆下載紀錄會檢查清單、時間與下載者欄位；格式錯誤時顯示失敗與重試，不呈現部分紀錄，也不把已讀取的套件資訊一併清空。重試成功後恢復逐筆證據。

交付清單也逐列檢查套件資料與 Plugin 成員；任一列不完整時，整份清單進入讀取失敗與重試，不以剩餘列冒充完整清單。未知的打包目標保留原始識別文字；能否下載仍由平台回傳的 `servable` 與 `serve_state` 回答，前端不自行用到期時間重算。來源版本識別未提供時明示缺席，沒有版本號就不顯示空的版本括號。

取消試跑的受理回應必須對上請求的 Run，附註也必須可讀；無法確認回應、連線中斷或伺服器錯誤時，顯示取消結果尚未確認，不宣稱要求沒有送出。請求結束後重讀該 Run 與 Trace；試跑仍進行中且已收到受理回應或平台已記錄取消時間時，顯示已收到要求並等待停止與清理，不再邀請重複取消。受理不代表工作負載已停止，終態與清理仍以平台回傳為準。切換到另一個 Run 時，重新要求取消確認，不沿用前一個 Run 的確認狀態。

取消要求在送出與後續狀態核對期間就地顯示等待提示，停用確認與返回按鈕，不讓靜止的「確認取消」冒充尚未送出。結果取代確認按鈕時，焦點接到同一取消操作區；等待期間若使用者已移往其他操作，保留其位置。Run 詳情已記錄取消時，即使 Trace 尚未完成或讀取失敗，也保留要求已記錄的事實；這不代表執行已停止，不因此重送取消。被動讀到既有取消紀錄不搶焦點；手動返回則回到原取消入口。

Run 網址與回應中的 UUID 不分字母大小寫，不因同一識別的大小寫不同而隱藏待回答問題。續作問題只來自同一 Run 已成功的 Trace；送出回答仍建立新的 Run。

Run 詳情的 Run、Skill、Version 與測試題快照識別都必須是 UUID；可選的 Test Case 識別未提供時才表示來源測試題未解析，合法缺席仍保留 Skill 與 Version 入口。識別資料不完整或格式錯誤時，顯示詳情讀取失敗與重試，不拼出錯誤來源連結或開放依賴來源的操作；獨立讀取成功的 Trace 仍可閱讀。有效識別不取代平台授權與執行前確認。

Run 詳情也核對契約中的狀態、Provider、建立時間與可選的旗標、說明、時間、轉移紀錄及執行嘗試。狀態沿用 Run 契約的列舉；日期字串必須可解析，嘗試編號必須是可精確表示的整數。合法缺席與空陣列保留，任一已提供的結構不可讀時進入詳情讀取失敗與重試，不以部分資料冒充已確認的整份詳情；前端不自行推算狀態轉移或改寫平台紀錄。

進行中的 Trace 已可讀，但 Run 詳情尚未取得、正在重讀或讀取失敗時，取消區明示「目前無法確認平台是否已記錄取消要求」。使用者可以先重讀詳情，也仍可經兩段確認送出取消要求；取消入口不因詳情故障而消失。已收到受理回應或讀到有效的取消時間時，沿用等候停止與清理的提示；詳情重讀成功後恢復對應的操作說明。

送出續作回答前，同一 Run 的問題與詳情都必須成功讀取，且沒有正在進行的重讀。詳情或回答狀態無法確認時，保留問題與已填寫的答案，停用送出並提供「重新確認是否可繼續」，同時重讀問題與詳情；重讀期間不把先前的剩餘輪數當作目前已確認的結果。回答狀態若存在，必須包含布林值 `answered` 與可精確表示的非負整數 `rounds_left`；格式錯誤是讀取失敗，不等於沒有回報輪數。合法缺少此欄位時仍揭露續作成本，不猜測剩餘輪數；已回答或輪數為零時不可再填寫送出。送出要求結束後也重讀同一 Run 的問題與詳情，不論是受理、結果不明或拒絕；平台若回報已回答，提供「查看試跑紀錄」作為後續入口。操作是否受理仍由平台決定。

試跑清單與詳情的狀態標籤必須包含文字型態的 `value`、`label` 與 `note`；詳情中的清理狀態必須存在，失敗類別未提供時才表示未記錄。標籤不完整時顯示該資源的讀取失敗與重試，不清空已讀取的 Trace，也不把壞資料當作未記錄。未知的清理值保留平台標籤與說明，清單與詳情都使用中性徽章。

平台清理說明以具名的「執行狀態」指向執行結果，避免依賴畫面上下位置或內部需求編號。清理進度與執行成敗仍是分開的事實；使用者不需要理解內部清理機制才能分辨兩者。
