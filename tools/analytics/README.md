# 產品成果與漏斗報表

從 repo 根目錄執行，先以 PostgreSQL 的 `PGSERVICE` 或連線環境設定選擇有權讀取領域紀錄的唯讀報表連線。報表是營運用途的全平台彙總，不提供帳號、Workspace、Prompt 或搜尋原文。

## 每週任務成果

```sh
psql -X -v ON_ERROR_STOP=1 -v "from='2026-09-07T00:00:00Z'" -v "to='2026-09-21T00:00:00Z'" -f tools/analytics/weekly-outcomes.sql
```

`from`、`to` 都必填，必須是有限時間且 `from < to`；使用帶時區的時間，區間包含起點、不包含終點。查完整週時使用 UTC 星期一零點作邊界；部分週也可查，輸出會標示 `partial_week`。沒有任何列時先核對區間，不得當成零活動。

| 欄位                          | 意義                                                             |
| ----------------------------- | ---------------------------------------------------------------- |
| `week_start_utc`              | 該週在 UTC 的星期一日期，不受連線時區影響                        |
| `period_start`、`period_end`  | 這一列實際涵蓋的半開區間；時區依 PostgreSQL 連線顯示，時間點不變 |
| `met_versions`                | 這週至少有一次已完成且判定符合的精確版本數                       |
| `downloaded_versions`         | 這週至少有一筆下載紀錄的精確版本數                               |
| `met_and_downloaded_versions` | 同一版本在同一週同時具有上述兩種紀錄的數量                       |
| `partial_week`                | 查詢區間是否只涵蓋這週的一部分                                   |
| `note`                        | 每一列都保留的精度限制                                           |

評估按 `evaluated_at` 記週，歷史缺值回退 `created_at`；曾判定符合的歷史評估即使已被取代仍計入，不能將此報表解讀為目前的判定。重複評估、不同打包目標和重複下載不會多算同一版本；評估與下載的先後不限，但跨週不拼接。

下載事實取自 `download_records`，不採用 `download_started` 事件；只建立套件沒有紀錄也不算。Bundle 套件沒有單一 `skill_version_id` 時不列入，不展開成員推算使用量。

**這是平台曾判定符合與下載紀錄的交集，不是使用者親口驗收、傳輸完成或成功安裝的證明。** 合法區間中的空週會列零，但零值不能證明收集管線正常，也不能證明已有真人參與。真人成效與安裝驗證仍依產品工作清單與封測條件進行。

## 七段漏斗

`funnel.sql` 保留原有七段漏斗及每段各自的分母、排序與精度限制。它不是每週任務成果的替代查詢，兩份報表的計數單位不同。

```sh
psql -X -v ON_ERROR_STOP=1 -v "from='2026-09-07T00:00:00Z'" -v "to='2026-09-21T00:00:00Z'" -f tools/analytics/funnel.sql
```

報表讀取或 schema 檢查失敗時，`ON_ERROR_STOP=1` 會使命令失敗；不得把錯誤當成零值。週報的真實 PostgreSQL schema 測試位於 `apps/platform/internal/entrypoint/api/apiserver/weekly_outcomes_integration_test.go`，沿用平台整合測試入口與獨立測試資料庫。
