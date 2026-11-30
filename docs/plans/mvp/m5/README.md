# M5：從任務描述生成 Skill — 證據入口

本檔只指向 M5 的量測與報告，不複寫產品模型、現行規則、工作項狀態或勾選數。決策見 [從描述生成 Skill](../../../adr/README.md#從描述生成-skill)，規格見 [`02` §4.9](../../02-specifications-and-acceptance-criteria.md)，工作項與狀態見 [`03` §19](../../03-work-items.md)，曝光開關見 [`01` §10](../../01-goals-and-plan.md)。

## 生成品質基線

生成品質的量測入口：[report-generate-spike.md](report-generate-spike.md)、[report-generate-baseline.md](report-generate-baseline.md)，以及 [gen009-round-d/](gen009-round-d/) 的原始資料。

## 前期驗證

規格寫定時，「單次呼叫產得出有實質內容的套件」這個假設沒有數字。

| # | 驗證什麼 | 材料與結果 |
| --- | --- | --- |
| 前期驗證 1 | 模型單次呼叫產得出通過 `skillpkg.Validate` 的套件嗎？通過的是實質內容還是空殼？ | 已完成 → [report-generate-spike.md](report-generate-spike.md)；兩個假設都沒有完全成立，見該報告 §4 的回寫表 |

前期驗證 1 不是 GEN-009 的替代品：它只涵蓋 GEN-009 的前兩個數，且每段描述只跑一次。

## 速率限制測試證據

生成路由的速率限制由 [`generate_integration_test.go`](../../../../apps/platform/internal/entrypoint/api/apiserver/generate_integration_test.go) 的 `TestGenerationIsRateLimitedWhenALimiterIsConfigured` 釘住：對 burst 2 連打五次 POST，沒看到帶 `Retry-After` 的 429 即失敗。

## 檔案地圖

| 檔案 | 內容 |
| --- | --- |
| [report-generate-spike.md](report-generate-spike.md) | A 輪：一次呼叫產出的套件過不過驗證、是否空殼、實付成本 |
| [report-generate-baseline.md](report-generate-baseline.md) | B 輪＋mini 對照、`possible-secret` 命中率；§9 D 輪（生成＋試跑＋判定）、§10 人工逐份判讀與機器判定的交叉對照 |
| [report-generate-modes.md](report-generate-modes.md) | 三種輸入模式（純文字、只有流程圖、描述＋參考 Skill）各對真實閘道跑一次的逐字產出與成本；§8 為後續批次結果 |
| [report-run-comparison-2026-09-25.md](report-run-comparison-2026-09-25.md) | Run 結果與比較頁的瀏覽器驗收 |
| [gen009-round-d/](gen009-round-d/) | GEN-009 ③ 的原始資料：20 段語料與逐段結果 |
| [gen-modes-batch/](gen-modes-batch/) | 兩種新輸入模式各 20 段的語料、畫圖腳本、harness 跑法與 `run-2026-09-06/` 輸出 |
| [generate-modes-flowchart.png](generate-modes-flowchart.png) | 「只有流程圖」模式量測用的圖 |
| [creation-measure/](creation-measure/) | 互動創作量測：harness、跑法、各次實跑原始輸出與 [report.md](creation-measure/report.md) |

本里程碑沒有獨立的 audit.md；各項稽核與處置記在 [`03` §19](../../03-work-items.md) 的行內與 `fix(m5)` commit 訊息。量測 harness 在 [`generate_spike_test.go`](../../../../apps/platform/internal/shared/skillpkg/generate_spike_test.go)（env-gated）；它量的是自寫 prompt 下的模型表現，不能直接當成現行端點的基線。
