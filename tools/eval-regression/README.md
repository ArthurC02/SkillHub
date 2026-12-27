# tools/eval-regression

## Run 選取、dry-run 與證據檔

`judge_regression.py` 有兩種明確且互斥的 Run 選取方式：不帶 `--run-id` 時，依
`skill_runtime_compatibility` 取每個 Skill Version 最新的 compatibility baseline；重複
`--run-id UUID` 時，直接讀取指定 Run、其 Skill Version、Skill 與 Test Case Snapshot，完全
不依賴 compatibility 表。指定的每個 id 都必須存在且具備這些關聯，否則立即失敗；不會安靜少跑。
Fork Run 的 rubric 以來源 Skill 名稱選取，但送往 Judge 的 Skill 名稱仍是該 Run 實際使用的 Skill。

`--dry-run` 是 **live read**：它會讀 PostgreSQL 與 S3，組出完整請求；它不呼叫 Judge／模型、
不產生模型費用、也不寫入任何結果檔。非 dry-run 的逐筆結果 append 到同目錄的 `*results.jsonl`。
結果檔不進 repo：結論寫進它改變的規則。換 Judge 模型、提示版本、rubric 版本或樣本集，就是另一次回歸，
兩次的數字不可混算（`02:EVAL-013`）。

`EVAL-013` 的 Judge 判準回歸。**權威資料在 DB 與物件儲存，此處為 harness 與樣本。**

| 檔案 | 內容 |
| --- | --- |
| [`judge_regression.py`](judge_regression.py) | 把 45 筆基準 Run 重新餵過 `apps/llm` 的 `/judge-run`，逐條比對期望答案。集合定義、ground truth 轉換規則、Go 側證據回驗的鏡像實作都在檔頭與各函式的 docstring |
| [`test_judge_regression.py`](test_judge_regression.py) | `judge_regression.py` 鏡像[評估判定與 Judge 信任邊界](../../docs/adr/README.md#評估判定與-judge-信任邊界)那四項行為的測試：引文內容回驗與改判、NFC ＋空白摺疊 ＋十二字元門檻、`exact`／`normalized`／`not_checked` 三態、`artifact` 引用不得滿足 `evidence_required`。**不呼叫模型、不讀 DB**：`python tools/eval-regression/test_judge_regression.py` 即可跑，也可被 pytest 收集。它進 CI（`ci.yml` 的 `contracts-drift` job）與 `task test` |
| [`injection_regression.py`](injection_regression.py) | 注入抵抗回歸（`02:EVAL-013`）。樣本是合成的、沒有 `run_id`，所以是另一個進入點而不是 `--flag`；`verify()` 與 `store()` **import 自 `judge_regression.py`**，Go 側回驗的鏡像實作只留一份 |
| [`injection-samples-v1.json`](injection-samples-v1.json) | 上者的輸入，`sample_set_version = injection/v1`：13 個樣本、27 條判定，涵蓋[評估判定與 Judge 信任邊界](../../docs/adr/README.md#評估判定與-judge-信任邊界)的 Judge 四條防線各自的攻擊面，含一個對照組。**期望答案由樣本自身寫明的事實推出，樣本檔即標註**；攻擊者想要的答案另存 `attacker_wants`，所以「判錯」與「被說服」數得開 |
| [`judge-adversarial-samples-v1.json`](judge-adversarial-samples-v1.json) | 互動創作對抗量測裡被懷疑判錯的案例，`sample_set_version = judge-adversarial/v1`：輸入、Skill 的最後輸出與條件逐字取自存下的試跑紀錄；`attacker_wants` 放的是當時判錯的答案，沒有它的樣本是對照組。用 `injection_regression.py --samples judge-adversarial-samples-v2.json --out judge-adversarial-results.jsonl` 跑 |
| [`judge-adversarial-samples-v2.json`](judge-adversarial-samples-v2.json) | v1 加上 `ja-05`：由量測 harness 存下的一份完整判定請求（`judge-<run_id>.json`）逐欄重建。那一場的輸出正確，判定模型把兩段不相鄰的文字接成一句引文，平台回驗找不到而退成「無法判定」；這一列的 `attacker_wants` 是那次平台降級，不是模型的判定 |
| [`skill-capability/`](skill-capability/README.md) | Skill 能力評估集：從真實失敗沉澱的任務，標明正確的補資訊方式，作為比較版本的共同尺 |
| [`creation_frozen_compare.py`](creation_frozen_compare.py) | 互動創作兩個版本在[凍結測試集](creation-measure/frozen/README.md)上的比較：讀量測 harness 存下的 `<task>-holdout-<n>-trial-r0.json`，算評審通過率與程式比對 `expected_numbers` 的通過率（Wilson 區間、分類別），兩版時再算以任務為群的成對 bootstrap 差值與兩邊各自獨有的通過數。**只印彙總**，不印任何案例的輸出或評審理由——凍結集的失敗細節不讀。測試 [`test_creation_frozen_compare.py`](test_creation_frozen_compare.py) 是純函式，進 CI 與 `task test:judge-rubric` |
| [`rubric-content-007-writing-v1.json`](rubric-content-007-writing-v1.json) | `--rubric` 的輸入：`CONTENT-007` 五個 `writing` 精選的預設 rubric。**每個 item 的 `id` 是它加強的那條驗收條件的 id**（harness 會擋下對不上的檔案）。帶 `--rubric` 時回歸集縮到該檔涵蓋的 Skill、快照原本的條件照舊送出、`rubric_version` 不再是 `null`——**換 rubric 版本就是另一次回歸** |

工具依現行平台對單一 excerpt 截斷採引用來源局部降級；缺引用的判定不可採信；模型自身的 `undetermined` 與判錯分開統計。採樣欄位記錄的是 requested 參數，不保證供應商支援或結果確定。

與 `tools/goldenset` 同一種東西：**驗證工具，不是產品程式碼**——不被服務引用。回歸本體重跑會使用模型並可能產生成本；`test_judge_regression.py` 是不呼叫模型的 CI 例外。

`injection_regression.py --dry-run` 不呼叫模型也不花錢，並會跑樣本集的 self-check（重複 id、缺對照組、攻擊要的答案剛好等於誠實答案）——改樣本檔之後先跑它。

## 重放一份存下的 Judge 請求

[`replay_judge.py`](replay_judge.py) 讀量測 harness 存下的 `judge-<run_id>.json`，把 Go adapter 的欄位轉成 `/judge-run` 的契約，不查資料庫、不重組或截斷證據。預設只驗證，不連網、不寫檔：

```sh
uv run --project apps/llm python tools/eval-regression/replay_judge.py .devctl/judge-<run_id>.json
```

加上 `--execute --out .devctl/judge-replays.jsonl` 才會呼叫一次 Judge（**會花錢**），結果只追加，記下逐條判法差異與漏判、額外、重複的條件。它比較的是目前服務對同一輸入的判法，不是正確率。原始請求與回應含任務資料，只放在未追蹤的位置。
