# Runtime Image 升級紀錄

本檔是 [Sandbox 隔離與執行安全](../../../docs/adr/README.md#sandbox-隔離與執行安全)
要求的**行為重驗證據落點**：每次升級加一節。只留現行預設映像的證據與比它新的版本；
預設往前移之後，同一批刪掉更舊的節，它們留在 git 歷史。

**「升級」的定義是任何會改變 image digest 的變更**：SDK 版本、基底映像、
映像內任何套件。三者都要跑 §2 的四項清單，缺一項不得合併。

**為什麼要有這個檔**：理由是 `0.3.233` 那次——`settingSources` 的語意反轉了，
而 changelog 讀起來完全合理。**上表每一項失敗時都不會拋錯**，只會讓某個行為消失而 Run 仍
`succeeded`。所以這裡收的是**實測輸出**，不是推理、不是 release notes。

四項測項（見[Sandbox 隔離與執行安全](../../../docs/adr/README.md#sandbox-隔離與執行安全)，此處只記編號）：

| # | 測項 |
| --- | --- |
| 1 | Skill 載入條件（`init` 的 skills 清單 ＋ `skill_activation` 事件） |
| 2 | 閘道相容（全數經 LiteLLM；金鑰撤銷後回 401） |
| 3 | Prompt caching 計費欄位（`cache_*` 是否出現；`usage` 與閘道 spend 對帳） |
| 4 | `usage` 事件的發出條件 |

**與 SBX-002 掃描的分工**：`../README.md` 的掃描與豁免清單管**供應鏈風險**，本檔管
**行為回歸**，兩者不覆蓋對方。

---

## `2026.08-29` → `2026.08-30`（2026-12-29）— **安全性修補；四項以替身供應商量測，沒有呼叫付費模型；預設映像移到 `-30`**

| 欄位 | 值 |
| --- | --- |
| 變更 | `ARG IMAGE_VERSION`、基底 digest、Debian 具名升級、兩份鎖檔 |
| lockfile | `cross-spawn` 7.0.6 → 7.1.2、`hono` 4.13.18 → 4.13.28（安全修補） |
| 基底 digest | `sha256:e9f565d3…` → `sha256:c88745c2…`（Node 22.23.5 → 22.24.0） |
| Python 套件 | `pypdf` 6.21.4 → 7.2.0（GHSA-vxwm-8m4v-3m2w，High；6.x 沒有修補版） |
| Debian 套件 | 具名升級 zlib、login／passwd、pam、glibc、util-linux 同族，取得上游已修補的 High |
| `run.mjs`、SDK 版本 | **未變** |
| 預設映像 | 移到 `-30`（2026-12-29） |

**對 Skill 的影響**：`pypdf` 7 拒絕在 `PdfReader` 讀出的頁面上直接 `merge_page`（常見的浮水印寫法），丟出 `DeprecationError` 並在訊息裡說明改法：先把頁面交給 `PdfWriter`，或用 `PdfWriter(clone_from=…)`。`-29` 接受舊寫法。

### 掃描

`grype` v0.121.0，漏洞資料庫 2026-12-28 建置、`valid`，`--only-fixed --fail-on high`：No vulnerabilities found，exit 0。

### 四項測項：CI 發佈的 digest，`-29` 同一套當對照

映像 `sha256:80ad4aba8732500aba750889cc6b40cb078c205a0c8ef88d8257604c66eacc3f`（`ghcr.io/arthurc02/skillhub-runtime-agent-sdk:2026.08-30`，commit `42b10725` 發佈）。發佈前先在本機建置的映像上跑過，結果相同。

負責人裁定不付費。模型供應商換成一支固定回應的替身，其餘都是真的：LiteLLM（`infra/images/gateway` 釘的 digest、`infra/compose/litellm-config.yaml` 原檔）、每次 Run 一把 Virtual Key、映像裡的 Agent SDK 與 `run.mjs`、唯讀 rootfs 與 tmpfs。整組跑在沒有對外連線的 Docker 網路。

| 項次 | `-29` | `-30` | 判定依據 |
| --- | --- | --- | --- |
| 1 Skill 載入條件 | ✅ | ✅ | 替身只在請求裡看到 Skill 的描述時才呼叫它：單一 Skill 與 Plugin 內的 Skill 都有 `skill_activation`，腳本產物寫出；沒裝 Skill 時不呼叫。`ask_person` 與 MCP 替身工具都送達 |
| 2 閘道相容與撤銷後 401 | ✅ | ✅ | 每次 Run 的呼叫都在自己的 Virtual Key 下；`/v1/models` 200，刪除後同一把 401 |
| 3 Prompt caching 計費欄位與對帳 | ✅ | ✅ | `cache_read_input_tokens` 等於 `LiteLLM_SpendLogs` 的 `cached_tokens` 加總；`cost_usd` 等於各筆 spend 加總 |
| 4 `usage` 事件的發出條件 | ✅ | ✅ | 正常結束 `token_source=result`；撞 token 上限以 exit 9 結束、`token_budget_exceeded`，仍發出一筆 `accumulated` |

**沒有證明的**：真的模型會不會選用 Skill，以及供應商現在實際回傳的欄位形狀。`sandboxd` 與平台的派送路徑也不在這次量測裡。
