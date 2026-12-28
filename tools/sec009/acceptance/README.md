# SEC-009 驗收證據

[Sandbox 隔離與執行安全](../../../docs/adr/README.md#sandbox-隔離與執行安全) §5 指定的證據落點。每次執行一個 `YYYY-MM-DD-<node-id>/` 子目錄，內含 45 列（**現為 46 列**，見 [Sandbox 隔離與執行安全](../../../docs/adr/README.md#sandbox-隔離與執行安全) §2 的 2026-08-26 補記）判定表、`versions.txt` 與各測項輸出。保存期 ≥ 1 年。

目前沒有任何節點的驗收證據。

## 判定的規矩，一句話

**46 項全數 `pass`、0 項 `unknown` 才放行**，任一項 `fail` 或 `unknown` → `SelfHostedProvider` 不得開放外部使用者提交 Skill 執行。部分通過**不得**以「其餘項目風險低」為由放行，這一條沒有例外流程（見 [Sandbox 隔離與執行安全](../../../docs/adr/README.md#sandbox-隔離與執行安全) §3）。

所以子目錄裡的判定欄寫的是「本次是否產生了機器可查的證據」，**不是 pass／fail**——一份把「有證據」寫成「通過」的表，正是那條規矩存在的理由。

## 誰在什麼時候跑

見 [Sandbox 隔離與執行安全](../../../docs/adr/README.md#sandbox-隔離與執行安全) §4。摘要：Suite 2 在每台節點入池前由部署批負責人跑；Suite 1（T4 除外）由 CI 在每次 `apps/sandbox/**`／`infra/images/**` 變更時跑；首次全套由部署批負責人執行、**產品負責人見證並簽署**——那個簽名就是「可以開放外部使用者」。
