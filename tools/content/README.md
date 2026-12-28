# tools/content

## 凍結審校證據

`review-results.json` 是當時內容審校的凍結證據。`review_summaries.py` 仍具寫入能力，因此重新審校
必須先取得明確批准，並另存具日期或版本識別的結果；不得把新結果覆寫成舊審校的歷史結論。

**權威資料在 DB／物件儲存，此處為種子、管線與證據快照。** 這裡的 JSON 不是目錄的事實來源——線上目錄才是。

**白名單異動要留紀錄**：在 `seed-skills.json` 新增、修改或移除一筆 `skills[]`／`rejected[]`（改到它引用的 `sources` 也算），要在 `changes` 補一筆提名人、日期、理由與類別；欄位契約在該檔的 `schema`，`devctl automation-check` 會擋並印出要填的 `entry`。

以下逐檔歸類。同一列是一條管線。

| 輸入 | 腳本 | 產出快照 |
| --- | --- | --- |
| [`seed-skills.json`](seed-skills.json)（45 筆精選的來源 repo、pin commit、路徑、授權與依賴欄位） | [`import_seed.py`](import_seed.py)（走公開 HTTP API：dev login ＋ 逐筆套件上傳，不碰 DB） | 套件直接進 dev DB 與物件儲存；另寫出 `seed-origins.json`（逐筆的上傳雜湊、來源位址、pin commit），交給下面的 `record-origins` |
| `seed-skills.json` ＋ 平台自己的 `POST /v1/enrich-skill` 回傳 | [`generate_summaries.py`](generate_summaries.py)（不重寫增強邏輯，只呼叫production endpoint 並收錄結果） | [`summaries.json`](summaries.json)——CONTENT-005 的增強產出快照；審核紀錄本體是 [`review-results.json`](review-results.json) |
| **線上目錄**（刻意不是 `summaries.json`：要審的是實際入庫的文字） | [`review_summaries.py`](review_summaries.py)（Script ＋ 獨立 Judge 模型 ＋ 機械檢查，逐 KPI 判定） | [`review-results.json`](review-results.json)——CONTENT-005 審校的逐筆原始判定 |
| 45 筆基準試跑量測值 | [`backfill-agent-compatibility.sql`](backfill-agent-compatibility.sql)（可重跑；`capability` 由 trace 現查、不寫死） | **無檔案**——寫入 migration `0022` 的相容軸表，一次一組 (runtime image, run window) |
| 具名證據支持下對 `anthropic-sa` 設定的 operator 限制裁定 | [`restrict-anthropic-sa-display.sql`](restrict-anthropic-sa-display.sql)（授權受限展示的處置，非任何一筆的終局判定） | **無檔案**——寫入 migration `0023` 的 `skills.access_restriction`；單筆設定與解除走 operator 端點 `PUT`／`DELETE /admin/skills/{id}/restriction`（寫 audit event，Fork 在建立當下複製旗標）；這支 SQL 只在要一次涵蓋目錄項與**既有** Fork 時用 |
| Prompt 模板、`summaries.json` 的第一句 `task_examples`、rubric（全文讀 [`eval-regression/rubric-content-007-writing-v1.json`](../eval-regression/rubric-content-007-writing-v1.json)）、[`seed-testcases/`](seed-testcases/) 的兩個範例 Dataset | [`seed_testcases.py`](seed_testcases.py)（走公開 HTTP API；**必須以目錄策展帳號登入**，種進非目錄 Workspace 的 Test Case 會被 `PACK-005` 以 `not_curated` 排除；冪等取「跳過」，`--replace` 走刪除再建立） | **無檔案**——15 筆策展 Test Case ＋ 67 條驗收條件 ＋ 5 份 rubric 直接進部署。 |
| **DB 自己的** `skill_versions.license_expression`（判準見[打包、授權溯源與散布](../../docs/adr/README.md#打包授權溯源與散布)；`seed-skills.json` 的策展欄位只當人工對照，不進腳本） | [`backfill-redistribution.sql`](backfill-redistribution.sql)（可重跑；三態由授權運算式推導，Fork 遞迴繼承，末尾兩個 SELECT 印出分佈與剩餘 `unknown`） | **無檔案**——寫入 migration `0027` 的 `skills.redistribution`；**需先套用 `0027`**。 |
| `seed-skills.json` 的 `skills[].category`（PDM-001 三分類，45 筆＝文件 10／寫作 10／資料 25；**這一欄是策展判斷，腳本照抄不推導**） | [`backfill-category.sql`](backfill-category.sql)（可重跑；依名稱比對目錄工作區，Fork 一併回填；末尾附驗證查詢） | **無檔案**——寫入 migration `0053` 的 `skills.category`；**需先套用 `0053`**。使用者匯入的列不碰，讀出來是 `尚未定值`（`05` R-19） |
| `seed-skills.json` 裡 `tier: "curated"` 的 15 筆（九項 `checks` 全 `pass`） | [`curate_seed.py`](curate_seed.py)（走 operator 端點 `PUT /admin/skills/{id}/tier`；以目錄擁有者列出 Skill、以 operator 帳號寫入，**Fork 刻意不含**——授權事實會隨副本走，人工審閱的結論不會；重跑會再記一筆 audit，欄位不變） | **無檔案**——寫入 migration `0042` 的 `skills.curation_tier` 與 `curated_version_id`；**需先套用 `0076`**。不跑＝ PDM-002 的策展判定沒有落到任何一列，15 筆策展 Skill 與使用者自匯的在資料上無從分辨 |

**匯入之後接著記下來源，每日的來源複查才看得到種子 Skill。** 在 `apps/platform` 跑 `go run ./cmd/maintenance record-origins < <seed-origins.json 的路徑>`（資料庫用 `SKILLHUB_PURGE_DATABASE_URL`，沒設就用 `DATABASE_URL`）。

- 只寫目錄工作區裡「上傳位元組雜湊相符」的來源；匯入帳號的工作區必須先是 `is_catalog = true`。
- 只接受 `https://github.com/<owner>/<repo>/tree/HEAD[/<目錄>]` 加 40 位十六進位 commit。
- 可重跑：值沒變就不寫、不記稽核；換了 pin commit 會更新。
- 任何一筆對不到（含匯入失敗的）就以非零結束並逐筆點名，其餘照寫。

之後 `check-sources` 拿 pin commit 與預設分支比對該目錄和 repo 根的授權檔；目錄不見記為來源失效，抓不回來比對的筆數列在摘要的 `uncompared`。它只做記號與稽核，不改版本、不改 `skills.redistribution`。

**改了 `skills` 的分類或 `skill_runtime_compatibility` 之後，接著跑一次 `go run ./cmd/reindex`（在 `apps/platform`）。** 目錄列表讀的是 `search_documents` 上的投影，手跑的 SQL 應用程式看不到；不跑的話列表會一直顯示回填前的值（[Query 與寫入所有權](../../docs/adr/README.md#query-與寫入所有權)）。

**部署時這些回填的先後順序**見 [部署檢查表 §4.1](../../docs/runbooks/deployment-checklist.md)（那裡是操作順序的唯一來源，本表只說每一支在做什麼）。

這些 Python 都是**驗證工具，不是產品程式碼**：不進 CI、不被服務引用。`import_seed.py`／`generate_summaries.py`／`review_summaries.py` 重跑的代價是真實的模型費用；`seed_testcases.py` 不呼叫模型，代價只有寫入。`__pycache__/` 是本機執行的副產物。

`seed-testcases/` 的兩個檔案是**合成資料**。無 Secrets、憑證與個資（`--selftest` 有斷言）。

## 種子語料為什麼不進 Git

45 個 seed 套件是抓下來的，不是 commit 的。**4 個來源標記 `redistributable: false`**（`anthropic-sa`，`LicenseRef-Anthropic-Source-Available`，operator 依既有證據設定了限制、尚未解除）——把它們放進 git 歷史就是再散布，而那正是平台用 `skills.redistribution` 擋住使用者做的事。只收另外 41 個更糟：精選清單就是 45 筆，一份安靜少四筆的語料讀起來像完整的。

可攜性靠的是**決定性**而不是 commit：`repack_skill` 把 zip entry 時間戳釘死，所以同一個 pin commit 在任何機器上產出的位元組完全相同。

`seed-packages.sha256` 是那句話的證據，也是它的守門人。`--pack-only` 每次都會比對；不合就 exit 2 並逐筆列名。**不會自動重新基準化**——雜湊變了代表上游對一個釘死的 commit 服務了不同的位元組，唯一正確的反應是有人去看，跟規格釘選同一條規則（見[打包、授權溯源與散布](../../docs/adr/README.md#打包授權溯源與散布)）。要重寫基準得明確加 `--write-manifest`。
