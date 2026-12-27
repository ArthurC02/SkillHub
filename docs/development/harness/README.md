# Agent Harness：建置與改動的可重跑步驟

**現行規則不在這裡**，這份只說「建或改 harness 時怎麼做、怎麼驗」。harness 是讓 coding agent 在這個 repo 裡「該讀的會讀到、不該做的做不了、做完的能證明」的那一層；這個 repo 同時有多個 coding agent 在同一棵工作樹上作業，Claude 專屬的層只是提早發現，真正的保證在 `automation-check`、測試與 CI。

兩條判準貫穿全部：知識放哪一層，問「**換一個 repo 還成立嗎**」；任何一條規則落地，問「**旁邊那台機器在哪**」。

## 來源

| 要找什麼 | 去哪裡 |
| --- | --- |
| 放置規則、模型四級、deny 清單、送達與契約 | [`automation.md`〈Harness〉](../automation.md)、〈共享工作樹與 SubAgent〉 |
| 分層與派工、brief 與單一 Writer 的完成判準 | [開發者指示](../agent-instructions.md) |
| 入口與分區表 | 根 [`AGENTS.md`](../../../AGENTS.md)〈分區指標與攔阻〉；分區卡如 [`apps/web/AGENTS.md`](../../../apps/web/AGENTS.md) |
| 守它的機器 | [`tools/devctl/harness.go`](../../../tools/devctl/harness.go)、[`repo_skills_test.go`](../../../apps/platform/internal/shared/skillpkg/repo_skills_test.go) |
| Claude 層 | [`.claude/agents/`](../../../.claude/agents/)、[`.claude/skills/`](../../../.claude/skills/)、[`.claude/rules/`](../../../.claude/rules/)、[`.claude/workflows/`](../../../.claude/workflows/)、[`.claude/settings.json`](../../../.claude/settings.json) |

數字（大小上限、版本、模型名）一律以來源為準：根 `AGENTS.md` 的上限讀 `harness.go` 的 `agentsDocMaxBytes`；工具載入限制見 [`automation.md`〈Harness〉](../automation.md)。

## 邊界

- `.claude/agents/` 與 `.claude/skills/` 是可攜角色與技能的唯一來源；`.agents/`、`.codex/` 是 `task agents:sync` 產生的忽略快取，**不手改、不提交**。單一 Writer 先同步，再派工。
- `skillhub-verify` 唯讀，對各工具一體適用；驗證 harness 時用它或唯讀檢查，不另開寫入者。
- 看到不是自己留下的未提交 delta：保留並回報，不還原。

## 步驟

### 一、量測送達

目標是知道哪些機制**真的**把文字送到 agent 面前，而不是文件說會。

1. 列出每個 coding agent 啟動時保證載入的鏈，量位元組，查證載入方向與大小限制。
2. 對每個候選機制（目錄層 `AGENTS.md`、按路徑觸發的 rules、`skills:` 預載）建一個帶唯一標記的探測檔，派子代理去讀會命中它的檔案，看標記有沒有出現在回報裡；Claude 另可用 `InstructionsLoaded` hook 寫 log（`file_path`、`load_reason`）。探測用完移除。
3. 派工介面沒有 `cwd` 參數、工具又不保證按檔案自動載入時，brief 必須列出 root → 目標父目錄的明確讀取路徑。

產出：「機制 → 誰吃得到 → 條件」表，每列有探測記錄。

### 二、量測攔阻

1. 每條 deny 先寫下「該擋什麼、不該擋什麼」。
2. 在乾淨工作樹上用會被擋的指令撞（能 `--dry-run` 就用），再用**結構相同但合法**的指令做對照；過度攔阻與漏攔一樣是 bug。
3. 派子代理撞同一條，確認子代理也被擋。
4. 注意工具陷阱：deny 比對命令字串，`git -C <路徑> stash` 不含 `git stash`；路徑型規則只認 `Edit(...)`、`Read(...)`。

產出：每條 deny 附「撞過：擋／對照：過／子代理：擋」。

### 三、分層

對每條想放進 harness 的知識依序問：

1. **換一個 repo 還成立嗎？** 成立 → 技能；不成立 → 往下。
2. **是判準還是入口？** 判準 → `docs/`；入口 → 該目錄 `AGENTS.md`（分區卡）加一條 rule 指過去。
3. **已經在別處了嗎？** 在根 `AGENTS.md` 就引用，不複述。
4. **有時效嗎？** 有就指向裁定表，不抄日期。
5. **是角色專屬嗎？** 只有「風險等級」是；「哪個目錄」不是，不為它新增角色。

產出：每條知識一個家，只有一個。

### 四、建置

順序：分區卡 → rules → 技能 → 角色 → deny（後者引用前者，反過來蓋會把分區卡的內容寫進角色檔）。

- **分區卡**（`<dir>/AGENTS.md` 加一行 `@AGENTS.md` 的 `CLAUDE.md`）：「要做的事 → 先讀哪段 → 沒讀會被哪個閘門擋」，加「哪些檔不屬於單一寫入者」。只放指標，不抄數字。
- **rules**（`.claude/rules/<area>.md`）：`paths:` 加三到十行，只說先讀哪份。
- **技能**（`.claude/skills/<name>/SKILL.md`）：`name`／`description` 合 Agent Skills 規格；不引用本地文件。
- **角色**（`.claude/agents/<role>.md`）：欄位與下限以〈Harness〉與 `harness` 檢查為準；正文只有先讀什麼、路徑範圍由簡報給、禁令一行引用、「簡報與程式碼衝突時以程式碼為準」。
- **deny**（`.claude/settings.json`）：只放第二步撞過的。

### 五、放機器

每條規則落地時同批放它的機器：

1. 在 `automation-check` 名冊加 checker（`<name>Problems(root) []string`），名冊測試加名字，壞樹種子測試加一個會讓它出聲的違規；理由寫在 commit message，操作邊界同步到 `automation.md`。
2. 真樹跑一次確認綠；**種一個違規確認紅**；撤除暫時違規後，確認測試前的修改完整保留。這是證明守衛會咬人，綠燈本身不算。
3. 產品本身有相關驗證器就拿來驗 harness（本 repo 的 `skillpkg.Validate`）。
4. 判斷「通過」要看到成功那一行、skipped 數與 exit code，見 `false-green` 技能。

### 六、審視

改完以獨立檢閱重問：下一階段的工作蓋得到嗎（缺口加一張卡，不借便宜加角色）；有沒有東西抄了兩份；harness 自己有機器守嗎；每條 deny 都撞過嗎、漏了哪些同義指令（`commit -a`、`restore`、`checkout .`）；有時效的規則有沒有被寫死。一次改完，不留「之後再說」。

### 七、縮寫入口

根 `AGENTS.md` 只讓 agent 讀完建立心智模型：量位元組與最長行，施工經過由 git 保存，入口只留現行模型與路由，大小遵守機器上限。

## 檢核表

**新增一個區域**（不新增角色）
- [ ] `<dir>/AGENTS.md` 指標表加 `<dir>/CLAUDE.md` 一行 `@AGENTS.md`
- [ ] `.claude/rules/<area>.md` 的 `paths:` 指向它
- [ ] 根 `AGENTS.md`〈分區指標與攔阻〉加一列
- [ ] 派子代理讀該目錄一個檔，看 log 有 `path_glob_match`

**新增一條 deny**
- [ ] 寫下該擋／不該擋；乾淨樹撞：擋；對照組：過；子代理撞：擋
- [ ] 記進 `automation.md`〈Harness〉的清單

**新增一條檢查**
- [ ] checker、名冊、名冊測試、壞樹種子
- [ ] 真樹綠、種違規紅；撤除暫時違規後，測試前的修改完整保留

**新增一個技能**
- [ ] 通過「換一個 repo 還成立嗎」，`name`／`description` 合規格
- [ ] 不引用專案文件、ADR 編號或需求 ID（`harness` 檢查會驗）

**新增一個 workflow**（`.claude/workflows/<name>.js`）
- [ ] 這個程序的形狀會重複；只跑一次的事直接派子代理
- [ ] `export const meta = { name, description, phases }` 是第一個敘述，`name` 等於檔名
- [ ] 每個 `agent(` 同一行有 `model:` 與 `effort:`，不用旗艦級或 inherit
- [ ] 寫入型的最後一步是 repo 的閘門，回報引成功那一行；純量測型的最後一步是反駁或找漏讀

**改根 `AGENTS.md`**
- [ ] 沒有新增日期或刪除線；砍掉的每個事實在別處有家
- [ ] `automation-check` 的必要字串仍在，大小在上限內
