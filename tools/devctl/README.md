# devctl

`devctl` is Skill Hub's cross-platform developer automation helper. It uses only
the Go standard library so the diagnostic tool does not need its own dependency
bootstrap.

修改本工具後，在 `tools/devctl` 執行 `go test -count=1 ./...`、`go vet ./...`、`golangci-lint run` 與 `golangci-lint fmt --diff`；CI 的工具模組使用相同的驗證入口。

From the repository root:

- `go -C tools/devctl run . doctor` checks required native tools without printing
  environment values.
- `go -C tools/devctl run . env-init` creates `.env` from `.env.example` and
  never overwrites an existing file.
- `go -C tools/devctl run . bootstrap` downloads Go, npm and uv dependencies.
- `go -C tools/devctl run . profile-check model` fails before model
  infrastructure starts when required variables are absent, without printing
  their values.
- `go -C tools/devctl run . gen` regenerates committed outputs under an
  advisory single-writer lock. It generates into same-filesystem scratch space
  and replaces a target only after the complete tree is ready.
- `go -C tools/devctl run . gen --check` compares temporary output with the
  committed tree and never modifies tracked files. It writes only transient
  files under the gitignored `.devctl/` directory. CI uses this exact path.
- `go -C tools/devctl run . test-report <dir> [go test args]` runs `go test` in
  a module and adds what the plain summary omits: how many tests skipped and
  the reason each one gave, grouped. It echoes output only for failures, and
  exits with go test's own code. Reporting only — the switch that turns a
  database skip into a failure is `SKILLHUB_REQUIRE_DB=1`, read by each
  affected `TestMain` and enforced across packages by `automation-check`
  (02:PORT-004).

Taskfile wraps the same commands for normal use. The direct Go form is the
fallback on a new machine where Task is not installed yet. Generator versions
come from `tools/toolchain.yaml`; do not create a parallel shell or CI
implementation.

`go -C tools/devctl run . loadtest -base http://127.0.0.1:8080` 對已經在跑的 API 做負載測試：預設 `-profile small`（約一分鐘），`-profile full` 是容量需求的負載模型（穩態與尖峰各 5 分鐘）；`-base` 可重複，把同一輪分到多份 API。每條路由的 p50／p95／p99、錯誤率、機器與日期寫進 `.devctl/loadtest.json`（`-out` 可改），p95 沒達標、5xx 或無回應達 0.5%、或回應被拒到量不出延遲時結束碼 1。session 走開發登入或 `-sessions-file`，不從命令列給；非 loopback 主機要用 `-allow-host` 點名。`-create-runs` 預設關閉，檔案裡每一筆都會開一個付費試跑。受測伺服器要調高 `RATE_LIMIT_PER_MINUTE`／`RATE_LIMIT_BURST`，因為匿名請求全部來自同一個位址。它不驅動創作串流，也量不到資料庫連線數與故障復原；本機或小資料量的結果不代表正式環境達標。

`go -C tools/devctl run . gateway-search-proof` 需要 Docker，不花錢：建置部署用的閘道與 PostgreSQL 映像，在獨立內部網路以本機替身證明平台核發的每一把金鑰都不能搜尋，結束時只清除自己建立的資源。

The SQL scope's sources and its committed output are listed once, in the
generation-ownership table in `docs/development/automation.md` ("生成來源與所有權").
A third copy of that table is a third thing to keep in step. Resolve conflicts in
the source, then regenerate—never merge generated Go by hand.

The OpenAPI scope is documented in `tools/codegen/README.md`. It runs the
digest-pinned TypeScript generator and the lockfile-built Python generator,
then replaces only each package's `src/generated` subtree.
