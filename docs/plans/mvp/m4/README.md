# M4：打包與部署驗收 — 證據入口

當時的逐項對帳見 [audit.md](audit.md)，部署上線前的現行檢查單見 [release-checklist.md](release-checklist.md)，殘項的唯一入口是 [`../../04-backlog-and-handoffs.md`](../../04-backlog-and-handoffs.md)。本檔保留**其他文件依章節號引用的判斷與實測原文**，不是現行範圍、勾選狀態或開工條件；刪去的計畫與施工敘述由 git 保存。

## 檔案地圖

| 檔案 | 用途 |
| --- | --- |
| [`packaging-design.md`](packaging-design.md) | 打包管線設計：匯出／匯入互逆、規格重驗、內容白名單、License 與溯源、可攜 Test Case、下載授權 |
| [`beta-design.md`](beta-design.md) | 受邀制部署的軟體機制設計：准入、配額強制點、漏斗量測、回饋 |
| [`contract-deltas.md`](contract-deltas.md) | 第 1 批的 OpenAPI／JSON Schema 增量清單 |
| [`audit.md`](audit.md) | 49 項逐項對帳與出入清單 |
| [`release-checklist.md`](release-checklist.md) | `RELEASE-001`～`010` 執行面檢查單 |
| [`report-platform-ddd-boundary-convergence-2026-08-19.md`](report-platform-ddd-boundary-convergence-2026-08-19.md) | Platform DDD 邊界收斂的凍結摘要；現行治理以 [Platform Bounded Context 與 Context Map](../../../adr/README.md#platform-bounded-context-與-context-map) 與 [Query 與寫入所有權](../../../adr/README.md#query-與寫入所有權) 為準 |
| `sec-009-acceptance/<日期>-<節點>/` | `SEC-009` 判定表與 `versions.txt` 的預留路徑（部署批產出） |

目錄外相關：[`contracts/packaging/profiles/`](../../../../contracts/packaging/profiles/)（三個打包目標設定）。

## 1～2. 範圍

打包（`PACK-001`～`009`）與部署驗收（`BETA-001`～`005`、`QA-001`～`009`、`RELEASE-001`～`010`）；不含 Profile plugin、其他 Agent 的 Profile、簽章、BYO Key、公開 Beta。現行需求以 `02`／`03` 為準。

## 3. 接點

打包與部署驗收的實作對帳見 [audit.md](audit.md)；現行殘項見 `04`，原六條接點的計畫對應由 git 保存。

### 3.7 丙類五項未結案的處置

| # | M4 怎麼處置 |
| --- | --- |
| 丙-8 `EVAL-013` 的 **B 輪回歸未跑** | **排入第 5 批。** 它要發 5 次真實 Run（沙箱、映像、閘道費用）並產生新的 Test Case 快照，而 M4 本來就要在部署後跑 `QA-003`／`PACK-009` 的真實 Run，兩者可共用同一次環境開機。**成本要先講**：5 筆 Run ＋ 5 次 Judge，以 M2 基準的中位數估約 $0.3～0.5 |
| 丙-9 `inputs_available` 缺物件存在性**對帳器** | **排入第 4 批，與 `CORE-007`（刪除流程）一併承接**——`04` 已指出兩者重疊。理由是 M4 第一次有「使用者刪掉東西之後平台還宣稱它在」的產品後果（下載紀錄指向一個已被清掉的 artifact） |
| 丙-10 UI 分不出「引用回驗失敗」與「模型自己說不知道」 | **排入第 6 批**（UI 批）。資料層已經分得出來（`reason` 以 `evidence_unverifiable: ` 開頭），缺的只是呈現面 |
| 丙-12 策展內容沒有「種進全新部署」的路徑 | 與 `PACK-005` 一起做（結果見 §14.2） |
| 丙-13 歷史 M2 Run 的 `artifacts` 表全空 | **不做**。警告維持開著；M4 不補評 M2 歷史 Run |

## 4. 甲類四項

`SEC-009`／`SBX-010`／`SBX-005`／`SBX-007`／`SBX-002` 的閘門 A 探針是部署期驗收阻擋項（部署批、人加真機）；裁定與替代路徑（「只讀不跑」的部署驗收為何不建議）見 [release-checklist.md](release-checklist.md)，拍板記錄見 release-checklist.md 的 H-2。

## 5. 程式 vs 負責人動作

分界與負責人動作清單（H-1～H-11）現行版本在 [release-checklist.md](release-checklist.md) 與 [audit.md](audit.md) §1.2。

## 6～8. 界線、差異與未決點

- §6.1 匯出＝匯入的逆向：匯出的套件重新丟回匯入路徑必須得到同一內容雜湊、零阻擋級 finding（[packaging-design.md](packaging-design.md) §2、§6）。
- §6.2 `anthropics/skills` 四筆：`access_restriction` 非 NULL 即不得產出任何 Download Artifact，未知原因碼 fail-closed；`Confirmed` 不得成為放行條件（[packaging-design.md](packaging-design.md) §4.3）。
- §7 八項 `02`／`03` 差異（差-1～差-8，含差-4 漏斗事件與差-6 DESIGN 處置）已全數落地於 `02`／`03`，現行狀態以 `03` 為準。
- §8.1 PDM-006／008／010 的追認：見 [release-checklist.md](release-checklist.md) 的 H-4／H-5／H-6。§8.2 三份 ADR 已立：[打包、授權溯源與散布](../../../adr/README.md#打包授權溯源與散布)、[身分、Workspace、准入與額度](../../../adr/README.md#身分workspace准入與額度)、[產品分析與稽核邊界](../../../adr/README.md#產品分析與稽核邊界)。
- §8.4 可散布性欄位放 `skills`、預設 `unknown`、兩道鎖都要，已由 [打包、授權溯源與散布](../../../adr/README.md#打包授權溯源與散布) 決策 4 定案。§8.5 `DESIGN` 系列取「收斂」(a)，落地於 `03` §3。

## 9. 批次分解

契約先行 → 實作 → 收斂 → audit；每批 1～5 個平行 agent，同批不得碰同一檔案。

| 批 | 內容 |
| --- | --- |
| 1 契約與資料模型 | `public.yaml` 打包／下載、`0027_packaging.sql`、`contracts/packaging/` 三份 JSON Schema |
| 2 打包管線核心 | `internal/packaging`：匯出、`skillpkg.Validate` 重驗、白名單過濾、License 與溯源、manifest hash |
| 3 Profile 與安裝說明 | 三個目標的 Adapter 與設定、安裝說明、可攜 Test Case 匯出（前半見 §13） |
| 4 下載授權、紀錄與稽核 | 短效授權、下載紀錄、audit、物件對帳器、刪除流程 |
| 5 受邀制部署面 | 額度強制點、邀請閘門、漏斗事件、回饋入口、`SEC-012`、`EVAL-013` B 輪 |
| 6 UI | 下載頁、下載紀錄、丙-10 呈現面、無障礙 |
| 7 收斂＋audit | `QA-001`～`009`、策展種入（§14）、對帳（§15） |

## 10～12. 風險、鐵律與檔案地圖

風險 R1～R7 與鐵律落點為計畫期判斷，其現行對應在 [release-checklist.md](release-checklist.md)（R1 的「一台節點跑通一個 Run」最小驗證見其部署期段）與 [`../../../../AGENTS.md`](../../../../AGENTS.md)；檔案地圖見本檔開頭。

`audit.md` 判定尺-3 引用的 R3：**打包會第一次讓平台把內容交出去**，任何排除規則的漏洞都是不可撤回的；對策是白名單而非黑名單、`access_restriction` fail-closed，以及 `PACK-004` 的具名測試要**對匯出的位元組**斷言而不是對意圖斷言。

## 13. 第 3 批（前半）的交付紀錄：Profile 內容與可散布性回填

- 日期：2026-08-17。**不勾選任何工作項**——這一批交的是 Profile 的內容與一支回填腳本，不是 `PACK-006`～`008` 的產生器。
- 交付：[`contracts/packaging/profiles/`](../../../../contracts/packaging/profiles/) 三份、`packaging-profile` 契約與 validator 的對應更正、[`tools/content/backfill-redistribution.sql`](../../../../tools/content/backfill-redistribution.sql)。

### 13.1 安裝位置的依據

| 目標 | 位置 | 依據 |
| --- | --- | --- |
| `standard` | **無** | 刻意：不指名 Agent 就不假裝知道你的 Agent 把 Skill 放哪（schema 的 `maxItems: 0` 是這句話的可判定形式） |
| `claude-code` | 使用者層 `~/.claude/skills/<name>/`；專案層 `.claude/skills/<name>/` | Claude Code 官方文件的 Skill 發現位置；另含「往上找到 repo 根」與「session 啟動時不存在的目錄不會被 watch，需重啟」兩條，寫進 `verification_steps` |
| `claude-agent-sdk` | 工作目錄層 `.claude/skills/<name>/`，**相對於傳給 `query()` 的 `cwd`** | 本 repo 實測：`run.mjs` 的 `cwd: workDir` ＋ [`UPGRADES.md`](../../../../infra/images/runtime-agent-sdk/UPGRADES.md) `2026.08-3`（`skill_activation` ＋套件內腳本真的執行），以及 M2 基準 45／45 |

兩個 Profile 的路徑在磁碟上相同，差別在**誰解析它**（Claude Code 自己 watch vs 你的程式傳進去的 `cwd`），逐字寫進兩份的 `known_limitations`。**不確定的一律進 `known_limitations` 而不是路徑表**：Python 套件未實測、plugin 與 claude.ai 同步的 Skill 在別處、省略 `settingSources` 會讓 SDK 連使用者自己的 `~/.claude` 一起載入（平台是在 HOME 為空的 per-run tmpfs 裡量的）。

### 13.2 `support_status`：判的是目標 Agent，不是打包器的產出

`claude-agent-sdk` ＝ **`verified`**（有實測落點）；`claude-code` ＝ **`unverified`**（**沒有人把 Skill Hub 套件放進 `~/.claude/skills/` 跑過**，路徑來自官方文件不等於做過）；`standard` ＝ **`unverified`**（不指名 Agent，格式有效不等於裝得起來）。

**PDM-008 對外的「2 個已驗證安裝 Profile」因此目前只成立 1 個**，差的不是程式而是一次本機安裝 ＋ 落檔（§13.5 出-1）。錯標 verified 是對使用者的承諾，錯標 unverified 只是少賣一句話——`PACK-008` 只有一個安全方向。

<a id="setting-sources"></a>

### 13.3 [Sandbox 隔離與執行安全](../../../adr/README.md#sandbox-隔離與執行安全)的更正（本批發現契約寫反了一次）

[Sandbox 隔離與執行安全](../../../adr/README.md#sandbox-隔離與執行安全) §2 測項 1 在 SDK 0.3.233 上量到的載入條件是四項：`cwd` 指向放 `.claude/skills/` 的目錄、**`settingSources`／`setting_sources` 省略**（傳 `["project"]` 發現到**零個** skill，與 0.2.137 及官方文件的讀法相反）、`skills: "all"`、工具清單。**四者缺一即零個 skill 且不報錯。**

第 1 批有三處把第 2 項讀成「必須傳 `setting_sources`」：`packaging-profile.schema.json` 的 `snippet` description **與其 inline example**、`contracts/packaging/README.md` §4、[`packaging-design.md`](packaging-design.md) §6。**三處已就地更正，依據是實測不是推理**。落地的 snippet 設 `cwd`、傳 `skills: "all"` 與工具清單、**不傳 `setting_sources` 並在註解寫明為什麼**；形式取實測過的 TypeScript，Python 同名選項只在 `known_limitations` 點名為未實測。

同批把 schema 的 inline `examples` 移除（同一份文件兩份會漂移），validator 改讀 `profiles/*.json` 並斷言目錄裡恰好是 PDM-008 的三個 id；反例補 4 個。**`python tools/contracts/validate_packaging.py`：3 schemas, 9 examples, 22 counterexamples, 0 failure(s)。**

### 13.4 `skills.redistribution` 回填：判準、分佈、與**尚未套用**

腳本 [`backfill-redistribution.sql`](../../../../tools/content/backfill-redistribution.sql) 比照同目錄既有慣例（可重跑、逐列可追溯、資料不進 migration），判準逐條照 [打包、授權溯源與散布](../../../adr/README.md#打包授權溯源與散布) 決策 4，且**從 `skill_versions.license_expression` 推導，不從 `seed-skills.json` 抄**——那是判準本來就寫在上面的欄位，也是明天使用者自己上傳的 Skill 唯一會有的東西；而**把 45 列抄進 `VALUES` 正是 `deps` 欄位漏抄過一次的方式**。策展欄位改當人工對照。`license_status = Confirmed` 不在腳本裡（`02:CONTENT-002`）。Copyleft 刻意不在放行清單內（允許再散布，但義務打包器不實作），落在 `unknown` 而被擋。Fork 沿用 `restrict-anthropic-sa-display.sql` 的形狀：root 算判定、Fork 遞迴繼承。

**dry-run（腳本的 CTE 鏈原樣對線上 dev DB 唯讀執行）**：

| 範圍 | `allowed` | `blocked` | `unknown` |
| --- | --- | --- | --- |
| catalog（45 筆） | **41** | **4** | **0** |
| 其 Fork（45 筆，繼承） | **41** | **4** | **0** |

41 筆 `allowed` 的授權運算式是 `MIT`（39）或 `Apache-2.0`（2）。**4 筆 `blocked` 就是 `anthropic-sa` 的 `docx`／`pdf`／`pptx`／`xlsx`**——DB 內的運算式為 `Proprietary. LICENSE.txt has complete terms`（`license_source = manifest`），命中 source-available 樣式。**這四筆不得是 `allowed`，實測結果是 `blocked`。** 它們同時帶著 `access_restriction = 'license-review'`：方向一致，但**兩道鎖獨立**——hold 撤下不會讓 `redistribution` 變 `allowed`。`unknown` 為 0，所以「判不了的清單」是空的（腳本末尾那支 SELECT 仍保留：空結果是目標，不是省掉檢查的理由）。與 `seed-skills.json` 的 `redistributable` 策展欄位**逐筆一致，零分歧**。

**尚未套用（當時）。** 執行中的 dev DB 停在 `0026`（`skills` 沒有 `redistribution`，也沒有 `download_artifacts`／`download_records`），本批嘗試套用 `0027` 時被工具層的權限判定擋下，**沒有繞過**：同一工作樹上另有 agent 平行做打包引擎，對共用 dev DB 做 schema 變更該由需要它的那一批決定時機。套用步驟兩行，順序是硬的：

```bash
psql -v ON_ERROR_STOP=1 --single-transaction -f db/migrations/0027_packaging.sql
psql -v ON_ERROR_STOP=1 --single-transaction -f tools/content/backfill-redistribution.sql
```

套用後預期 `UPDATE 90` 與上表的分佈。**數字對不上就不要往下做**——第 2 批的授權閘門是照這個欄位擋的。

### 13.5 出入清單

| # | 事項 | 誰接 |
| --- | --- | --- |
| 出-1 | **PDM-008 的「2 個已驗證 Profile」目前只成立 1 個。** 差一次本機安裝：套件放進 `~/.claude/skills/`、`/skills` 看得到、跑一次驗證 Prompt，落檔後把 `claude-code.json` 的 `support_status` 改 `verified` 並進 `version` 版號 | `PACK-009` 的人工那一段 |
| 出-2 | **`0027` 未套用、回填未執行**（§13.4） | 第 2 批 |
| 出-3 | **schema 的 lookahead 擋不住「真的傳了 `setting_sources`」**，只擋得住「從沒提過」；限制已寫進 `contracts/packaging/README.md` §4 | 已記錄 |
| 出-4 | **Python 的 `claude-agent-sdk` 未實測**，省略規則沒有被推廣為承諾 | 有需求訊號再走 [Sandbox 隔離與執行安全](../../../adr/README.md#sandbox-隔離與執行安全)的四項清單 |
| 出-5 | **`redistribution` 沒有寫入端點與 audit**，今天改它只能直接跑 SQL | `SEC-011` 窮舉清單擴充，M4 首發不做 |

## 14. 第 7 批（前半）的交付紀錄：`QA-002` 語料與策展 Test Case 的種入路徑

- 日期：2026-08-18。**不勾選任何工作項**。
- 交付：[`tools/qa/skillpkg-corpus/`](../../../../tools/qa/skillpkg-corpus/)（生成腳本＋期望 finding 資料檔）、`services/platform/internal/ingest/qa002_corpus_test.go`（對照 harness）、[`tools/content/seed_testcases.py`](../../../../tools/content/seed_testcases.py) 與 [`tools/content/seed-testcases/`](../../../../tools/content/seed-testcases/)。

### 14.1 `QA-002`：21 個破壞變體 × 期望 finding，與查出的三個缺陷

合法樣本沿用 45 個 pin commit 套件（取 `humanizer`／`csv-to-json`／`excel-freeze` 三個 MIT 基底），新做的是刻意破壞的變體與期望清單。harness 走匯入路徑的同兩支呼叫——`ingest.PackageFS` → `skillpkg.Validate`。入庫的是生成腳本不是 45 份二進位；期望清單（`expected-findings.json`）對 error 與 warning 逐 code **精確比對**，info 只做子集比對。

| 破壞類型（`03:QA-002` 點名） | 變體數 | 期望 finding | 結果 |
| --- | --- | --- | --- |
| 缺 `SKILL.md` | 1 | `skill-md-missing`（error，blocked） | ✅ 相符 |
| frontmatter 壞 | 4 | `frontmatter-missing`／`-unterminated`／`-invalid-yaml`（error）、`-unknown-field`（warning，不阻擋） | ✅ 相符 |
| 必要欄位缺 | 2 | `name-missing`／`description-missing`（error） | ✅ 相符 |
| 名稱／長度違規 | 3 | `name-invalid`／`name-too-long`／`description-too-long`（error） | ✅ 相符 |
| 檔案引用逃逸出套件 | 2 | `file-ref-escapes-package`／`file-ref-missing`（warning） | ✅ 相符 |
| 內嵌可執行程式碼 | 2 | `embedded-script`／`binary-file`（warning） | ✅ 相符 |
| 疑似 Secret | 2 | `possible-secret`（error，blocked，且不回顯命中值） | ✅ 相符 |
| zip 炸彈 | 1 | `PackageFS` 回 `ErrBadArchive`，**沒有 report 也沒有 finding** | ✅ 相符 |
| 路徑逃逸的 entry | 3 | — | ⚠️ **三個都不產生任何 finding，見下** |
| （另加）掃描上限 | 1 | `file-not-scanned`（info） | ✅ 相符 |
| （另加）合法基底對照 | 3 | 0 error；`excel-freeze` 有 1 個 `undeclared-dependency` warning | ✅ 不誤擋 |

**24 個判定全數與期望相符**（3 基底＋21 變體），`golang:1.25` 容器內 `go test ./internal/ingest -run QA002`：`ok 0.140s`。

> **查出的三個缺陷（如實記錄，沒有改期望去遷就）**
>
> | # | 變體 | 觀測 | 為什麼記下來 |
> | --- | --- | --- | --- |
> | D-1 | `zip-path-traversal`（entry 名為 `../../evil.sh`） | **零 finding**，code 集合與乾淨基底逐項相同 | `archive/zip` 的 `fs.FS` 檢視在本 repo 任何一行程式看到它之前就把名字改寫成 `evil.sh`。**沒有 zip-slip**——平台從不把樹寫到磁碟——但那個 entry **無聲地換了身分**，審核者核可的檔案樹不是壓縮檔宣告的那一份 |
> | D-2 | `zip-absolute-path`（entry 名為 `/etc/cron.d/evil`） | **零 finding**，且比 D-1 更安靜 | 改寫成 `etc/cron.d/evil` 之後連副檔名都不是腳本，`script-file` 那一層 info 揭露也不會出現 |
> | D-3 | `zip-symlink-escape`（符號連結指向 `/etc/passwd`） | **零 finding** | zip 的 `fs.FS` 把符號連結當成一個內容為目標路徑的 11 bytes 純文字檔，掃描因此**從頭到尾沒說過這個套件含有連結**。匯入本身安全（不落地），但**任何會把這些位元組寫到磁碟的消費端**都會把連結建出來——`PACK-001` 的下載套件與使用者手上的解壓工具正是兩個這樣的消費端 |
>
> **三者都不在本批修**：D-1／D-2 的修法是在 `fs.Sub` 之前讀原始 `zip.Reader` 的 entry 名，屬 `ingest` 的判斷；D-3 指向的是 `04` M4-4／`PACK-004`。**已在 `expected-findings.json` 逐列以 `gap` 欄記著**，而不是寫成 pass——一個期望值被調鬆的語料，下次就沒有人知道它曾經抓到過什麼。
>
> **後續：三者已修畢**——D-1／D-2 為 `entry-path-escape`（error，Blocked，讀原始 zip entry 名），D-3 為 `symlink-entry`（warning，匯出端本就以白名單剝除）；三列的 `gap` 已換成期望 finding，harness 24/24（見 `04` 丙-15）。

**兩項執行紀律**：①假憑證在執行時才由片段組出來，原始碼裡沒有完整字串；②`zip-bomb` 用的是**真的 260 MiB 零位元組**（deflate 後 282 KB），不是竄改過的檔頭——`PackageFS` 讀的是中央目錄宣告的未壓縮大小，語料若在那裡說謊，等哪天讀法改了它就悄悄停止測試那個上限。harness 沒有 `QA002_CORPUS` 就跳過（生成要抓三個 pin commit repo 壓縮檔）。

**過程中修掉自己的一個錯**：`frontmatter-unterminated` 起初量到的是 `frontmatter-invalid-yaml`——`cutClosingDelimiter` 在**第一個**裸 `---` 就收尾，而 29 KiB 的 `SKILL.md` 有好幾條水平線，生成器因此先去掉 body 裡的裸 `---` 行。**名字與行為不一致的語料比沒有語料更糟**，所以修的是生成器不是期望值。

### 14.2 丙-12：策展 Test Case 的種入路徑

[`seed_testcases.py`](../../../../tools/content/seed_testcases.py) 把 `CONTENT-007` 承諾的策展 Test Case 種進部署。**種入的 Workspace 必須是目錄 Workspace**：`internal/packaging` 的 `selectTestCases` 以 `workspaces.is_catalog` 判定策展產物（`PACK-005`），種進個人 Workspace 的 Test Case 會被匯出以 `not_curated` 排除。冪等取「跳過」不取「更新」（驗收條件 id 由伺服器配發，且保證策展人的事後編輯不被覆蓋）；`--replace` 走「刪除再建立」。新做的只有兩個 Dataset 檔（`seed-testcases/data.csv`、`draft.md`，依 M2 §3 的描述重建的合成資料）。

**驗證：拋棄式容器，全程沒有碰執行中的 dev DB。** 新開 `pgvector/pgvector:pg17` ＋ 新開一個 `golang:1.25` 的 `cmd/api`（`DEV_LOGIN=1`，物件儲存用既有 SeaweedFS 的另一個 bucket `skillhub-seedtest`），套用 `0001`～`0030` 全部 migration。

| 步驟 | 結果 |
| --- | --- |
| `import_seed.py` 種目錄 | **45/45 imported** |
| `seed_testcases.py --dry-run` | 15 筆 `would_create` |
| `seed_testcases.py` | **15 建立**；DB 實查 **67 條驗收條件**（15×3 基準 ＋ 22 條 rubric 對應條件）、**5 筆帶 rubric**、**22 個 rubric item** |
| rubric item id 是否都指得到真的驗收條件 | **22/22 matched**（逐筆 SQL 比對 `acceptance_criteria` 的 id） |
| Dataset | 每筆 2 個，共 **30 筆**（`data.csv`／`draft.md`，`content_type` 由 magic bytes 判為 `text/plain`） |
| 再跑一次（冪等） | **15 筆 `exists_skipped`**，零寫入 |
| `--replace --only humanizer` | 1 筆 `replaced`；舊列軟刪除保留，live 仍 15 筆 |

**順帶驗掉 `M4-3` 與 §13.4 兩件事**：①同一個拋棄式 DB 上跑 `backfill-redistribution.sql`，分佈為 **41 `allowed`／4 `blocked`／0 `unknown`**，與 §13.4 對線上 dev DB 的 dry-run **逐格相同**；②回填後對 `humanizer` 走 `packaging/preview` 與 `POST .../packaging`（target `claude-code`、`include_test_cases=true`），**種入的 Test Case 被列為 `included`、`excluded` 為空**，下載的 artifact 位元組裡確實有 `humanizer/test-cases/content-007-humanizer-<id>/case.json` 與 `data/data.csv`、`data/draft.md`，`case.json` 帶著 `rubric_version = content-007/writing/v1` 與 4 個 item。**丙-12 與 `PACK-005` 的兩半在同一次驗證裡接上了。**

（回填前那次 preview 回的是 `allowed: false` / `license_unknown`——`redistribution` 預設 `unknown` 而 fail-closed，方向正確，是 [打包、授權溯源與散布](../../../adr/README.md#打包授權溯源與散布) 決策 4 的實測。）

### 14.3 出入清單

- 出-6：`seed_testcases.py` 當時尚未對執行中的 dev DB 執行（dev DB 停在 `0026`；目錄策展帳號未確認）。套用：`python tools/content/seed_testcases.py --api http://localhost:8080 --user <目錄策展帳號> --dry-run`，再拿掉 `--dry-run`。
- 出-7：D-1／D-2／D-3 已修畢（見 §14.1）。
- 出-8：`QA-002` 的勾選留給 `03` §17 九項一次對帳。
- 出-9：驗證用 SeaweedFS bucket `skillhub-seedtest` 留在 dev 物件儲存，可直接丟。

## 15. 第 7 批後半

[audit.md](audit.md)（**11 勾選、38 誠實不勾、零項退回**）、[release-checklist.md](release-checklist.md) 與 `03`／`04` 同步。`m4/` 自此凍結；之後的變動記在 `04` 與 `03` 行內。
