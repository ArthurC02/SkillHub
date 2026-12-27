# 待辦與移交：目前還缺什麼、誰在等誰

## 這份文件是什麼

**活文件**，與 [01 目標與計畫](01-goals-and-plan.md)／[02 規格與允收準則](02-specifications-and-acceptance-criteria.md)／[03 工作項目](03-work-items.md) 並列，是「**目前還缺什麼、誰在等誰**」的**唯一入口**。開工前先看這份。

與其他文件的分工：`03` 記工作項本身與勾選狀態，**本文件記擋住工作項的東西**——環境上結構性做不到的、等人拍板才動得了的，以及沒有任何工作項承接的。它專收「**已定值但沒有強制**」與「**已量到但沒查根因**」那一類洞，因為那正是逐項對帳最容易漏掉的一種。

里程碑目錄（`mvp/mX/`）記的是**某一時點的帳**，完結後不回溯修正；**本文件隨時更新**。

維護方式：

- **一項解除就把那一列刪掉**，並把解除的理由與證據寫進 commit message。歷史在 git，不留在本文件裡——**本文件只回答「現在還缺什麼」**。
- 解除時若留下了新的缺口，那個缺口**另立新列**，不寫成舊列的續段。
- 新殘項直接加列，同時更新該類的計數與 `<!-- open: … -->`。
- 里程碑交替時把新里程碑的殘項**併進本文件**，不另開一份——兩份清單一定會漂移。
- 逐項證據留在各里程碑的對帳文件（`mvp/mX/*-work-items-audit.md`），本文件只做入口與現況。

## 殘項清單（三類）

分類原則：**甲**只能在真實部署環境驗收，本機結構性做不到；**乙**缺的是一個決策不是一段程式，寫程式之前得先有人拍板；**丙**是實作或資料工作，不是等人拍板的東西。

**這三個數字有一台機器在對帳**（`devctl automation-check` 的 `backlog-tally`）。每一格末尾的 `<!-- open: … -->` 是該類宣稱還開著的列，機器比對三件事：**數字等於清單長度**、**清單上的每一列都真的存在**、**沒有一列被列為未結卻在自己的狀態欄寫著已結案**。它**故意不檢查**一個沒在清單上的列是不是真的結了——那需要逐列的狀態欄，而本文件的解除規則是刪列，所以「不在檔案裡」就是結案的形式。

這是全 repo 唯一的殘項總數來源；[`01` §10](01-goals-and-plan.md) 與 `AGENTS.md` 都只指過來、不複製數字。

| 類 | 未結案 | 內容 |
| --- | --- | --- |
| 甲 | **5** | 部署期驗收：沙箱逃逸與資源測項、生產出口強制層、映像掃描門檻的節點查證、節點 IaC 與上線最低配。**全部在等同一件事——一台真實的 Linux 節點**，不因程式面收斂而放寬一分 <!-- open: 1,2,3,4,5 --> |
| 乙 | **2** | 歷史 ID 保留：乙-28、乙-30 已裁定，待落地，依 `03` 追蹤 <!-- open: 28,30 --> |
| 丙 | **14** | 實作與資料工作：回報與分析事件的關聯決策、demo 的能力服務執行期、互動創作後續驗收、搜尋 F1 的生產重跑、Credit 金流、上游映像漏洞、llm 基底映像等上游發佈的漏洞、曝光審核的範圍邊界、判定的一致性，以及四個契約或需求宣告了而程式沒有產生的值 <!-- open: 78, 113, 166, 175, 180, 185, 236, 237, 238, 239, 240, 242, 243, 244 --> |

## 甲、部署期驗收

**⚠️ 一個共同前提**：gVisor 的 `systrap` 平台**不需巢狀虛擬化**（只有 `--platform=kvm` 才需要），因此多數測項在一般 Linux runner 即可跑。此點須由第一台節點實測確認。

| # | 需求 | 還缺什麼 | 等誰 |
| --- | --- | --- | --- |
| 甲-1 | **`SEC-009`** | 46 項覆蓋基線、10 個測項，判準是**全數 pass 且 0 unknown**，證據存 [`mvp/m4/sec-009-acceptance/`](mvp/m4/sec-009-acceptance/)。T1（逃逸嘗試）、T2（syscall fuzz）、T5（網路外洩）已寫成可重跑的腳本並在巢狀開發機上跑過；T3 的三項行為測試（記憶體、pids、開檔上限）隨 CI 的 gVisor leg 在真 `runsc` 上通過；T8 的映像半（I-01～I-06）有機器可查的證據。**剩 25 項沒有證據，而它們的受測物就是那台機器**：T6、T7、T9、T8 的節點半，以及 N-01～N-08 的生產強制層——渲出的 ruleset 沒有任何東西執行 `nft -f`，探針的每一次讀數到今天為止都來自 fake 或 dev Docker。**「實作了」與「在受測物上跑過」不是同一件事**，兩者對這 25 項的判定同樣是沒有證據。<br>**巢狀環境的讀數不能當驗收**：Windows → WSL2 VM → privileged 容器，核心不是生產那個，目的地是假的，`pinned_ip` 是實驗室自己填的。<br>**T4 缺的不是 Linux 是模型憑證**（判準是與 runc 基準逐筆一致，指派給 CI ＋人工確認）。<br>**每一個測項都要有會讓它變紅的輸入，否則它量的是零**（負對照不存在時，一個從沒執行過的測試會給出 exit 0；只跑正向時，「被 DROP」與「連接埠關著」對 `nc -z` 是同一件事）。 | Linux 節點 |
| 甲-2 | **`SBX-010`** | 甲-1 的工作項側。現有的真實容器驗證（非 root、唯讀 rootfs、無主機掛載、pids／記憶體／暫存／開檔上限、逾時強停、清理冪等）**不等於**逃逸測試通過——多的是 T3，不是 T1 的 CVE PoC，也不是任何要節點的測項 | 同甲-1 |
| 甲-3 | **`SBX-005`／`SBX-007` 的生產網路面** | 出口強制層已渲染：`tools/egress/render.py` 從 `infra/egress/allowlist.yaml` 一次渲出 nftables ruleset、DNS 設定與 sandboxd 讀的准入清單，`Config.accept()` 比對 **host＋port**（不比對 purpose——purpose 是呼叫端自選的字串，比對它等於「自稱 `model_gateway` 就能連到任何主機」）。**規則順序在這裡是安全屬性不是排版**：東西向、節點 loopback、metadata 三段 drop 必須排在允許清單的 accept 之前，accept 必須排在 RFC1918 drop 之前。P-02 常駐探針與 N-06 的目的地記錄（conntrack 事件 ＋ journal 上傳 ＋ 90 天保存）都已落地。<br>**仍缺**：①**節點上實際套用** ruleset；②**每 Run netns 與東西向阻擋**——`dockerdrv` 的 `HostConfig` 至今不指定 namespace，`skillhub_egress` 上的沙箱可互相連通，那是**不需逃逸**的跨 Run 橫向路徑；③模型閘道移到沙箱面專屬節點；④`pinned_ip` 填實際位址（今天全是 `unset`，渲出零條放行，那是 fail-closed 的正確狀態）；⑤在真實節點上看到一個 Run 的三份記錄在控制平面對得起來。<br>**⚠️ 節點准入必須檢查 `br_netfilter`**：東西向阻擋與 `--icc=false` 都依賴它，而它在部分雲端映像上預設不載——兩個手段會一起、安靜地失效。CI 上第一次跑就紅在這一條，抓到一個沙箱連到了同一台節點上的另一個沙箱 | 生產網路。決策已定（nftables default-deny ＋固定 DNS，不部署代理），剩下的是實作 |
| 甲-4 | **`SBX-002` 的節點查證** | 門檻已定值（可修的 Critical／High 阻擋且無豁免路徑、不可修者具名豁免、複審日 ＝ 首次豁免＋90 天；掃描有效期 30 天、到期前 7 天告警），發佈流水線把 SBOM 與掃描結果以 attestation 掛在 digest 上，每週重掃已發佈的 digest，每日檢查到期並開 issue。節點准入探針 [`tools/sec009/t8-node-probe.py`](../../tools/sec009/t8-node-probe.py) 已寫，`unknown` 視同 fail。<br>**仍缺**：在真實節點上跑一次（它在開發機上的判定是誠實的紅——基線檔 `unset` 沒有東西可比對、這台機器混排工作負載、dockerd 沒有註冊 runsc），以及驗證 issue 通知真的送到負責人；掃描到期的 digest 目前只開 issue，沒有程式擋下新 Run 引用它，節點拉 Runtime 映像時也不驗證 attestation，只靠 digest 釘選 | 部署批的閘門 A 探針 |
| 甲-5 | **沙箱節點的 IaC 與上線最低配（`DEPLOY-IAC-001`）** | 目標已定值（[`05` R-43](05-pending-rulings.md)）：Hetzner Cloud／Falkenstein、第一批 1 台 CPX31、每月預算上限 US$60。**不選低延遲區域的理由**：Run 是非同步佇列任務，端對端時間由模型呼叫主導、不由節點的地理位置主導。cloud-init 的輸入契約定案（[`05` R-17c](05-pending-rulings.md)）：`/etc/skillhub/node.json` 五欄，`build_phase` 取代閘門 A 探針原本那個 2 秒容差的啟發式。<br>三種角色的 IaC 都已進 repo——控制平面（TLS、備份與還原演練、監控與告警路由、秘密權限檢查）、模型閘道、沙箱節點（baseline 版本的 `runsc`、`icc: false`、`br_netfilter`、從允許清單渲染 nftables、`sandboxd` 以非 root 服役後才把 `node.json` 改成 `serving`），步驟在[三份 runbook](../runbooks/README.md)，CI 驗 cloud-init schema、systemd unit、compose 與 shellcheck。已在一個模擬 Ubuntu 的容器裡從 user-data 跑到服役。<br>**仍缺**：**一台真機**。容器不是真機，而本列要到真機上的 SEC-009 證據才結。**交付定義多一列**（[`05` R-6](05-pending-rulings.md)）：Suite 1 必須在該節點上跑過一次並存檔，在它之前不得有第一位外部使用者的 Run。<br>**也缺**：節點 7 天滾動重建與事件觸發重建（基準版本變更、逃逸疑慮）沒有排程或自動化，節點探針只判定節點年齡（7 天警告、14 天建議 drain），換版與重建目前靠人。 | 部署負責人 |

## 乙、待負責人決策（**寫程式之前先要有人拍板**）

| # | 要決定什麼 | 現況與已查到的事實 | 不決定會擋住什麼 |
| --- | --- | --- | --- |
| 乙-28 | **策展範例 Dataset 的交付**（[`05` R-26](05-pending-rulings.md)） | 已裁定沿 Fork 血緣判定、不可散布資料不複製；仍待依此落地，避免使用者選擇後只得到誤導性的排除結果 | `02:PACK-001`、`03` |
| 乙-30 | **白話摘要與任務範例句的交付**（[`05` R-28](05-pending-rulings.md)） | 已裁定交付形狀；待依此落地，不是待人重新簽核 | `05` R-28、`03` |

## 丙、實作與資料工作

| # | 缺口 | 現況與解除條件 | 落點 |
| --- | --- | --- | --- |
| 丙-78 | **`feedback_reports` 的 `session_id` 關聯** | 這是產品／分析邊界決策；尚未裁定是否在回報上保存 session 關聯，裁定後才可實作 | [產品分析與稽核邊界](../adr/README.md#產品分析與稽核邊界)、`03` BETA-004 |
| 丙-113 | **demo 的四項能力住在一個沒有人為那台機器規劃過的執行期** | `apps/llm` 擁有 `/embed`、`/judge-run`、`/enrich-skill`、`/match-reasons`——**跨語言意圖搜尋、評估判定、匯入增強、推薦理由**四樣，平台一律經它、沒有繞過去直連閘道的路。它是 Python ＋ uv ＋ FastAPI。<br>三個機制都沒有涵蓋它：啟動器不起 `apps/llm`；能力表檢查的是變數有沒有被設、不是那個位址答不答得出來；離線打包沒有 Python 那一半。問卷已補上 Q6（Python／uv 能不能跑、能不能建虛擬環境），Q5 也回填了負責人答覆 [`05` R-23](05-pending-rulings.md) 時的實測。<br>**剩**：坐在那台機器前的人回答 Q6。**如果答案是不能**，退路已經寫好：播放真實錄下的 Run，或以本機 Driver 現跑策展素材 | `apps/llm/`、`tools/cleanmode/`、[m6/environment-probe.md](mvp/m6/environment-probe.md) |
| 丙-166 | **互動創作的完整驗收待收齊** | LangGraph、會話與 Worker、三個入口與精確保存都已接線；**規劃完成不等於功能完成**。依 `02:GEN-007`～`012` 與 `03` §19.1 逐項收齊證據才可結案。免費證據與真實模型量測的缺口見[開發手冊](../development/interactive-creation.md)；**曝光入口預設關閉**（`01` §10.2） | [互動創作](../adr/README.md#互動創作)、`03` §19.1 |
| 丙-175 | **生成的 Skill 還不會補上 Context，也還沒有可信的尺** | 條件把「不反問」當正確答案的固定考題第一版停用；任務達成改依 `02:EVAL-014`：評審先過人工校準，再用能力評估集逐題配對比較。<br>**已知的失誤型**（開發集與人工標註，見[報告](mvp/m5/creation-measure/report.md) §31）：缺規則或計算基準時 Skill 自行假設而不補 Context；不合理的輸入被拿去算；有上限的文字守不住上限。<br>量測工具已備（`03` EVAL-018）：模擬使用者、不載入 Skill 的對照、程式先判字數／句數／工具呼叫。評估批次也能只讀開發題的失敗找改進、再只用留下的題目重跑新版本（`03` EVAL-021），還沒在真模型上跑過一輪。<br>**剩**：評審校準、能力評估集第一版、用工具實際跑模擬使用者的多輪量測與不載入 Skill 的對照、執行端提問工具隨預設映像上線、執行時的搜尋、創作端的知識缺口檢查、依評估集定模型等級、監控。 | `03` §19.2 |
| 丙-180 | **搜尋 F1 的生產目錄還沒重跑** | 目標是 F1 ≥ 95%。F1 的定義已寫死在量測腳本（k ＝ 正解數；舊的 F1@1 對兩份正解的題上限 0.67，永遠到不了 0.95）。增強提示 v7（例句分布與 tags 格式）把公開搜尋從 0.927 提到 **0.955**，創作搜尋改跑公開規則後同樣到 **0.955**，干擾拒答全程 12／12。入庫順序已裁定（[`05` R-52](05-pending-rulings.md)）：資安確認 → 抽 metadata → 入庫，做法是**沒有 metadata 的文件不進公開目錄**（版本仍建立、擁有者仍看得到，每小時 backfill 補進）。<br>**剩**：**生產目錄的 45 份仍是舊提示**。要由負責人在部署環境執行重做（`REINDEX_REENRICH`），約 45 份、US$2。本機 dev 資料庫 schema 落後，代理沒有對它跑。<br>golden 剩下的 miss 是近義對的第二名，天花板在標註與查詢改寫 | `enrich.py` v7、`cmd/reindex`、[`05` R-52](05-pending-rulings.md) |
| 丙-185 | **Credit 的金流還開著：唯一入帳入口是 operator 授予** | 帳本、路由、五種付費呼叫的成本事件、畫面、每日與事件驅動的統計都已落地；試跑依 [`05` R-74](05-pending-rulings.md) 開始扣點（開始前以閘道上界檢查、清理時扣實付），搜尋不扣。開始前門檻、會話終結摘要、負債下限都已在真模型上驗過：餘額不足以覆蓋下一步預留額時，**在呼叫模型之前停下**，餘額不動。授予與扣點在自己的交易裡查帳號狀態，不向連線池要第二條連線（淨測試模式只有一條）。<br>面額、加成、保守門檻與滾動窗維持現值（[`05` R-75](05-pending-rulings.md)）；清除帳號時 Credit 紀錄全部保留、永不過期（[`05` R-76](05-pending-rulings.md)）。<br>**剩的就是金流**：MVP 期間沒有真正的付費儲值機制，使用者沒有自行充值的路徑 | [Credit 計量與扣款](../adr/README.md#credit-計量與扣款)、`02` §4.11、`03` §21 |
| 丙-236 | **四顆上游映像都有可修的 High，而四顆都已經是最新的 tag** | 物件儲存三項、模型閘道一項、監控六項、資料庫二十五項（全是映像內某個 Go 二進位的 stdlib）。**四顆的 pin 都已經是該 tag 的最新 digest，今天沒有可以升的目標**，修法只有等上游重建。這些只在每週排程那一跑變紅，不擋任何人的 PR。<br>**這一列存在的意義是讓那個週紅有一個可以對照的清單**，不是拿來調鬆閘門：每次週紅時比對，只有出現**新的**項目才需要動作；清單上的項目全部消失時刪掉這一列。閘道的開發頻道 tag 會修掉其中一項，**不採用** | `infra/compose/docker-compose.yml`、`.github/workflows/image-scan.yml` |
| 丙-237 | **曝光審核的兩個已知範圍邊界** | 發佈、取得、Bundle 與 Plugin 匯出、曝光審核都已落地（`03` PACK-014～018、DISC-013）。曝光中的判定在每一次公開讀取的同一個查詢裡核對版本與搜尋文字摘要，新 Release、未發佈的新上傳、重新增強、撤銷或治理變化都在下一次讀取時退出搜尋；公開搜尋對所有曝光中的發佈物只批次讀一次治理事實。<br>**刻意留下的兩件**：①Bundle 不是搜尋單位，永遠不曝光，只有公開位址；②Worker 裡互動創作的參考搜尋仍只看平台目錄，不含曝光中的發佈物（API 行程的公開搜尋已含）——審核看的是搜尋文字，創作參考放進提示的卻是 `SKILL.md` 本文，審核涵蓋本文之前收進來就是 `SEC-013` 的投毒通道 | `publishing/exposure.go`、`discovery/exposure.go`、`worker/worker.go` 的 creationSearch |
| 丙-238 | **判定模型對同一類情形判法不一致，也判反過** | 條件寫「當 X 時…」而試跑沒出現 X：有時給「無法判定」，有時照樣給過。依合理預設算對的輸出被判不過（「自行假設」），改稿後整排「無法計算」的輸出反而全過。樣本裡一天工時 31 小時沒被指出；有一次少判一條條件。這些都讓 `met` 偏高或偏低，而且方向不固定（[報告](mvp/m5/creation-measure/report.md) §18.4）。<br>**把存下的輸出拿去重判，誤判重放不出來**：整排「無法計算」的那一場連續 6 次都被正確判不過；「當背景資訊不足時」連續 6 次判過，但理由站得住。明文規定這兩種情形的判定提示分數完全相同，沒有採用（[報告](mvp/m5/creation-measure/report.md) §19.4、[`judge-adversarial-samples-v1.json`](../../tools/eval-regression/judge-adversarial-samples-v1.json)）。<br>**剩**：量測 harness 已存下每一次判定的完整請求，引文把不相鄰的兩段接成一句已由判定提示修掉（[報告](mvp/m5/creation-measure/report.md) §20.3）；上面那幾種不一致還沒在存下的請求上重放出來，下次量測遇到時用該場的 `judge-<run_id>.json` 重建成樣本。判定陪審團（營運後台「平台設定」的開關，三個獨立判定逐條多數決，[評估判定與 Judge](../adr/README.md#評估判定與-judge-信任邊界)）已量過、維持關閉：判錯樣本集 6 個樣本 13 條條件，三個同模型成員各跑 5 次，每條條件 15 次判法完全一致，唯一判錯的「當背景資訊不足時」（`ja-02` c2）三個成員每次都判過，多數決與單一 Judge 都是 60/65；三個成員合計 $0.36，單一 Judge 約 $0.12（[`judge-adversarial-results.jsonl`](../../tools/eval-regression/judge-adversarial-results.jsonl)）。剩下的是模型層級的系統性判法，要壓低得換掉其中一個成員的模型或改判定提示，換了再量 | `evaluate.py` 的判定提示與結果校驗、`creation_measure_batch_test.go` |

| 丙-239 | **判定的引文結果少一種：`not_found` 永遠指派不到** | 契約把 `EvidenceRef.match` 寫死四個值，並明文「`not_checked` 與 `not_found` 不是同一個主張，不得折成一個值」——前者是平台沒看，後者是平台搜過而到處都沒有（`public.yaml:12663-12698`）。Go 的產生點只有 `MatchNotChecked`（`judging/judge.go:439`、`:470` 與 `checks/deterministic.go:226`）；引文找不到時走 `judge.go:443` 的 `unsettledCitation`，只回一句失敗說明、該引文不成為證據，所以 `verdict.MatchNotFound` 指派不到。契約另一句也說 `not_found`「不會成為證據」，兩句合起來，這個值可能本來就到不了線上。<br>**剩**：裁定補產生點（搜過而沒找到的引文帶 `not_found` 落地）或把它移出契約 enum（wire 變更），再據以改程式或契約 | `02:EVAL-013`、`public.yaml:12663-12698`、[評估判定與 Judge](../adr/README.md#評估判定與-judge-信任邊界) |
| 丙-240 | **發佈拒絕理由 `file_removed_by_packager` 在發佈這一側沒有產生者** | 契約的發佈拒絕 enum 列了它（`public.yaml:13422`），同值的行為實作卻在另一個 Context：`skill/delivery/packaging.go:998` 的 `BlockedFileRemoved`（有測試守著）。`skill/publishing` 沒有 import `skill/delivery`，而 `publicationAvailability`（`publishing/service.go:514-539`）能取得的只有 bundle 可用性、下架狀態與 `ReadSkill`／`ReadVersion` 的結果，**結構上得不到「`SKILL.md` 指向的檔案被打包器拿掉」這個事實**，因此 `publishing.RefusedFileRemoved` 無從產生。<br>**剩**：裁定補跨 Context 協作（要在已審查的 Registry 立 dependency policy，並在同一個 commit 改 depguard）或把這個值移出發佈側的契約 enum。兩者都是架構或契約決定，不是清理 | `02:PACK-004`（相關 `PACK-001`）、`public.yaml:13422`、[發佈、發佈者與組合散布](../adr/README.md#發佈發佈者與組合散布) |
| 丙-242 | **營運者授予的 Credit 分錄沒有 referent，而資料表與前端都以為有** | 資料表的 CHECK 允許 `skill_version` 與 `operator_grant` 兩種 `ref_type`（`0060_credit_ledger.sql:46`），`credit` 也為它們備了常數；但授予路徑 `apiserver/credit_wiring.go:70-78` 組 `GrantInput` 時沒有 `RefType` 可填，所以營運者授予寫入的 `ref_type` 永遠是 NULL。另一端，三個前端測試的 fixture（`credit-grant-response:43`、`credit-ledger-readiness:57`、`admin-session-recovery:53`）寫 `ref_type: "operator_grant"`，**斷言一個後端從不回傳的值**；畫面本身只是原樣顯示，沒有永遠進不去的分支。<br>**剩**：裁定補接線（讓授予帶上 referent，稽核血緣完整）或確認它本來就沒有 referent、把 fixture 改成 null 並收緊 CHECK。`OPS-003` 明訂授予分錄不帶理由文字（理由另存），那是「不帶理由」而非「不帶血緣」，兩者不同，別據此預先選邊 | `02:CRED-001`、`02:OPS-003`、`0060_credit_ledger.sql:46`、[Credit 計量與扣款](../adr/README.md#credit-計量與扣款) |
| 丙-243 | **授權偵測不強制 `LICENSE.repo` 與 provenance 成對** | 打包器搬運 repo 根授權時要成對寫出 `LICENSE.repo` 與 `LICENSE.repo.provenance.json`（後者記 `carried_from`、`repo_url`、`commit`、`skill_path`），且兩者都要逐位元組保留。但 Go 的授權偵測（`shared/skillpkg/skillpkg.go:546`）只 `fs.Stat` `LICENSE.repo` 就把它當 repo-file 來源的授權採信，**不檢查 provenance 是否同在**；一個缺 provenance 的套件照樣被信任，等於攜帶授權卻沒有歸屬軌跡。Go 這一側從不寫出這兩個檔（唯一的寫出者是內容匯入工具），打包只做泛用的逐位元組複製。<br>**剩**：在授權偵測這個信任邊界補成對檢查（有 `LICENSE.repo` 就要求 provenance 同在，否則不採信或標記），`CarriedProvenanceFile`（`skillpkg.go:413`）即為該檢查的 referent | `02:SKILL-004`、`02:PACK-001`、[打包、授權溯源與散布](../adr/README.md#打包授權溯源與散布) |
| 丙-244 | **llm 的基底映像有一則可修的 High，而修法要等上游發佈 tag** | Python CVE-2026-119170。修法是把 `infra/images/llm/Dockerfile` 兩行 `FROM`（build 與 runtime）換成 `python:3.14.11-slim-bookworm` 的 digest，**但那個 tag 還不存在**，今天沒有可以升的目標。<br>**這一列與丙-236 的差別是它會擋 PR**：llm 掛在 deployed 層（`tools/ci/scan-images.sh:76`），deployed 只要有可修 High 就 FAIL，不分 push、PR 或排程（同檔 `:46`）；丙-236 那四顆是 upstream 層，只有排程與手動觸發把 `FAIL_ON_UPSTREAM` 設成 `1` 才擋（`image-scan.yml:53`）。所以任何碰到該 workflow 路徑的推送或 PR 都會因 llm 紅——看到 Image Scan 紅而**只有 llm 這一則**時，就是這一列。<br>**解除不需要人盯**：Dependabot 的 docker 生態已經在看 `/infra/images/llm`，tag 一出現它就會開升級 PR；換完兩行 `FROM` 後刪掉這一列。出現**新的**項目才需要動作 | `infra/images/llm/Dockerfile`、`tools/ci/scan-images.sh`、`.github/workflows/image-scan.yml` |

## 移交下一階段（MVP 之後）

只列**已經可以看見的接點**，不代為開工。

| # | 接點 | 內容 |
| --- | --- | --- |
| N-1 | **外部使用者會產生第一批「不是團隊寫的」內容與行為資料** | 分析事件、使用者回饋、外部使用者上傳的 Dataset 與建立的 Skill 版本。三者的保存與刪除語意已定（資料保存政策與 `*_RETENTION`），而**帳號刪除的去識別化保留**是第一次會被實際行使的承諾 |
| N-2 | **可散布性會第一次遇到「不是策展的 Skill」** | `unknown` 預設拒絕；使用者自帶內容為 `self_supplied`。operator 可透過治理端點依具名證據改變可散布判定；仍需釐清使用者上傳他人內容及日後發佈的產品路徑 | `02:SEC-011`、治理端點 |
| N-3 | **MVP 之後的範圍以使用者回報的需求訊號為輸入** | `01` §7.3 明列不含公開 Beta、Marketplace、付費；Local Runner 與遠端 MCP 已移出首發並依需求訊號啟動。回報種類 `need_signal`（`BETA-005`）就是那個訊號的管道 |
| N-4 | **漏斗第七段（首次使用後再回來）在短觀察窗內量不到** | 已裁定它**不列入判準但列入報告**，結論只能當下界讀。要量真正的留存需要一次 30 天以上的觀察窗 |
| N-5 | **`CONTENT-011` 的增強重跑** | 要把被拒收依賴造成的能力缺口寫進「限制」欄，對象三筆已具名。它屬內容批不屬打包批 |
| N-6 | **Platform 的 DDD 邊界治理** | 邊界收斂與拓撲遷移已完成並全面落地：stable Boundary ID、depguard、query ownership、raw-SQL tripwire 與產品價值流路徑均已收斂；`allow:`／`read_allow:` 均為空，裸 SQL 只剩九個具名技術豁免（**是存量不是擴充點**），`shared/skillpkg` 是唯一 Shared Kernel。現行規則以 [Platform Bounded Context 與 Context Map](../adr/README.md#platform-bounded-context-與-context-map) 與 [Query 與寫入所有權](../adr/README.md#query-與寫入所有權) 為準 |
| N-7 | **技術債修復後仍待決策／部署的五項** | `DEPLOY-IAC-001`、`RUNTIME-PYTHON-001`、`LLM-EVAL-007`、`LLM-RES-001`（partial）、`SUPPLY-RUNTIME-LOCK-001`。部署項由部署負責人依 [M4 release checklist §2.8](mvp/m4/release-checklist.md) 執行並留下 IaC／image／負載或 clean-build 證據；`LLM-EVAL-007` 由負責人決定 Judge／Suggest 用量與成本的唯一事實來源，再以契約測試證明。**不得把原始盤點裡已修的項目重新列為 active** |
| N-8 | **試跑只用一個模型，Skill 在其他模型上表現如何沒有證據** | 撰寫指南建議用打算使用的每一個模型（Haiku、Sonnet、Opus 等級）各試一次。現在試跑模型是部署層的單一設定，每次試跑扣使用者 Credit；矩陣會把成本乘上模型數。**前提：試跑模型先進 Admin 工作台成為可設定的平台設定，再設計矩陣**（選哪些模型、誰付費、結果怎麼並列）；在那之前不新增契約與資料表欄位 |
| N-9 | **試跑證據彙總（取代評分與排行榜）** | 評分與排行榜永久不做，替代品是跨工作區的彙總（「在 12 個工作區的 37 次試跑中，28 次符合各自的驗收條件」）。**資料模型已定**：opt-in 掛在**工作區**不掛在使用者（Skill 與 Run 都是工作區範圍，掛在使用者會讓「哪些 Run 算數」在多工作區時無法回答），欄位 `opted_in_at`；撤回**即時且只往前**——彙總一律從目前 opt-in 的工作區即時計算，不保存個別工作區的身分、`k ≥ 5` 保證每格至少五個來源，沒有可被抹除的個別痕跡，也就不需要一張記錄「誰貢獻過哪一格」的表。預設關閉，未 opt-in 的工作區在畫面上是「尚未定值」不是空白。入場條件見[設計系統、信任訊號與畫面用語](../adr/README.md#設計系統信任訊號與畫面用語) |
