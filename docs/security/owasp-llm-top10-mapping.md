# OWASP Top 10 for LLM Applications（2025）對照表

這份是[威脅模型](threat-model-and-sandbox-baseline.md)的外部鏡子：威脅模型按資產與 STRIDE 列，這裡按 LLM 應用的失效類型列。允收準則在 [`02:SEC-013`](../plans/02-specifications-and-acceptance-criteria.md)。需要新決策的緩解記在 [`05`](../plans/05-pending-rulings.md)，不在這裡決定。

## 0. 這個系統的 LLM 面在哪裡

模型只從四個地方被叫（鐵律 8：全部經 LiteLLM 閘道）：

| 面 | 誰把什麼文字交給模型 | 模型的輸出去了哪裡 |
| --- | --- | --- |
| 索引增強（`/v1/enrich-skill`） | 匯入／GitHub 抓來的 `SKILL.md`（不受信任） | `search_documents`：白話摘要、任務例句、tags、向量——**決定搜尋排序與 Re-Use 三關卡會端出誰** |
| 搜尋說明（`/match-reasons`）、條件建議 | 目錄文件摘要（不受信任）＋使用者查詢 | 畫面上標記為 `model` 的一句話 |
| 評估 Judge（`/judge-run`） | Run 的輸出（不受信任、可能被 Skill 操縱） | `met`／建議；[評估判定與 Judge 信任邊界](../adr/README.md#評估判定與-judge-信任邊界) |
| 互動創作（`/v1/creation/step`） | 使用者對話、參考 Skill 內容、工具觀察（目錄搜尋結果、**同意後抓回的網頁**、試跑評估） | 草稿（經 Go 靜態驗證、人確認後才成版本）、工具意圖（**只由 Go 執行**） |

## 1. 逐項對照

| 項目 | 嚴重度 | 對應威脅 | 現有緩解 | 殘餘風險 |
| --- | --- | --- | --- | --- |
| LLM01 Prompt Injection | 高 | TM-SCN-02、TM-DAT-02、TM-TRC-02、TM-CRE-02 | 不受信任的文字經 `untrusted.py` 圍欄進提示（索引增強、評估、搜尋說明、條件建議、創作）；創作的工具只是意圖，由 Go 執行且逐項要人確認；Go 守門重放整份注入攻擊集，不得有任何一案留下能到人面前的東西 | 用自己的話轉述攻擊要求、不含字面標記的攻擊，只靠圍欄與人工確認擋 |
| LLM02 Sensitive Information Disclosure | 高 | TM-SEC-01、TM-TRC-02、TM-MDL-03 | 短效金鑰與遮罩；會話訊息與工具觀察寫入快照前過同一套遮罩；`model`／`prompt_version` 不進 Web；分析事件不存查詢字 | 查詢與創作內容會送到模型供應商，由 `GET /policy/data-retention` 說明 |
| LLM03 Supply Chain | 中 | TM-IMP-03、TM-IMP-04、TM-EXE-01 | 套件不可信、匯入不執行 Script；映像釘 digest；靜態掃描、授權溯源、lockfile；閘道的模型釘帶日期的 ID，換 ID 觸發重驗 | 供應商端的權重變動仍看不見 |
| LLM04 Data and Model Poisoning | 高 | TM-SCN-01、TM-SCN-02、TM-CRE-03 | 目錄只含人工策展的工作區；採用前顯示精選層級、掃描揭露與來源；放寬准入前必須重跑投毒量測 | 投毒量測的紅線未達，所以策展是唯一的結構性緩解 |
| LLM05 Improper Output Handling | 中 | TM-EXE-04、TM-IMP-02 | 模型輸出是 strict JSON schema；Web 不用 `dangerouslySetInnerHTML`；生成檔案經 `skillpkg.Validate` 才成版本（`TestCreationRefusesADraftThatEscapesItsPackage`） | 無 |
| LLM06 Excessive Agency | 中 | TM-EXE-03、TM-CTL-01 | 每個工具意圖都有一個等人確認的停點；採用只能選 Go 端出的 id；試跑在 gVisor、egress default-deny；預算與步數上限 | 無 |
| LLM07 System Prompt Leakage | 低 | — | 提示是公開的程式碼，不含金鑰與租戶資料；金鑰只在閘道與短效 Virtual Key | 無 |
| LLM08 Vector and Embedding Weaknesses | 中 | TM-DAT-01、TM-TRC-03 | 查詢帶 Workspace scope，公開查詢綁目錄工作區；換 embedding 模型就全量重建 | 見 LLM02 |
| LLM09 Misinformation | 中 | TM-SCN-01 | 模型文字一律標記來源；「靜態檢查不代表試跑成功」；生成品不進搜尋；參考的相容與工具標為宣告 | 無 |
| LLM10 Unbounded Consumption | 中 | TM-EXE-02、TM-MDL-02 | 每 Run 短效 Virtual Key 帶預算、流量與期限；會話預算、步數與工具次數上限；匿名搜尋與匯入有速率限制；閘道每日預算煞車 | 無 |

## 2. 維護

威脅模型 §3 的觸發條件同樣適用；另加兩條：OWASP 版本更新（目前 2025），或新的模型呼叫面上線時，逐項重看。
