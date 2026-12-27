# M2：Skill Lab — 證據入口

本檔只保留 M2 當時實測的原始數據與判定證據；現行規格與工作狀態見 [`02`](../../02-specifications-and-acceptance-criteria.md)、[`03`](../../03-work-items.md)，殘項見 [`04`](../../04-backlog-and-handoffs.md)，架構規則見 [ADR](../../../adr/README.md)。本檔不是現行操作說明。

## 檔案地圖

| 檔案 | 內容 |
| --- | --- |
| [`m2-work-items-audit.md`](m2-work-items-audit.md) | M2 工作項逐項對帳與退回理由（含 PDM-005 token 硬上限無人強制的孤兒殘項，§9.1） |
| [`content-baseline-report.md`](content-baseline-report.md) | 45 個真實 Skill 的端到端基準試跑、成本、Agent 相容軸量測與三輪重測 |

## 開發環境限制

本機 Windows 無法跑 gVisor（`runsc` 需 Linux），開發用 DockerProvider、生產用 gVisor；隔離驗證（SEC-009、SBX-010）屬部署期，見 [Sandbox 隔離與執行安全](../../../adr/README.md#sandbox-隔離與執行安全)。

## 第四批交付摘要(2026-08-16)

第一次真實的端到端 Run：真 Skill 套件、真沙箱、真 Agent SDK、真模型呼叫，成本進 Trace。以下是當時量到的事實。

### 網路拓撲(SBX-007)

```
[worker/api]──┐                     skillhub_default
[sandboxd]────┼── postgres ── seaweedfs ── litellm ─┐
              │                                     │ skillhub_egress (internal: true)
              └── (docker daemon) ── sandbox 容器 ───┘
```

- `skillhub_egress` 是 `internal: true` 的 Docker network，沒有對外路由，網路上只有 LiteLLM 閘道。沙箱只在 `RunRequest.egress.allow` 含 `model_gateway` 時接上該網路；`allow` 為空維持 `--network none`。
- 物件儲存刻意不在這張網路上：SeaweedFS 若讓沙箱直連，預簽 URL 形同虛設，因此物件位元組由 sandboxd 代搬。
- 生產級 Egress Proxy、域名允許清單、DNS 固定解析與目的地記錄屬部署期，本批只做了 dev 節點的網路面隔離。

### Grant 流向(SBX-008)

```
dispatch:  worker ──presign(GET pkg / GET dataset / PUT artifacts)──> RunRequest.object_grants
           worker ──POST /key/generate(alias=attempt id, max_budget, tpm_limit, models)──> RunRequest.model_gateway
沙箱輸入:  sandboxd 用 grant 下載 → docker exec /bin/tee 寫進容器 → 最後寫 ready 標記
沙箱輸出:  sandboxd docker exec /bin/tar 讀出 /out/artifacts → 過濾上限 → PUT 到 artifact grant
cleanup:   worker ──POST /key/delete(key_aliases)──> 撤銷(冪等)
```

- `docker exec` 是被迫的：對唯讀 rootfs 的容器 `docker cp` 被 daemon 拒絕（實測：`container rootfs is marked read-only`）；對 `/out` 這類 tmpfs，copy API 對照 rootfs 層解析路徑，一律回「找不到」（對 daemon 實測確認）。bind mount 違反基線 C-05。
- `/out` 是 tmpfs，workload 行程一結束內容即丟，而 `docker exec` 需要執行中的容器，所以 workload 寫 `/out/.workload-done` 後等待，sandboxd 排完 trace、收完 artifact 才寫 `/out/.collected` 放行。崩潰、被殺、逾時的 workload 不走這條路，只剩 2 秒 ticker 已推出的部分。
- 撤銷以 alias 定址（`skillhub-attempt-<run_attempt_id>`），不存金鑰本身；簽發失敗即不派送（fail-closed）。
- 一個 attempt 一個封存（`run-artifacts/<run_id>/<attempt_id>/artifacts.tar`），因為預簽是逐物件的，平台在 workload 產出前不知道檔名。

### 成本對帳(TRACE-004)

harness 用自己的 Virtual Key 讀閘道 `/key/info` 取本 Run 的 spend，刻意不採 SDK 的 `total_cost_usd`（SDK 用本地價目表對閘道解析的模型名估算，標 `cost_source: gateway` 會是假的）。閘道 spend 是非同步 flush，harness 先等 2.5 秒並讀到數字不再變動為止。同一次 Run 的對帳：

| 來源 | 數字 |
| --- | --- |
| Trace `usage.cost_usd` | `0.00571125` |
| 閘道 `LiteLLM_SpendLogs` 四次呼叫合計 | `0.00036975 + 0.00211590 + 0.00181905 + 0.00140655 = 0.00571125` |

一致。這仍是讀數不是帳本：最後一次 flush 若落在最後一次輪詢之後會少算，權威對帳來源是閘道的 per-key spend（[模型閘道與可觀測性](../../../adr/README.md#模型閘道與可觀測性)）。

### 端到端證據

`services/platform/internal/identity/e2e_gateway_integration_test.go`，以 `SKILLHUB_E2E_SANDBOX_URL` 開關（CI 不跑，會花錢）。一次通過的實跑：

- 路徑：真 Skill 套件進 SeaweedFS → preflight 摘要 → 確認 → `POST /skills/{id}/runs` → 排程選中 sandboxd → 派送（含 grants 與 Virtual Key）→ 沙箱容器（Node 22 + Agent SDK 0.3.233）接上 `skillhub_egress` → 模型呼叫經 Virtual Key → trace 推回平台 → artifact 收集上傳 → cleanup 撤銷金鑰。
- Trace 六個事件依序入庫（遮罩後）：`skill_activation`(run-marker)→ `tool_call`(Skill)→ `tool_call`(Write `/out/artifacts/marker.txt`)→ `agent_output` intermediate/final(`DONE`)→ `usage`(`input_tokens: 49518`、`output_tokens: 226`、`cost_usd`、`cost_source: gateway`)。
- Artifact：封存內含 `marker.txt` = `SKILLHUB-E2E-OK`。
- 金鑰撤銷：cleanup 後 `LiteLLM_VerificationToken` 內該 alias 為 0 列；以同法鑄一枚金鑰，撤銷前 `/key/info` 回 200，撤銷後 `/key/info` 與 `/v1/messages` 皆回 **401**。
- 花費：單次 Run 約 **$0.006–0.017**（mini 級，四次呼叫）；本批含除錯的閘道總花費約 **$0.24**。

### 實測推翻的既有假設

**Agent SDK 0.3.233 的 Skill 載入條件與 PDM-003 Spike（claude-agent-sdk 0.2.137）相反。** 實測：`settingSources: ["project"]` 在 0.3.233 完全發現不到專案 skill（`init.skills` 只有內建 plugin），**省略 `settingSources`** 才發現得到；且 0.3.x 把 skill 啟用從 `allowedTools` 移到獨立的 `skills` 選項（`allowedTools` 傳 `'Skill'` 已標為 deprecated）。`run.mjs` 改為「省略 `settingSources` ＋ `skills: "all"`」，檔頭註明每一條都是靜默失效，改動必須重新實測。

### 留給 CONTENT-007/008 的接點:跑一個 Skill 的最短路徑

當時的環境配方（起 litellm、建 runtime image、以容器跑 sandboxd、worker／api 環境變數表）是里程碑當時的證據，不是現行操作，已移除；照它逐字做會得到一個沒有網路的 Run（sandboxd 後來多了 fail-closed 前置）。現行做法見 [automation](../../../development/automation.md)。留存的實測教訓：

- api 程序也要讀閘道與 Provider 設定：`defaultPolicy()` 在 API 程序組 `policy_snapshot.egress.allow`，沒有它允許清單為空，沙箱被派到 `--network none`，Agent SDK 對閘道空等到 `Request timed out`（實測 188 秒）；api 沒有 Provider 設定則 Preflight 的 Provider 摘要只寫 `unassigned`。
- Prompt 必須點名 Skill（PDM-011 實測自主觸發率為 0），並要告訴 Agent 把產物寫到 `/out/artifacts/`；Dataset 掛在 `/work/data/<file_name>`。
- SeaweedFS 必須帶 S3 金鑰，匿名 bucket 無法 `PresignGet`，Run 會以 fail-closed 結束。

## 殘項收斂批:平台限制與成本正確性(2026-08-16)

### 閘道預算 50 倍誤差:根因是保留而不是計數(乙-3)

LiteLLM 自 v1.84 起對每個在途請求做樂觀預算保留：先把該請求的理論最大成本（全部 input token 以未快取單價 ＋ `max_tokens` 以 output 單價）加到金鑰預算計數器，請求結束再換成實付。對試跑預設層 `gpt-5.4-mini`，output 單價 `4.5e-6`/token，光 `max_tokens=64000` 就保留 **$0.288**，與整個 $0.50 的 per-Run 預算同量級，所以兩個重疊的請求就能把計數器頂到上限，之後每個請求都收到 429；`LiteLLM_SpendLogs` 記的是實付，兩邊差 50 倍。單一序列請求永遠不會觸發，這也是基準試跑報告 §6.2 的兩個對照實驗排除不掉它的原因。

本機實驗(1.96.2，同一把 `max_budget=0.5` 金鑰)：

| 情境 | 結果 |
| --- | --- |
| 序列 3 次(`max_tokens=64000`) | 全部 200 |
| 併發 4 次 | 第 3、4 次 **429 `Current cost: 0.78845825`** |
| 同一把金鑰全程實付(`/key/info`) | **$0.00096**(相差 821 倍) |

處置是配置修正：`infra/compose/litellm-config.yaml` 加 `general_settings.disable_budget_reservation: true`。改後複驗：

| 驗證 | 結果 |
| --- | --- |
| 同一組併發 4 次 | **無任何預算 429**(第 4 次撞到 `tpm_limit`，那是另一個煞車，行為正確) |
| 反證強制仍在：`max_budget=1e-06` | 第 2 次起 429，且 `Current cost: 0.00048` **等於該金鑰實付** |

PDM-003 v5 的 $0.50 不改（基準試跑中位數 $0.0566、最大 $0.2367）。代價寫在配置註解：改為讀取時強制，在途請求會跑完，超額上界是它們的實付金額。
