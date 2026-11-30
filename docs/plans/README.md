# 計畫文件

這裡放會跨里程碑持續更新的 MVP 活文件，各自只持有一種事實：01 持有目標與曝光開關、02 持有需求與允收、03 持有工作與交付狀態、04 持有目前缺口與依賴、05 持有未決裁定。本頁不複寫任何一項的狀態；任何能力是否成立、是否曝光，以對應的活文件為準。整個文件區的分類見[文件導覽](../README.md)。

## 怎麼讀：需求 → 工作 → 缺口 → 證據

1. **先讀狀態與依賴再選需求**：[`01`](01-goals-and-plan.md) §10 說目前在哪、曝光開關預設什麼；[`04`](04-backlog-and-handoffs.md) 說還缺什麼、誰在等誰。
2. **需求**在 [`02`](02-specifications-and-acceptance-criteria.md)：每條有固定 ID 與允收準則。
3. **工作**在 [`03`](03-work-items.md)：勾選只在完全符合允收準則時成立。
4. **缺口**在 [`04`](04-backlog-and-handoffs.md)，要簽的決定在 [`05`](05-pending-rulings.md)。
5. **證據**：[需求與測試對照表](requirement-test-matrix.md)把需求對到具名測試或缺口；里程碑當時的量測與報告在 [mvp/](mvp/README.md)，是歷史紀錄。

活文件清單：

1. [目標與計畫](01-goals-and-plan.md)
2. [規格與允收準則](02-specifications-and-acceptance-criteria.md)
3. [工作項目](03-work-items.md)
4. [殘項與移交](04-backlog-and-handoffs.md)
5. [待裁定清單](05-pending-rulings.md)——`04` 回答「誰在等誰」，這一份只回答「你現在要簽什麼」
6. [需求 ID × 測試對照表](requirement-test-matrix.md)——每個 MVP 必要需求 ID 對到具名測試或缺口，由 `automation-check` 逐列對帳
7. [意圖搜尋驗證](intent-search-validation.md)——搜尋品質的量測方法、結果表與證明不到的範圍

仍被引用的驗收、量測與內容材料，從 [mvp/](mvp/README.md) 查找；入口不另維護現行狀態，舊操作配方改指向開發手冊。原始證據只說明當時的條件與結果，不能推定目前已完成或已曝光。
