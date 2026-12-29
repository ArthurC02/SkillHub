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

## `2026.08-27` → `2026.08-28`（2026-11-22）— **安全性修補：`hono` 與 `@hono/node-server`；未發佈，內容併入 `-29`**

`-28` 在 commit `f0ff7024` 宣告，`Runtime Image` 的 I-06 在推送前擋下（[run #45018569353](https://github.com/ArthurC02/SkillHub/actions/runs/45018569353)：基底 Node `22.23.4` 新增四則 fixable High），所以 registry 上沒有這個標籤。本節的 lockfile 修補原封不動帶進 `-29`，四項實測記在 `-29` 那一節。

`devctl dep-audit --full` 對 lockfile 列出 `hono`（Agent SDK → MCP SDK 的傳遞依賴）與 `@hono/node-server` 的七則 advisory，Nightly 的 `Runtime Image` 因此轉紅。`hono` 五則的首個修復版是 `4.13.16`、`@hono/node-server` 兩則是 `2.1.6`；對既有 lock 做最小變更更新落在 `hono 4.13.18`、`@hono/node-server 2.1.8`，兩者都在首個修復版之上，`npm audit` 歸零。

| 套件 | 原版本 | 修正版本 | 公告 |
| --- | --- | --- | --- |
| `hono`（npm，Agent SDK → MCP SDK 的傳遞依賴） | `4.13.13` | `4.13.18` | GHSA-4m76-xfj5-7975、GHSA-h7mg-cq63-vhpq、GHSA-46wx-v44x-9hh2、GHSA-4h7h-rv7c-7m2v（Moderate）與 GHSA-3gg2-335m-rxc6（Low）：`mount()` 轉出的路徑繞過掛載前綴內的中介層、`RegExpRouter` 對某些路由集與帶編碼換行符的路徑略過萬用中介層、`csrf()` 不擋 `text/ping` 的超連結稽核請求、`validator('form')` 對帶額外參數的 `multipart/form-data` 略過驗證、`css` helper 對跨模板與插值切開的收尾標籤不轉義（HTML 注入）。首個修復版 `4.13.16` |
| `@hono/node-server`（npm，同上傳遞依賴） | `2.1.5` | `2.1.8` | GHSA-qv5m-9pm6-hqp3、GHSA-jpvv-r467-5p4w（Moderate）：非同步 WebSocket 升級期間 socket 的 `ECONNRESET` 未處理會讓程序崩潰、請求路徑中的反斜線被當成路徑分隔符使反向代理的路徑存取控制被繞過。首個修復版 `2.1.6` |

**暴露面**：七則全部走不到。`hono` 是 MCP SDK 的 HTTP 伺服器傳輸拉進來的，`run.mjs` 走 stdio、不監聽埠，`mount()`／`RegExpRouter`／`csrf()`／`validator`／`css` helper 這些路由與中介層路徑都不會被建立；`@hono/node-server` 的 socket 處理同理走不到。照樣收，是因為它們在 lockfile 裡，`dep-audit` 的閘門看的是 lockfile。

**版本選擇**：對既有 lock 做最小變更更新（`npm update --package-lock-only`）停在 `4.13.18`／`2.1.8`——傳遞依賴只要仍滿足 `^4.11.4`／`^2.0.5` 就不動它；在無 `node_modules` 的乾淨目錄重新解析（`npm audit fix`）則落到 range 內最新 `4.13.20`／`2.1.11`。兩組都 ≥ 首個修復版、`audit` 同樣歸零。此處取前者，不加 `overrides` 把別人的傳遞依賴釘成我們的直接依賴——零安全增益、徒增維護面，下一次傳遞 bump 本就由同一道 nightly audit 接手。

**冷卻期**：`hono 4.13.18` 於 2026-11-11、`@hono/node-server 2.1.8` 於 2026-11-12 發佈，都已過 7 天。

| 欄位 | 值 |
| --- | --- |
| 變更 | `package-lock.json` 的 `hono`（`4.13.13` → `4.13.18`）與 `@hono/node-server`（`2.1.5` → `2.1.8`）；`ARG IMAGE_VERSION`。**沒有其他改動** |
| 新增的依賴 | 無 |
| SDK 版本 | `0.3.233`（**未變**） |
| 基底 digest | **未變** |
| `run.mjs` | **未變** |
| 預設映像 | 仍是 `-27`（`-28` 未發佈，見本節開頭） |

### 本機驗證（2026-11-22，沒有任何模型呼叫）

`npm audit`（`--omit=dev`）：原 lock 列出上表七則；換版後 `found 0 vulnerabilities`。`npm ci --omit=dev --no-audit --no-fund` 以新 lock 安裝成功（added 103 packages），容器外讀 `node_modules/hono/package.json` → `4.13.18`、`node_modules/@hono/node-server/package.json` → `2.1.8`，與 lock 一致。

## `2026.08-28` → `2026.08-29`（2026-11-22）— **安全性修補：基底映像的 Node；含 `-28` 的 `hono` 修補；四項實測通過，預設映像移到 `-29`**

`-28` 的 I-06 在推送前擋下基底 Node `22.23.4` 的四則 fixable High，換基底後一起收。`-28` 從未發佈，所以這一版對 registry 而言是從 `-27` 直接升上來：lockfile 的 `hono`／`@hono/node-server` 修補（見上一節）加上本節的基底。

| 套件 | 原版本 | 修正版本 | 公告 |
| --- | --- | --- | --- |
| Node（基底 `node:22-bookworm-slim`） | `22.23.4` | `22.23.5` | CVE-2026-123864、CVE-2026-123865、CVE-2026-123866、CVE-2026-123872（High），另有 CVE-2026-123867、CVE-2026-123871、CVE-2026-123875、CVE-2026-123877 等 Medium 一併消失 |

**暴露面**：Node 是 `run.mjs` 與 Agent SDK 的執行環境，每一次 Run 都在它上面跑 Skill 帶來的內容。

| 欄位 | 值 |
| --- | --- |
| 變更 | `FROM` 的 digest（`sha256:4b150b48…` → `sha256:e9f565d3…`，即 `node:22.23.5-bookworm-slim` 的 index digest）；`ARG IMAGE_VERSION`。lockfile 沿用 `-28` |
| 新增的依賴 | 無 |
| SDK 版本 | `0.3.233`（**未變**） |
| 基底 digest | **變更**，見上 |
| `run.mjs` | **未變** |
| 預設映像 | 移到 `-29`，見本節最後 |

### 本機驗證（2026-11-22，沒有任何模型呼叫）

以 CI 釘住的 `anchore/syft:v1.55.0@sha256:4cc92b64…` 與 `anchore/grype:v0.121.0@sha256:621d56d1…` 掃描本機建置 `skillhub-runtime-agent-sdk:2026.08-29-local`，漏洞資料庫 2026-11-22 建置、`valid`，`--only-fixed --fail-on high`：No vulnerabilities found，exit 0。同一個資料庫掃舊基底 `node:22-bookworm-slim@sha256:4b150b48…`：列出上表四則 High，exit 2。同一個映像、無網路：`node --version` → `v22.23.5`，`hono` → `4.13.18`，`@hono/node-server` → `2.1.8`，SDK → `0.3.233`；`id -u` → `65532`；`command -v npm` → 無；`.Size` → 1,352,822,581 bytes；version label → `2026.08-29`。

### 2026-11-22：四項測項，全部跑在 CI 發佈的 digest 上

| 欄位 | 值 |
| --- | --- |
| 映像 digest | `sha256:f3533e250608fe1816104cb486cea41467d290650f1f529e80b9a3d861c78389`（`ghcr.io/arthurc02/skillhub-runtime-agent-sdk:2026.08-29`，於 commit `1a8a4f8d` 發佈；以 digest `docker pull`，label → `2026.08-29`） |
| 環境 | 本機 LiteLLM（`skillhub-litellm-1`）＋ `skillhub_egress`；`sandboxd` 以 HEAD 交叉編譯、在 `debian:12-slim` 容器跑，`SKILLHUB_SANDBOX_IMAGE` **直接指上面那個 digest**；兩支測試二進位交叉編譯後在容器裡跑，repo 掛在容器的 `/C:/src/SkillHub`（Windows 上編出的測試二進位以編譯時的路徑找 migration）；允許清單只在暫存副本裡填 litellm 的 egress IP 與服務名，committed 的那份一字未動 |
| 費用 | 合計 **$0.046815**（`gpt-5.4-mini`，33 筆，以閘道 `LiteLLM_SpendLogs` 加總）：端到端六次 Run $0.018795（含下面那次預言誤判的 $0.003168）；harness 兩支 $0.028022；撤銷探測與被換掉的套件 $0 |
| 映像層 | 同一個 digest、從跑起來的容器讀：`node --version` → `v22.23.5`、`hono` → `4.13.18`、`@hono/node-server` → `2.1.8`、SDK `0.3.233`、`id -u` → `65532` |

| 項次 | 狀態 | 實測輸出 / 判定 |
| --- | --- | --- |
| **1. Skill 載入條件** | ✅ **通過，三種形狀各跑一次** | `TestEndToEndRunCallsTheModelThroughItsOwnVirtualKey` PASS（19.70s）、`TestEndToEndRunOfASkillInsideAPluginInstallsThatDirectoryAlone` PASS（16.29s）、`TestEndToEndRunOfAPluginInsideARepositoryDirectoryInstallsItsSkill` PASS（18.49s，見下）；`TestEndToEndRunHandsAQuestionOnlyThePersonCanAnswerBackAndStops` PASS（12.33s）；`TestEndToEndRunAnswersADeclaredListedMCPToolWithAStandIn` PASS（14.27s） |
| **2. 全數經閘道；金鑰撤銷後回 401** | ✅ **通過** | 每次 Run 的模型呼叫都在該 Run 自己的 Virtual Key 下（`skillhub-attempt-<id>` 六把，5／5／5／4／3／6 筆）。撤銷：新開一把限 `gpt-5.4-mini`、0.5 USD、6 小時的 Virtual Key 打 `/v1/models` → **200**，`/key/delete` → 200，同一把再打 → **401** |
| **3. Prompt caching 計費欄位與對帳** | ✅ **通過，六次 Run 全數對上** | `usage_object.prompt_tokens_details.cached_tokens`：Run 的 28 筆全部帶這個欄位，其中 16 筆非零，合計 282,583。對帳：六次 Run 回報 $0.003219、$0.003248、$0.003168、$0.002728、$0.002957、$0.003475，與各自 Virtual Key 的 `LiteLLM_SpendLogs` 加總到小數第六位全部相同 |
| **4. `usage` 事件的發出條件** | ✅ **通過** | `TestHarnessReportsUsageForACompletedTurn` PASS（15.18s，`in=18011 out=34 token_source=result`）；`TestHarnessStopsAtTheTokenCeilingAndStillReportsUsage` PASS（15.10s，撞上限仍回報 `in=18011 out=29`，provider 錯誤指向 `token_budget_exceeded`）。harness 以 master key 當 grant，`cost` 為 `null`，與 `-27` 相同 |

**套件位元組核對（不在四項清單上，同批驗證）**：`TestEndToEndRunRefusesAPackageWhoseStoredBytesAreNotTheAdmittedOnes` PASS（11.24s），沒有呼叫模型。

**第一次跑的一條紅，是測試預言而不是映像**：`TestEndToEndRunOfAPluginInsideARepositoryDirectoryInstallsItsSkill` 第一次 FAIL（16.27s，$0.003168）。Run 只裝了 `run-marker`、`SKILL-FILES=` 那條也對，但預言以換行切整份 tar 取值；模型寫 `check.txt` 沒留結尾換行時，tar 的 NUL 補位與下一個 header 接在同一行，取到的值帶著它們。預言改成在第一個 NUL 截斷（commit `d3207848`，`TestReadingAValueOutOfARunArchive` 以 archive 形狀直接證明，不呼叫模型）後，同一個 digest 重跑 PASS（18.49s）。

### 預設映像從 `-27` 移到 `-29`

四項在 `-29` 的 digest 上跑過之後移動：`apps/sandbox/cmd/sandboxd/main.go` 的 `SKILLHUB_SANDBOX_IMAGE` 預設、`ci.yml` 的 `RUNTIME_IMAGE_FOR_PROBE`（與它 `docker tag` 成的本地 tag）、`p02_docker_test.go` 的常數，以及 `automation.md` 的實跑範例。

## `2026.08-29` → `2026.08-30`（2026-12-29）— **安全性修補；四項以替身供應商量測，沒有呼叫付費模型**

| 欄位 | 值 |
| --- | --- |
| 變更 | `ARG IMAGE_VERSION`、基底 digest、Debian 具名升級、兩份鎖檔 |
| lockfile | `cross-spawn` 7.0.6 → 7.1.2、`hono` 4.13.18 → 4.13.28（安全修補） |
| 基底 digest | `sha256:e9f565d3…` → `sha256:c88745c2…`（Node 22.23.5 → 22.24.0） |
| Python 套件 | `pypdf` 6.21.4 → 7.2.0（GHSA-vxwm-8m4v-3m2w，High；6.x 沒有修補版） |
| Debian 套件 | 具名升級 zlib、login／passwd、pam、glibc、util-linux 同族，取得上游已修補的 High |
| `run.mjs`、SDK 版本 | **未變** |
| 預設映像 | 仍是 `-29`；同一套量測在發佈的 digest 上通過後才移動 |

**對 Skill 的影響**：`pypdf` 7 拒絕在 `PdfReader` 讀出的頁面上直接 `merge_page`（常見的浮水印寫法），丟出 `DeprecationError` 並在訊息裡說明改法：先把頁面交給 `PdfWriter`，或用 `PdfWriter(clone_from=…)`。`-29` 接受舊寫法。

### 掃描

`grype` v0.121.0，漏洞資料庫 2026-12-28 建置、`valid`，`--only-fixed --fail-on high`：No vulnerabilities found，exit 0。

### 四項測項：本機建置的映像，`-29` 同一套當對照

負責人裁定不付費。模型供應商換成一支固定回應的替身，其餘都是真的：LiteLLM（`infra/images/gateway` 釘的 digest、`infra/compose/litellm-config.yaml` 原檔）、每次 Run 一把 Virtual Key、映像裡的 Agent SDK 與 `run.mjs`、唯讀 rootfs 與 tmpfs。整組跑在沒有對外連線的 Docker 網路。

| 項次 | `-29` | `-30` | 判定依據 |
| --- | --- | --- | --- |
| 1 Skill 載入條件 | ✅ | ✅ | 替身只在請求裡看到 Skill 的描述時才呼叫它：單一 Skill 與 Plugin 內的 Skill 都有 `skill_activation`，腳本產物寫出；沒裝 Skill 時不呼叫。`ask_person` 與 MCP 替身工具都送達 |
| 2 閘道相容與撤銷後 401 | ✅ | ✅ | 每次 Run 的呼叫都在自己的 Virtual Key 下；`/v1/models` 200，刪除後同一把 401 |
| 3 Prompt caching 計費欄位與對帳 | ✅ | ✅ | `cache_read_input_tokens` 等於 `LiteLLM_SpendLogs` 的 `cached_tokens` 加總；`cost_usd` 等於各筆 spend 加總 |
| 4 `usage` 事件的發出條件 | ✅ | ✅ | 正常結束 `token_source=result`；撞 token 上限以 exit 9 結束、`token_budget_exceeded`，仍發出一筆 `accumulated` |

**沒有證明的**：真的模型會不會選用 Skill，以及供應商現在實際回傳的欄位形狀。`sandboxd` 與平台的派送路徑也不在這次量測裡。
