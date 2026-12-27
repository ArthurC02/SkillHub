# 部署檢查表

把系統部署到一台新環境時照順序做的事：誰做、做什麼、驗什麼。步驟的細節在[控制平面](control-plane.md)與[沙箱節點](sandbox-node.md)兩份 runbook；還缺什麼在 [`04`](../plans/04-backlog-and-handoffs.md)。

任一節沒有成立就不上線；沙箱驗收沒有例外流程。

## 1. 甲類四項（見 [Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)）

| # | 誰 | 做什麼 | 驗什麼 |
| --- | --- | --- | --- |
| 甲-1 | 負責人＋真機 | `SEC-009` 十個測項全跑 | **46 項基線全數 pass、0 項 unknown**。任一 fail 或 unknown 即不得開放，**無例外流程**。證據落 `tools/sec009/acceptance/<日期>-<節點>/`（判定表 ＋ `versions.txt` 進 repo，原始輸出留 CI artifact 並附連結），保存 ≥ 1 年 |
| 甲-2 | 同上 | `SBX-010` 的工作項側 | 同甲-1。**現有的真實容器驗證（非 root、唯讀 rootfs、無主機掛載、pids 上限、逾時強停、清理冪等）不等於逃逸測試通過** |
| 甲-3 | 同上 | `SBX-005`／`007` 的生產網路面 | 每 Run netns ＋ `--icc=false`（關掉 dev 現存的**不需逃逸**的跨 Run 橫向路徑）；nftables default-deny、沙箱沒有 DNS（閘道位址是 IP 字面值）；`infra/egress/allowlist.yaml` 的 `pinned_ip` 已填實際值且**不是控制平面節點**（[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)的強制條件，由測項 T5-7 抓）。**LiteLLM 必須移到沙箱面專屬節點**——現行 compose 的 `127.0.0.1:4000` 是 dev 形態，生產不可複製；出口記錄在控制平面查得到：送一個 Run 後照[控制平面 runbook](control-plane.md) §7，位址記錄的 `assigned`／`released` 與同一個位址在那段時間的出口記錄（放行的帶兩個方向的計數、被擋的帶擋下它的規則）對得起來 |
| 甲-4 | 同上 | `SBX-002` 的閘門 A 節點准入探針 | 探針在**真實節點上**查得到已發佈映像的 SBOM 與掃描 attestation；到期前 7 天告警的**發送端**已接 |

**兩個要在第一台節點上先確認的未知數**：

1. **gVisor 的 `systrap` 平台是否真的不需巢狀虛擬化**（[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)只說「待部署批第一台節點實測確認」）。**把「一台節點、跑通一個 Run」獨立成最小驗證，不要等其餘做完才發現節點跑不起來。**
2. `infra/nodes/gvisor-baseline.txt` 必須填實際版本（**非 `unset`**），否則 `SEC-009` 的前置條件②不成立、整批判 unknown ＝ fail。

- **`unset` 在兩個檔案裡都會安靜地通過**：`infra/egress/allowlist.yaml` 的 `pinned_ip: unset` 與 `infra/nodes/gvisor-baseline.txt` 的 `unset` 都代表「還沒有節點」，兩者都 fail-closed（前者 render 不出任何 accept 規則，後者沒有可比對的基準），所以**節點會正常起來、Run 會安靜地到不了閘道**。`.github/workflows/egress-allowlist.yml` 只檢查 YAML 的不變式，**沒有任何檢查會說「這台活著的節點是用 `unset` 建的」**。因此：**節點建置後、跑第一個 Run 之前，在真機上確認 `nft list ruleset` 有指向閘道 IP:port 的 accept 規則、且 `runsc --version` 對得上 `gvisor-baseline.txt` 的實際版本；任一處仍是 `unset` 就停止建置**——不要用「Run 失敗」去發現它，那是部署日最難診斷的一種失敗。

## 2. Migration 套用（順序是硬的）

**部署 schema 必須到 repo 的 HEAD（`ls db/migrations | tail -1`）。**

```bash
# 一份一個交易、數字序。DEPLOYED ＝ 這個資料庫已經套用到的最後一份
DEPLOYED=0000   # 全新資料庫
for f in db/migrations/[0-9][0-9][0-9][0-9]_*.sql; do
  n=$(basename "$f"); n=${n%%_*}
  [ "$((10#$n))" -le "$((10#$DEPLOYED))" ] && continue
  psql -v ON_ERROR_STOP=1 --single-transaction -f "$f" || { echo "stopped at $f"; break; }
done
# 資料回填不在這裡：它要等 §4 種入之後才有列可以更新

# schema HEAD smoke check：四項任一為空都不可啟動 HEAD binary
psql -Atqc "SELECT to_regclass('public.evaluation_model_usage')"
psql -Atqc "SELECT to_regprocedure('public.enforce_run_status_transition()')"
psql -Atqc "SELECT to_regprocedure('public.enforce_trace_stream_seq()')"
psql -Atqc "SELECT to_regclass('public.trace_events_run_ingest_seq_idx')"
# HEAD 0078 的產物（應為 1）；HEAD 前進時換成新 HEAD 的產物
psql -Atqc "SELECT count(*) FROM pg_constraint WHERE conname = 'runs_finished_exactly_when_terminal'"
# 三個「只有欄位、值由 §4 的回填寫入」的欄位是否都在（應為 3；不是 3 就是上面的迴圈沒跑完）
psql -Atqc "SELECT count(*) FROM information_schema.columns
             WHERE table_name = 'skills'
               AND column_name IN ('redistribution', 'curation_tier', 'category')"
```

**套用前後必須做的事**：

- [ ] **重建 `cmd/api`／`cmd/worker`／`sandboxd` 到 HEAD** 並帶齊環境變數（見 §3）。舊二進位在新 schema 上會以難看的方式失敗。
- [ ] **既有資料庫跨過 `0049`～`0051`**：照 [account-purge-write-fence-rollout.md](account-purge-write-fence-rollout.md) 先停掉舊版 API／Worker／Maintenance 再套用，不可混部滾動更新。全新資料庫沒有舊程序，這一格不適用
- [ ] **跨過 `0059` 之後**：照 [purge-role-cutover.md](purge-role-cutover.md) 讓 `cmd/maintenance` 以 `skillhub_purge` 角色連線（`SKILLHUB_PURGE_DATABASE_URL`）。未設時清除工作以 API 角色執行並印一行 log，不會失敗，所以不會有人發現
- [ ] **`0027` 套用前，dev 上的打包路徑只會回 `license_unknown`**（`redistribution` 欄位不存在 ⇒ fail-closed）。這是正確行為，不是故障。

## 3. 部署設定（未設會安靜地關掉功能）

| 變數 | 不設的後果 | 值從哪來 |
| --- | --- | --- |
| `PACKAGING_PROFILES_DIR` | 零個打包目標，**每條打包路由 503** | 預設 `contracts/packaging/profiles` |
| `DOWNLOAD_ARTIFACT_RETENTION` | **未設或非法即 fail-closed：打包建立回 503，不得產生下載 Artifact** | 2160h（90 天） |
| `ANALYTICS_RETENTION` | **不設 cookie、不寫任何一列** ⇒ `BETA-002` 的漏斗量不到任何東西；`maintenance rotate-partitions` 略過 analytics 的分割、保留既有分割；**設了卻不是正的 Go duration（例如 `0s`、`-1h`、`90 天`）時 API 拒絕啟動、輪替那一步失敗並點名這個鍵**（§6） | 至少 4320h（180 天） |
| `TRACE_RETENTION` | **`maintenance rotate-partitions` 的 trace 那一步失敗**（analytics 那一步照常依 `ANALYTICS_RETENTION` 執行）⇒ **`trace_events` 的月分割既不會被預先建立，也不會被丟棄**。Trace 寫入本身不受影響，事件照收，只是全部落進 `trace_events_default`（§6） | 2160h（90 天） |
| `BETA_ALLOWLIST` | 閘門關閉，**任何有 GitHub 帳號的人都能用** | 部署者填入的邀請名單 |
| `RUN_QUOTA` | **未設＝強制內建的四個額度值**；只有字面值 `off` 會關掉次數額度，同時 preflight 不帶配額區塊 | 上線初期設 `off`（負責人裁定上線初期不限制次數；每 Run 的閘道預算、TPM 與 token 上限照常強制） |
| `RATE_LIMIT` | **只有 `off` 會關掉它**；未設或填任何其他值（含填一個數字）都是啟用預設 60/min、burst 30。方向與上面幾列**相反**：未設＝有保護 | 保持未設 |
| `FEEDBACK_RETENTION` | **fail-closed，比照 `AUDIT_RETENTION`**：未設或非法時 `maintenance purge-feedback` 拒絕啟動 ⇒ `feedback_reports` 的自由文字**沒有保存期、沒有清除**。這是本 repo 唯一一個「在收、卻沒有期限也沒有 sweep」的資料類別，而它收的是使用者用自己的話寫的回饋文字 | 依 `02:NFR-002a` |
| `OPERATOR_USER_IDS` | 沒有人能操作 `/admin/dispatch*`（P1 停派送只能改 DB） | 負責人自己 |
| `LITELLM_API_KEY` | **這裡放的必須是一把由 master key 簽發的 Virtual Key，帶 `max_budget` 與模型白名單；放 master key 是部署缺陷。** master key 不只是「一把預算很大的 key」，它是閘道**管理 API 的管理員憑證**——可以簽發 Virtual Key、讀取全部 key 的 spend、（`STORE_MODEL_IN_DB` 開啟時）改動模型路由。把它交給 `apps/llm`，等於讓一個處理**不受信任套件內容與使用者 prompt** 的行程持有整個模型出口的管理權，而[模型閘道與可觀測性](../adr/README.md#模型閘道與可觀測性)的決策段逐字寫著「Python 服務與 Sandbox 只持有 Virtual Key」。 | 部署時由 master key 簽發；`LITELLM_MASTER_KEY` 只留在閘道那一側 |
| `SKILLHUB_MODEL_GATEWAY_*` | 沙箱被派到 `--network none`，Run 全部失敗 | 既有 |
| `OBJSTORE_ENDPOINT`／`OBJSTORE_ACCESS_KEY`／`OBJSTORE_SECRET_KEY`／`OBJSTORE_BUCKET`／`OBJSTORE_SSL` | `ErrNoStore` ⇒ 打包 503；`OBJSTORE_SSL` 未設＝明文連線 | 部署的物件儲存；走公網時 `OBJSTORE_SSL=1` |
| `APP_URL` | 沒有 `COOKIE_INSECURE=1` 時，未設或不是合法網址 ⇒ **`cmd/api` 拒絕啟動**（同源寫入檢查沒有來源可比對） | 公開網址，`https://` 開頭 |
| `DEV_LOGIN`／`COOKIE_INSECURE`／`DEV_CORS_ORIGIN`／`IMPORT_ALLOW_INSECURE`／`IMPORT_EXTRA_HOSTS` | `.env.example` 填的是開發值。`APP_URL` 是 https 時任一有設 ⇒ **`cmd/api` 與 `cmd/worker` 拒絕啟動**；`DEV_LOGIN=1` 沒配 `COOKIE_INSECURE=1` 時兩者也拒絕（worker 把它讀成開發部署，會接受共用主機核心的沙箱） | 全部不設 |
| `GITHUB_CLIENT_ID`／`GITHUB_CLIENT_SECRET`／`OAUTH_REDIRECT_URL` | **沒有任何登入方式**（公開部署拒絕 dev login） | GitHub OAuth App；callback 是 `<APP_URL>/auth/github/callback` |
| `GENERATE_SKILL_EXPOSED`／`CREATION_EXPOSED` | 未設＝不曝光，見 `01` §10.2 | **保持未設**；只有字面值 `on` 會打開 |
| `LLM_SERVICE_URL`／`LLM_SERVICE_TOKEN` | 搜尋只剩 FTS、評估判定一律 `undetermined`；**種入之前就要設**，種進去的內容不會事後補索引 | `apps/llm` 的內部位址；同一把隨機 token 給 `cmd/api`、`cmd/worker` 與 `apps/llm` |
| `SKILLHUB_TRACE_INGEST_URL`／`SKILLHUB_TRACE_INGEST_SECRET` | Run 的 Trace 收不到（`cmd/api` 只印一行 warning） | `cmd/api` 與 `cmd/worker` 設同一組；URL 必須是沙箱節點連得到的 API 位址 |
| `SKILLHUB_SANDBOX_PROVIDERS`／`SKILLHUB_SANDBOX_TOKEN_<NAME>` | 沒有 provider ⇒ 每個 Run 都派不出去；有 provider 卻沒有它的 token ⇒ **`cmd/api` 與 `cmd/worker` 拒絕啟動** | `name=http://節點私有位址:9000`；`<NAME>` 是大寫的 provider 名稱，值等於該節點 `sandboxd` 的 `SKILLHUB_SANDBOX_TOKEN`（[沙箱節點 runbook](sandbox-node.md) §5） |

**完整變數清單是 [`.env.example`](../../.env.example)**：`automation-check` 的 `env-declared` 保證每個服務讀的變數都列在裡面，`capability-table` 保證每一列都說得出它擋著什麼。本表只列不設會安靜壞掉、或設錯會變危險的。

**沙箱節點（`sandboxd`）另有一組**。照[沙箱節點 runbook](sandbox-node.md) 建的節點，除了 token 以外都由建置腳本寫好，而且 `sandboxd` 每次啟動前會再檢查一次；下面三項是手動建節點時要自己做到的事：

- [ ] `SKILLHUB_SANDBOX_TOKEN` 必填（未設拒絕啟動），值與平台側 `SKILLHUB_SANDBOX_TOKEN_<NAME>` 相同
- [ ] `SKILLHUB_SANDBOX_RUNTIME=runsc`。**只有設了它，下面這些拒絕啟動的檢查才會生效**：`SKILLHUB_SANDBOX_IMAGE` 必須是 `@sha256:` digest、`SKILLHUB_SANDBOX_DEV_CMD` 與 `SKILLHUB_CLEAN_MODE` 必須未設、`SKILLHUB_SANDBOX_P02_TARGETS` 必須列出沙箱不得連到的位址（控制平面的 Postgres、API、物件儲存、雲端 metadata）
- [ ] `SKILLHUB_SANDBOX_NETWORK` 有設時 `SKILLHUB_SANDBOX_EGRESS_ALLOW` 必填，指向由 `infra/egress/allowlist.yaml` render 出來的規則（§1 的 `unset` 陷阱）

**映像與啟動順序**：

- [ ] 五個映像由 CI 在 main 推到 GHCR，tag 是 commit SHA：`ghcr.io/arthurc02/skillhub-platform`、`skillhub-web`、`skillhub-llm`、`skillhub-postgres`（pgvector＋WAL-G，推送前 CI 先做一次備份→還原→比對）、`skillhub-sandboxd`（沙箱節點從它取出執行檔）。**全部取同一個 SHA**，且那個 SHA 的 CI 是綠的（`devctl ci-status <sha>`）；platform 映像裡有 `api`／`worker`／`maintenance`／`reindex` 四個指令
- [ ] 順序：Postgres 與物件儲存 → §2 migration → `apps/llm` → `cmd/worker` → `cmd/api` → web。**worker 必須在跑**：月分割的建立在 worker，不在 cron
- [ ] 控制平面照 [控制平面 runbook](control-plane.md) 建立：user-data 由 `tools/deploy/render.py` 產生、秘密放 `/etc/skillhub/secrets`（600）、TLS 由 Caddy 自動申請、Postgres 連續封存＋每日完整備份＋每月還原演練、保存期工作由 systemd timer 觸發。**上線前手動跑一次備份與一次演練，演練印出的列數與線上資料庫對過**（runbook §3）；migration 用 `skillhub-migrate`，不照上面 §2 手打

**反向代理後面的速率限制讀 `TRUSTED_PROXIES`**：限制器預設以連線的來源位址分桶，不讀 `X-Forwarded-For`（客戶端能設的標頭就是客戶端能選的桶）。連線來自 `TRUSTED_PROXIES` 列出的位址或網段時，才讀 `X-Forwarded-For`，從右往左取第一個不是可信代理的位址。**前面擺了代理卻沒設它，全部使用者會共用 60/min、burst 30，而且一起被 429**；設了無法解析的值 `cmd/api` 拒絕啟動。控制平面的 compose 已給 Caddy 與 web 固定位址並對 `platform-api` 設好，不需要另外設定；只信任這兩個位址而不是整個網段，因為 Docker 轉發進來的連線有時以網段閘道位址出現，信任它會讓那些使用者又共用一個桶。

- [ ] 上線後從兩個不同的外部位址各打 `GET /api/skills/search?q=x`（未登入搜尋，有限速）直到 429，驗另一個位址仍是 200。IPv6 按 /64 分桶。

**兩個 roster 的 fail-closed 方向相反，部署時要各驗一次**：`operator.roster` 寫不成 ⇒ **不承認任何 operator**；`beta.roster` 寫不成 ⇒ **誰都進不來**。兩者都是啟動時寫一筆 audit event。

## 4. 策展內容種入

- [ ] **種入要用一個只綁 loopback 的臨時 `cmd/api`**。三支種入腳本都用 dev login，而公開部署拒絕 `DEV_LOGIN=1`。在部署主機上用同一組 `DATABASE_URL`、`OBJSTORE_*`、`LLM_SERVICE_*` 另起一個：`API_ADDR=127.0.0.1:18080`、`APP_URL` 與 `BETA_ALLOWLIST` 不設、`COOKIE_INSECURE=1`、`DEV_LOGIN=1`，腳本一律帶 `--api http://127.0.0.1:18080`。**種完就停掉它**；之後公開的 `cmd/api` 不接受 dev login，種入帳號因此無法從外面登入
- [ ] `python tools/content/import_seed.py --api http://127.0.0.1:18080`（45 筆目錄，登入帳號 `seed-importer`）→ 驗 **45/45 imported**
- [ ] 把種入帳號的 Workspace 標成目錄（沒有端點做這件事）：`UPDATE workspaces w SET is_catalog = true FROM user_identities i WHERE i.user_id = w.owner_user_id AND i.provider = 'dev' AND i.provider_user_id = 'seed-importer'` → 驗 `UPDATE 1`
- [ ] `python tools/content/seed_testcases.py --api http://127.0.0.1:18080 --user seed-importer --dry-run` → 驗 **15 筆都解析得到 Skill**
- [ ] 拿掉 `--dry-run` 重跑 → 驗 **15 建立、67 條驗收條件、5 筆帶 rubric、22 個 rubric item 逐筆指得到真的驗收條件、每筆 2 個 Dataset**
- [ ] 再跑一次驗冪等 → **15 筆 `exists_skipped`，零寫入**

**為什麼這一步不能跳過**：`selectTestCases` 以 `workspaces.is_catalog` 判定「這是不是平台策展的產物」，**沒有種入就沒有任何 Test Case 能入包**，`PACK-005` 在該部署上永遠只會產生 `not_curated` 排除。

### 4.1 種入之後的資料回填

**migration 給的是欄位，值由這幾支腳本寫入。** 三支都以**名稱比對目錄 Workspace 的列**，所以**在上面的種入之前跑會更新 0 列、正常結束、零錯誤零告警**——畫面上只是少一整層資訊。這正是 `0042`（精選層）與 `0053`（分類）此前在整份檢查表裡零命中的原因：它們的欄位進了 schema，值沒有人負責。**都可重跑。**

```bash
psql -v ON_ERROR_STOP=1 --single-transaction -f tools/content/backfill-redistribution.sql
psql -v ON_ERROR_STOP=1 --single-transaction -f tools/content/backfill-category.sql
psql -v ON_ERROR_STOP=1 --single-transaction -f tools/content/restrict-anthropic-sa-display.sql
python tools/content/curate_seed.py --api http://127.0.0.1:18080 --user seed-importer --operator <臨時 cmd/api 的 OPERATOR_USER_IDS 裡的帳號>
(cd apps/platform && go run ./cmd/reindex)   # 或 platform 映像的 reindex 指令
```

| 腳本 | 需先套用 | 驗什麼（數字對不上就停下） | 不跑會怎樣 |
| --- | --- | --- | --- |
| `backfill-redistribution.sql` | `0027` | **`UPDATE 90`**，分佈 **41 `allowed`／4 `blocked`／0 `unknown`**（4 筆 blocked ＝ `anthropics/skills` 的 `docx`／`pdf`／`pptx`／`xlsx`） | 全部停留在 `unknown` ⇒ fail-closed，**每一筆都打不出包**（打包的授權閘門看的就是這個欄位） |
| `curate_seed.py` | `0076` | **15 筆全部回 `curated`**，每筆印出被審的版本；有 `skill_absent` 就是種入沒完成（只看目錄擁有者自己的 Skill，Fork 不在其中） | 目錄全是 `已索引`，**首頁的「精選（N）」書架與 `?tier=curated` 都是空的**，`01` §8 的三層策略在畫面上不成立 |
| `backfill-category.sql` | `0053` | 目錄列 **文件 10／寫作 10／資料 25**（`SELECT category, count(*) FROM skills s JOIN workspaces w ON w.id = s.workspace_id AND w.is_catalog WHERE s.deleted_at IS NULL GROUP BY 1`；Fork 另外回填，不在這個數裡） | **首頁四個分類 chip 全是 `0`、`?category=` 篩不出任何東西**，而它們不會報錯——空目錄與沒回填長得一模一樣 |
| `restrict-anthropic-sa-display.sql` | `0023` | **`UPDATE 4`**（`docx`／`pdf`／`pptx`／`xlsx`，全新部署還沒有 Fork） | 那四筆的檔案可以下載、可以試跑，「授權受限展示」的處置等於沒做。單筆的設定與解除走 operator 端點；這支 SQL 用在一次涵蓋目錄項與既有 Fork |
| `cmd/reindex` | 上面全部 | 印出 `search projection rebuilt`，且 `SELECT category, count(*) FROM search_documents GROUP BY 1` 與上面的分類分佈一致 | 列表與搜尋讀的是 `search_documents` 投影，手跑的 SQL 應用程式看不到：**分類 chip 與精選書架照舊是回填前的值** |

**兩支刻意不在這一批**：

- `backfill-self-supplied.sql`（`0036`）：新部署**不需要跑**。它只改「使用者自行匯入、且仍是 `unknown`」的列，而新部署還沒有這種列；今天的上傳路徑在 `skill/admission` 就會寫下 `self_supplied`。它是給既有部署補歷史列的。
- `backfill-agent-compatibility.sql`（`0022`）：**跑了會插 0 列**，因為它的 `source_run_id`／`measured_at`／`capability` 全部來自**該部署上真的存在的 Run 與 Trace**。**後果要先知道**：新部署的 `skill_runtime_compatibility` 是空的，「Agent 相容（實測）」在那台機器上每一筆都是 `unverified`——那是誠實的（沒有人在這台機器上測過），但與 dev 上看到的畫面不同，不要當成故障去查。

## 5. 可觀測性與告警

- [ ] **Alertmanager 部署 ＋ 通知路由**——單人團隊裡，最高級告警必須送得到那一個人。部署與設定在控制平面 compose 裡；**驗的是送達**：`systemctl start skillhub-alert@test.service` 之後信箱真的收到（[runbook](control-plane.md) §5）
- [ ] Grafana dashboard；`O11Y-003` 的門檻值上線後回填（首發值是預設非實測校準值）
- [ ] 驗 `TraceMaskingStopped` 這條規則真的會觸發並送達（**`NFR-002` 沒有其他偵測器**）
- [ ] 驗閘門 A 到期前 7 天告警的發送端（甲-4 的一部分）：發送端是每日的 `runtime-scan-expiry.yml`，剩 7 天以內或稽核任一項不是 PASS 時開 GitHub issue；驗的是負責人真的收到那封 issue 通知（手動 `workflow_dispatch` 一次，`warn_days` 填 31）

## 6. 對帳器與排程

- [ ] `cmd/maintenance purge-accounts` 接上 cron（**程式刻意不自帶 scheduler**）；`PURGE_GRACE` 預設 720h
- [ ] `cmd/maintenance purge-run-artifacts` 接上**每日** cron。承諾對象：資料保存政策（`GET /policy/data-retention`）「試跑產出的檔案」（90 天，[`05` R-11](../plans/05-pending-rulings.md)）。**驗一次真的刪掉了位元組，不只是標了欄位**——`expires_at` 到期只會讓畫面標示過期，位元組要這個 job 才會走
- [ ] `cmd/maintenance purge-datasets` 接上**每日** cron。承諾對象：資料保存政策「上傳的 Dataset 90 天」。逐列 `expires_at`，**刻意沒有單一環境變數**（理由在 `cmd/maintenance/main.go`）。**同樣要驗位元組**
- [ ] `cmd/maintenance purge-audit` 接上**每週** cron；`AUDIT_RETENTION` fail-closed（未設即拒絕啟動）。承諾對象：資料保存政策「稽核 400 天」。
- [ ] `cmd/maintenance purge-feedback` 接上**每週** cron；`FEEDBACK_RETENTION` fail-closed（比照 `AUDIT_RETENTION`，見 §3）。承諾對象：`feedback_reports` 的自由文字——**使用者用自己的話描述他們卡在哪**，是三類裡最敏感的一種。**同批要驗 `GET /policy/data-retention` 真的把 feedback 列出來**：那個端點今天只列四個 analytics 事件，並逐字宣告「表裡沒有任何自由文字欄位」，那句話對 `analytics_events` 為真、對這個部署為假
- [ ] `cmd/maintenance purge-deleted-skills` 接上**每日** cron。`SKILL_DELETION_GRACE` 在 `.env.example` 刻意留空（fail-closed），**部署時必須設成 720h（30 天）**，否則刪除畫面上的「30 天寬限期後清除」不會執行
- [ ] `cmd/maintenance rotate-partitions` **接上每月 cron**（需要 `DATABASE_URL`）：一次執行同時處理 `trace_events` 與 `analytics_events`——建立**當月與其後兩個月**的分割，並丟棄超過保存期的月份。**`TRACE_RETENTION` 與 `ANALYTICS_RETENTION` 皆無預設**：trace 必填，未設時 trace 那一步失敗；analytics 是選擇性的，未設就略過、保留既有分割，設了卻無效時那一步失敗。**排程至少每月一次**：預建兩個月是給「連續漏跑一次」的餘裕，連漏兩次就會開始寫進 default，而 default 是分割丟棄永遠碰不到的地方
- [ ] `cmd/maintenance collect-objects` 接上**每日** cron（需要 `DATABASE_URL` 與 `OBJSTORE_*`）：刪掉已經沒有任何列宣稱持有的物件。沒有排程時不會壞任何東西，只會一直付無法觸及的物件儲存費用；告警 `OrphanObjectsNotCollected` 在最舊的待收物件超過兩天時響
- [ ] `cmd/maintenance check-sources` 接上**每日** cron（需要 `DATABASE_URL` 與對外網路）：重新檢查每個以網址匯入的 Skill 來源是否仍可取得、內容是否變了，畫面上的「來源已失效／已更新」標示只靠它。告警 `SourceChecksStale` 在最久沒檢查的來源超過兩天時響
- [ ] 驗**第一次執行時 default 分割的抽乾**：該 job 首次執行之前寫入的 trace 事件都在 `trace_events_default`，`CREATE TABLE ... PARTITION OF` 會因此被 Postgres 的 `23514` 拒絕。**錯誤訊息本身就是操作步驟**（detach／建月份／搬列／re-attach／重跑），程式刻意不自動抽乾——這是一次性動作，不是每月動作。**`analytics_events` 現在不需要抽乾但可能需要**：`ANALYTICS_RETENTION` 未設之前一列都不寫，所以 `analytics_events_default` 是空的；**若先設了它才接 cron**，事件就會落進 default 而重演同一件事——設定與接 cron 請同一次做完
- [ ] 驗一次**重跑**：同一個月再跑一次應該印出 `created=[] dropped=[]`（`slog` 的 `partitions rotated`）。job 是冪等的，cron 觸發兩次不是故障；哪天它不再是空的，就是有事發生了
- [ ] 物件存在性對帳器一小時一輪且**刻意沒有 `RunOnStart`** ⇒ **部署後第一小時是空窗**，知道就好
- [ ] 驗對帳器要兩輪才標記（`object_reconcile_sightings`），且無法連線的儲存產生**零次觀測**而不是一次假的
- [ ] **一個新端點要有一次真實閘道呼叫的紀錄。** 任何新增或改動模型呼叫路徑的端點，上線前要有一次對真實 LiteLLM 閘道的呼叫並把結果落檔（時間、端點、HTTP 狀態、實付金額、落點文件）。單元測試與整合測試打的是替身，不會發現閘道拒絕請求。

## 7. 上線後的第一次真實驗證

- [ ] 一個人走完 `02` §7 DoD 第一條的旅程（意圖搜尋 → 詳情 → Fork → 試跑 → 評估 → 打包下載），落檔
- [ ] 驗 `anthropics/skills` 那四筆**真的打不出包**（兩道鎖各驗一次：撤下 hold 之後 `redistribution` 仍應擋住）——**不得以政策文件代替實際試過**
- [ ] 驗至少一個 `documents` 類精選 Skill **可下載**（那四筆受限讓該類最好的樣本不可下載）

- [ ] **跑一次 `TestEndToEndRunCallsTheModelThroughItsOwnVirtualKey`，並把閘道回報的實際金額寫進這一格**。它是唯一一支走完整條路的測試——套件進物件儲存 → preflight → 派送 → sandboxd → 容器跑 Agent SDK → 每 Run 短效 Virtual Key 經閘道呼叫模型 → trace 回推 → artifact 收集 → 金鑰撤銷。**它不在 CI 也不排程**（排程要把閘道金鑰複製進 CI secret，撞鐵律 11），所以它的保證就是這一格。執行配方在 [automation.md](../development/automation.md)〈什麼時候要跑它〉的上一節，**不在此複述**。**這條線斷掉的樣子是「派送成功、Run 永遠不完成」**——`web` 與 `platform` 兩個 job 會全綠，所以沒有跑過就勾這一格，等於用一個看不見的紅燈換一個看得見的綠燈。

**安全面逐項驗一次（公開網址，未登入與受邀帳號各一）**：

- [ ] `POST /auth/dev/login` 不是 2xx（路由沒有掛載）；首頁與搜尋無結果頁**沒有**生成或互動創作入口
- [ ] 從別的網域對任一寫入端點發請求被拒（同源檢查），回應沒有 `Access-Control-Allow-Origin`
- [ ] `apps/llm` 與 `sandboxd` 從公網連不到；沙箱內連 §3 的 `P02_TARGETS` 全部失敗
- [ ] `apps/llm` 持有的是 Virtual Key：`LITELLM_API_KEY` 是由 master key 簽發、帶 `max_budget` 的 key，不是 master key 本身（§3）
- [ ] `TraceMaskingStopped` 由 Alertmanager 實際送達一次（§5）

## 8. 仍待定值或部署驗證的技術債

- [ ] **`DEPLOY-IAC-001`**：部署負責人依[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)建立 sandbox node IaC／cloud-init/render；pinned IP 未填時不得產生放行規則，並以 SEC-009 真機證據驗收。目標（`05` R-43）：Hetzner Cloud／Falkenstein、第一批 1 台 CPX31（4 vCPU／8 GB／160 GB NVMe）、每月預算上限 US$60。cloud-init 從此有目標。同批定案 `/etc/skillhub/node.json` 的五個必填欄位（`05` R-17c）：`node_id`、`role`（字面值 `sandbox-exec`）、`node_created_at`、`iac_commit`、**`build_phase`**——最後一欄是新的，cloud-init 在建置階段寫 `provision`、服役後由開機腳本改寫為 `serving`，用來取代閘門 A 探針目前那個 2 秒容差的啟發式（啟發式會在一台慢節點上誤判，而沒有人會知道）。做法在 repo，還沒有在真機上跑過——`tools/deploy/render.py sandbox`＋`infra/deploy/sandbox/`，步驟與准入順序在[沙箱節點 runbook](sandbox-node.md)；勾選仍要該節點上的 SEC-009 證據。
- [ ] **Suite 1 在該節點上跑過一次，結果存檔**。Suite 1 只要 Linux ＋ Docker ＋ runsc（[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)已推翻巢狀虛擬化的前提），在節點上跑一次是一天的事。**這一格擋的是「第一位外部使用者的第一個 Run」**——在它之前沒有跑過，等於第一個外部使用者在一台從來沒有被驗過的節點上跑他自己的程式碼，而那正是[Sandbox 隔離與執行安全](../adr/README.md#sandbox-隔離與執行安全)說「沒有答案等於否」時所指的那個預設。與閘門 A 節點准入探針同一次執行
- [ ] **`RUNTIME-PYTHON-001`**：負責人先定值 Python runtime 版本；部署負責人令 runtime image、文件與真實 gVisor 證據一致。不得把目前 image 的版本視為追認。版本是 3.13（[`05` R-44](../plans/05-pending-rulings.md)）。落地路徑已本機驗證（`node:22-trixie-slim` 讓 apt 原生 `python3` 就是 3.13.5，`constraints.txt` 的鎖版不變），**但未推上 main**：`infra/images/README.md`已把「換 base 發行版需要重跑 SEC-009」列為前提，而 SEC-009 需要的 gVisor 節點就是甲-5／R-43 還沒有的那台。這一格因此仍未勾，理由從「沒有值」變成「有值但沒有 gVisor 證據」。
- [ ] **`LLM-RES-001`（partial）**：既有 query 長度三層上限保留；部署負責人補 anonymous search 的分散式 rate limit／成本保護，並證明拒絕請求不會呼叫 embedding 或 match-reason LLM。

## 9. 上線當天

- [ ] §2 與 §3 全部成立（尤其 `SEC-009` 46 項全 pass、0 unknown）
- [ ] 邀請名單填入 `BETA_ALLOWLIST` 並重啟；**驗 `beta.roster` audit event 真的寫成了**（寫不成 ⇒ 誰都進不來）
- [ ] 未受邀者的路徑走一次：可搜尋、可看詳情、Fork／Run／下載回 403 並指向 `POST /feedback`
- [ ] 配額：`RUN_QUOTA=off` 時 preflight 不帶配額區塊、畫面上沒有任何剩餘次數。**有一天打開 `RUN_QUOTA` 時才改走**：剩餘次數看得到、用完會擋、重置時間顯示得出來
- [ ] 停派送開關走一次：`PUT /admin/dispatch/halt` → 建立 Run 回 503 → `DELETE` 解除 → 恢復（**解除不會自己發生**）
