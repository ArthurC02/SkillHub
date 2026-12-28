# 開發文件導覽

這一頁依「你現在要做什麼」指路，不是要先全部讀完的清單。規則本體仍在各文件，這裡只說先讀哪一份、什麼時候再讀下一份。整個文件區的分類見[文件導覽](../README.md)。

| 你要做的事 | 先讀 | 這份文件是 |
| --- | --- | --- |
| 開工前診斷、起服務、跑檢查、推送前驗證、完成判準、依賴准入 | [automation.md](automation.md) | 開發操作的唯一來源；含成本分級、生成來源、共享工作樹與 SubAgent 規則、Harness 放置規則 |
| 派工、寫 brief、決定載入哪些指示、跨工具的稽核流程 | [agent-instructions.md](agent-instructions.md) | 指示分三層（根共同規則、區域卡、權威規格）如何載入與派送 |
| 理解或調整 harness 本身（角色、技能、rules、同步與驗證） | [harness/README.md](harness/README.md) | 建置與改動 harness 的可重跑步驟與檢核表；規則本體在 automation.md〈Harness〉 |
| 動 Platform 領域程式的日常判斷（跨 context 協作、query 所有權） | [platform-ddd-practices.md](platform-ddd-practices.md) | 平日判斷的實務指南，不是新的架構決策 |
| 把領域規則從資料庫收回 Go，或補戰術 Pattern | [platform-ddd-convergence.md](platform-ddd-convergence.md) | 專項執行規格；動手前先過它的執行協定 |
| 開發或驗證互動式 Skill 創作 | [interactive-creation.md](interactive-creation.md) | 創作路徑的開發與驗證手冊；曝光仍受旗標與邊界約束 |
| 在 Codespaces 或 Dev Container 建立環境 | [REMOTE_DEVELOPMENT.md](REMOTE_DEVELOPMENT.md) | 遠端開發環境設定與日常指令 |

## 讀的順序

多數任務只需要三步：先讀 automation.md 的開工與完成判準，再沿 root → 目標父目錄讀各層 `AGENTS.md`（入口表在根 [`AGENTS.md`](../../AGENTS.md)〈分區指標與攔阻〉），最後才讀上表中與任務對應的那一份。Platform 日常判斷讀 DDD 實務，專項收斂才加讀收斂規格；動 harness 或 `AGENTS.md` 本身再加讀 harness README。

## 邊界

- 這裡是開發操作。部署、換版與事故處理在 [Runbook 索引](../runbooks/README.md)。
- 產品要求與狀態在 [plans/](../plans/README.md)，架構規則與理由在 [ADR 索引](../adr/README.md)，畫面契約在 [design/](../design/README.md)；這裡不複寫它們。
- 新增開發手冊時，同批在上表補一列，並依[文件維護規則](../AGENTS.md)歸位。
