# M1：Skill Explorer — 執行計畫

- 日期：2026-08-15（起）／**2026-08-16 更新**
- 狀態：**程式碼面已收斂。** 工作項對帳見 [m1-work-items-audit.md](m1-work-items-audit.md)。
- 對應里程碑：M1（見 [../../01-goals-and-plan.md](../../01-goals-and-plan.md) §10）
- 殘項與待決：見 [../../04-backlog-and-handoffs.md](../../04-backlog-and-handoffs.md)

## 範圍

M1 交付兩件互相依賴的東西：

- **內容**——依 PDM-001／002 精選 45 個 Skill，走完候選盤點 → 匯入 → 索引時 LLM 增強 → 摘要審校 → 可凍結的線上目錄基線（CONTENT-001～006、INGEST-001～009）。
- **探索**——DISC-001～005 的混合檢索、篩選維度、符合原因與排序理由。

搜尋與內容的品質以 [`golden-query-set.md`](golden-query-set.md) 的 golden query 量測，不依賴人工測試。

## 檔案地圖

| 檔案 | 類型 | 一句話用途 | 狀態 |
| --- | --- | --- | --- |
| [`README.md`](README.md)（本檔） | 計畫 | M1 的計畫、狀態與本目錄導覽 | 活文件 |
| [`m1-work-items-audit.md`](m1-work-items-audit.md) | 審計 | M1 工作項逐項對帳，是某一時點的帳 | 凍結 |
| [`content-candidates.md`](../content/content-candidates.md) | 策展資料 | CONTENT-003 的候選盤點與類別邊界原始論證；已由 `curated-skill-list.md` 升級為正式清單，保留為推導過程 | **已移至 `../content/`**（2026-08-16，見[Repo 結構、CI 與驗證層](../../../adr/README.md#repo-結構ci-與驗證層)）；凍結 |
| [`curated-skill-list.md`](../content/curated-skill-list.md) | 策展資料 | CONTENT-003 的 45 筆正式精選清單（來源、pin commit、授權、依賴欄位） | **已移至 `../content/`**（2026-08-16，見[Repo 結構、CI 與驗證層](../../../adr/README.md#repo-結構ci-與驗證層)）；**活文件** |
| [`content-summaries.md`](../content/content-summaries.md) | 策展資料 | CONTENT-005 白話摘要的審核紀錄本體（逐筆增強產出與審核判定） | **已移至 `../content/`**（同上）；**活文件** |
| [`import-report.md`](import-report.md) | 報告 | 種子清單首次本機端到端匯入的實作紀錄（INGEST-001～009）；線上基線已由 `catalog-rebuild-report.md` 取代 | 凍結 |
| [`catalog-rebuild-report.md`](catalog-rebuild-report.md) | 報告 | 重建線上目錄基線（實際 45 筆，非本檔前身所寫的 44 筆）的實作與實查紀錄 | 凍結 |
| [`content-review-report.md`](content-review-report.md) | 報告 | CONTENT-005 自動化審校：KPI 判定、重跑輪次、`enrich-skill` v4～v6 升版與逐筆結果 | 凍結 |
| [`golden-query-set.md`](golden-query-set.md) | 測試材料 | DISC-001 的 60 題 golden query、語料與向量距離門檻建議；工具在 [`tools/goldenset/`](../../../../tools/goldenset/) | 凍結 |
