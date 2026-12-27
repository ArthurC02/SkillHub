# 策展範例資料的本機安裝與辨識證據

本次已驗證：目前程式的 HTTP 打包與下載處理器產出的套件，可以安裝到獨立的 Claude Code 專案並被實際 CLI 辨識。**首次任務尚未執行，不能據此結束策展資料交付或真人易用性驗收。**

量測時間為 2026-11-09 UTC。工作樹基準為 `8906025bd1983923f5e9a1b97e7a8e8de3764471`，包含未提交修改；本次受測來源與產物雜湊見[機器紀錄](report-curated-agent-installation.json)，不宣稱基準 commit 已含全部受測程式。

## HTTP 產物與安裝

使用可丟棄 PostgreSQL 與行程內物件儲存，沿用[策展資料交付測試](../../../../apps/platform/internal/entrypoint/api/apiserver/packaging_curated_dataset_integration_test.go)的 fixture 方法。自撰 MIT 純提示 Skill 經三層 Fork 後，以 `target=claude-code`、`include_test_cases=true` 呼叫正式打包處理器，再透過擁有者 session 的下載端點取回 ZIP。

- HTTP 回應為 200，接收的全部位元組與儲存產物相同，產生一筆下載紀錄。
- 包含一份策展 CSV，內容為 `item,count` 與 `example,2`；原工作區的私人 Dataset 未出現在套件內。
- 六個檔案安裝到獨立專案的 `.claude/skills/curated-count-demo-fork-3/`，逐檔核對與 ZIP 相同；未更動個人 Agent 設定。
- 缺少 CSV 與改成 `example,3` 的兩種壞產物，均被安裝前驗證拒絕。
- 新增的暫存 HTTP 探針以 `go test -count=1` 執行，一項通過、零項跳過；不是 CI 或部署環境證據。

## 實際 Agent 辨識與負對照

Claude Code 版本為 `2.1.316`。以 `--setting-sources project`、停用 hooks、`--strict-mcp-config`、`--tools Read`、`--permission-mode dontAsk` 執行 headless 本機指令；設定使用獨立目錄與無效的本機測試憑證，模型位址指向 loopback 的未使用埠，沒有對供應商發出模型請求。

| 觀察                                                    | 已安裝專案 | 空專案負對照 |
| ------------------------------------------------------- | ---------- | ------------ |
| CLI `system/init.skills` 含 `curated-count-demo-fork-3` | 是         | 否           |
| CLI `system/init.slash_commands` 含同名指令             | 是         | 否           |
| 模型回合                                                | 0          | 0            |
| CLI 記錄費用                                            | US$0       | US$0         |

這個 CLI 的 `/skills` 在 headless 模式回覆不可用，因此**辨識證據取自實際啟動事件的兩個清單**，不是把該指令的成功 exit code 當作成功列出 Skill。首次任務應使用實際辨識到的 `/curated-count-demo-fork-3`。

## 尚未證明

尚未讓 Agent 載入新套件、透過工具讀取附帶 CSV 並完成任務。以本機程式算出的總數 2 只作為獨立預期值，不是 Agent 的成果。這份自撰 fixture 也不能代替真實策展內容的依賴執行、真人理解安裝說明、正式物件儲存或真節點驗收；既有產品曝光邊界維持原狀。
