import type { TraceAdvanced, TraceSummary } from "../../features/runs/trace.service";
import type {
  AccountLookup,
  CostStatisticsWindow,
  CreditLedger,
  DispatchStatus,
  ProviderMaintenance,
  ExposureCase,
  ExposureQueueEntry,
  ExposureRelease,
  OperatorAuditEvent,
  FindingStatus,
  PlatformAgent,
  MCPTool,
  PlatformSettings,
  RunSettings,
  PlatformAgentFinding,
  PlatformAgentFindingEvent,
  PlatformAgentProposal,
  PlatformAgentProposalDetail,
  PlatformAgentRun,
  PlatformAgentStep,
  Rosters,
  SkillGovernance,
  CreditTrend,
  DailyAmount,
  FunnelTrend,
  JourneyTrend,
  Trend,
} from "../../features/admin/admin.service";
import type {
  Me,
  PublicSearchResponse,
  SearchMatchReasons,
  PublicSearchResult,
  SkillDetail,
  SkillFiles,
  SkillVersions,
} from "../../core/api/types";
import type {
  BundleVersion,
  OwnerPublicationSummary,
  Publication,
  Publisher,
  PublicPublication,
} from "../../features/publishing/publishing.service";
import type { ActivityPage } from "../../features/activity/activity.service";
import type { CheckKinds, Grader } from "../../features/evaluation/evaluation.service";
import type { SkillImportLimits } from "../../features/creation/import.service";
import type {
  BatchComparison,
  BatchReport,
  EvaluationBatch,
} from "../../features/lab/batches/batches.model";

export const SKILL = "11111111-1111-1111-1111-111111111111";
export const SKILL_B = "aaaaaaaa-2222-2222-2222-222222222222";
export const SKILL_C = "bbbbbbbb-3333-3333-3333-333333333333";
export const VERSION = "22222222-2222-2222-2222-222222222222";
export const TEST_CASE = "33333333-3333-3333-3333-333333333333";
export const RUN = "9b1d4f2e-77c3-4a2b-8f10-3c9e5a6b7d20";
export const OTHER_RUN = "5c2e8a10-4b6d-4c31-9f77-2ab3d4e5f608";
export const ARTIFACT = "44444444-4444-4444-4444-444444444444";
export const PUBLISHER = "acme-tools";
export const PUBLICATION = "pdf-summariser";
export const BATCH = "55555555-5555-4555-8555-555555555555";
export const OTHER_BATCH = "66666666-6666-4666-8666-666666666666";

export const ME: Me = {
  user_id: "e1111111-1111-4111-8111-111111111111",
  email: "tester@example.com",
  display_name: "tester",
  workspace_id: "e2222222-2222-4222-8222-222222222222",
  operator: false,
  invited: true,
  deletion_requested_at: "2026-08-17T00:00:00Z",
  purge_after: "2026-09-16T00:00:00Z",
  deletion_scope:
    "帳號、小工具、版本、試跑紀錄、Trace、評估與打包下載會刪除；刪除動作本身的稽核紀錄會保留。",
};

export const CATEGORIES = {
  documents: {
    value: "documents",
    label: "文件",
    note: "由策展判定，不是模型猜的。",
  },
  writing: { value: "writing", label: "寫作", note: "由策展判定，不是模型猜的。" },
  data: { value: "data", label: "資料", note: "由策展判定，不是模型猜的。" },
  unassigned: {
    value: "unassigned",
    label: "尚未定值",
    note: "平台還沒有給這個小工具類別；這不是「不屬於任何類別」。",
  },
} satisfies Record<string, PublicSearchResult["category"]>;

export const HIT_FACETS = {
  tier: { value: "indexed", label: "已收錄", note: "收錄不等於精選。" },
  category: CATEGORIES.documents,
  risk: {
    scan_status: "scanned",
    level: "disclosed",
    warnings: 1,
    disclosures: [
      {
        code: "script-file",
        label: "含可執行 Script 檔案",
        note: "平台不曾執行它們——這是靜態掃描的結果,不是行為分析。",
      },
    ],
    note: "以上為靜態掃描結果。",
  },
  dependencies: ["pypdf"],
  compatibility: {
    spec_validation: { value: "passed", label: "通過", note: "" },
    capability: { value: "unverified", label: "未驗證", note: "" },
    runtime: { value: "unverified", label: "未驗證", note: "" },
    note: "尚未試跑。",
  },
  verified_at: "2026-08-01T10:00:00Z",
} satisfies Pick<
  PublicSearchResult,
  "tier" | "category" | "risk" | "dependencies" | "compatibility" | "verified_at"
>;

export const CATALOG = {
  results: [
    {
      ...HIT_FACETS,
      skill_id: SKILL,
      name: "PDF Summariser",
      summary: "把 PDF 整理成摘要",
      summary_source: "model",
      tier: { value: "curated", label: "精選", note: "已完成人工檢視，不代表安全保證。" },
      category: CATEGORIES.documents,
      rank: null,
      rank_note:
        "這是目錄本身,不是某一句話的搜尋結果,所以沒有相似度可以顯示;排序是精選在前、其餘依版本建立時間由新到舊。",
    },
    {
      ...HIT_FACETS,
      skill_id: SKILL_B,
      name: "Doc Splitter",
      summary: "切分文件",
      summary_source: "package",
      category: CATEGORIES.writing,
      rank: null,
      rank_note:
        "這是目錄本身,不是某一句話的搜尋結果,所以沒有相似度可以顯示;排序是精選在前、其餘依版本建立時間由新到舊。",
    },
    {
      ...HIT_FACETS,
      skill_id: SKILL_C,
      name: "CSV Cleaner",
      summary: "清理 CSV 欄位",
      summary_source: "package",
      category: CATEGORIES.data,
      rank: null,
      rank_note:
        "這是目錄本身,不是某一句話的搜尋結果,所以沒有相似度可以顯示;排序是精選在前、其餘依版本建立時間由新到舊。",
    },
  ],
  limit: 100,
  total: 3,
  truncated: false,
};

export const SEARCH = {
  query: "pdf 摘要",
  results: [
    {
      ...HIT_FACETS,
      skill_id: SKILL,
      name: "PDF Summariser",
      summary: "把 PDF 整理成摘要",
      summary_source: "model",
      rank: 0.82,
      match_reason: "查詢與文件共同出現：pdf、摘要",
      match_reason_source: "template",
    },
    {
      ...HIT_FACETS,
      skill_id: SKILL_B,
      name: "Doc Splitter",
      summary: "切分文件",
      summary_source: "package",
      category: CATEGORIES.writing,
      rank: null,
      rank_note: "尚未建立語意索引，未評分。",
      match_reason: "查詢與文件共同出現：pdf",
      match_reason_source: "template",
    },
  ],
  degraded: true,
  degraded_reason: "embedding unavailable; lexical search only",
  partial_index: true,
  limit: 20,
  truncated: false,
  total: 2,
  no_results: false,
  filtered_out: false,
  reason_query: "pdf 摘要",
} satisfies PublicSearchResponse;

export const SEARCH_REASONS = {
  reasons: [{ skill_id: SKILL, reason: "這個小工具直接處理 PDF 並輸出摘要。", fits: true }],
} satisfies SearchMatchReasons;

export function skillDetail(id: string, name: string): SkillDetail {
  return {
    skill_id: id,
    name,
    summary: "把 PDF 整理成摘要",
    scope: "catalog",
    tier: { value: "indexed", label: "已收錄", note: "收錄不等於精選。" },
    category: CATEGORIES.documents,
    enrichment: {
      status: "enriched",
      summary: "讀 PDF，輸出重點摘要。",
      task_examples: ["把季報整理成三段摘要。"],
      tags: { inputs: ["pdf"], outputs: ["markdown"], tools: [], dependencies: ["pypdf"] },
      model: "gpt-5-mini",
      prompt_version: "enrich-2026-08",
      note: "本區塊由模型產生。",
    },
    limitations: [
      { text: "不處理掃描件的手寫字。", source: "model" },
      { text: "套件內含可執行 Script。", source: "scan" },
    ],
    allowed_tools: ["Bash"],
    source: {
      type: "git",
      url: "https://github.com/example/pdf",
      source_version: "abc123",
      fetched_at: "2026-08-01T10:00:00Z",
      last_checked_at: "2026-08-15T10:00:00Z",
      content_hash: "sha256:beef",
      trust: { value: "traceable", label: "來源可追溯", note: "已保存來源紀錄。" },
    },
    license: {
      expression: "MIT",
      source: "repo-license-file",
      source_note: "來自 repo 根目錄的 LICENSE。",
      status: { value: "declared", label: "License 已宣告", note: "尚未經人工核對。" },
    },
    redistribution: { value: "allowed", label: "可再散布", note: "MIT，可再散布。" },
    derivation: { is_fork: false, label: "來源關係", note: "不是複製品。" },
    version: {
      version_id: VERSION,
      version_number: 2,
      content_hash: "sha256:aa",
      created_at: "2026-08-01T00:00:00Z",
    },
    risk: {
      scan_status: "scanned",
      counts: { errors: 0, warnings: 1, infos: 321 },
      highlights: [
        {
          severity: "warning",
          code: "embedded-script",
          path: "SKILL.md",
          message: "SKILL.md 內含可執行程式碼區塊。",
        },
      ],
      info_counts: { "external-url": 320, "large-file": 1 },
      disclosures: [
        {
          code: "embedded-script",
          label: "SKILL.md 內含可執行程式碼",
          note: "程式碼寫在 SKILL.md 裡面,不是獨立檔案,所以看檔案清單看不出來。",
        },
      ],
      note: "以上為靜態掃描結果。",
    },
    compatibility: {
      spec_validation: { value: "passed", label: "通過", note: "" },
      capability: { value: "activated", label: "已啟用", note: "" },
      runtime: {
        value: "transpiled",
        label: "腳本未執行,由模型轉譯",
        note: "套件宣告的 Runtime 這個映像沒有,而觀察到的結果來自模型重寫程式碼、不是執行它。",
      },
      runtime_image: "ghcr.io/skillhub/runtime:2026.08-3",
      measured_at: "2026-08-10T00:00:00Z",
      note: "以上為單次沙箱實測。",
    },
  };
}

export const FILES = {
  skill_id: SKILL,
  version_id: VERSION,
  version_number: 2,
  skill_md: "---\nname: pdf\n---\n\n用法說明。",
  skill_md_truncated: true,
  tree: [
    { path: "SKILL.md", size: 42, is_script: false },
    { path: "scripts/run.py", size: 17, is_script: true },
  ],
  embedded_script_note: "SKILL.md 內含可執行程式碼。",
  note: "tree 為套件內檔案清單與大小。",
} satisfies SkillFiles;

export const TARGETS = {
  targets: [
    {
      id: "standard",
      kind: "standard_package",
      version: "1.0.0",
      display_name: "標準 Agent 小工具套件",
      support_status: "unverified",
      verification_steps: [
        "解壓縮套件。SKILL.md 必須位於壓縮檔的根層。（原文：Unzip the package. SKILL.md must be at the root of the archive.）",
      ],
      notes: [
        "任何符合規格的 Agent 都可以試，Skill Hub 沒有在你的 Agent 上試過。（原文：Any spec-compliant agent may try it; Skill Hub has not tried it on yours.）",
      ],
      env_vars: [],
    },
    {
      id: "claude-agent-sdk",
      kind: "profile",
      version: "1.0.0",
      display_name: "Claude Agent SDK",
      install_location: ".claude/skills/<name>/ (working directory)",
      support_status: "verified",
      verification_prompt: "List the skills you can use.",
      verification_steps: [
        "把 cwd 設成放著 .claude/skills/ 的那個目錄。（原文：Set cwd to the directory holding .claude/skills/.）",
      ],
      notes: [],
      env_vars: [
        {
          name: "ANTHROPIC_API_KEY",
          required: true,
          description:
            "SDK 從你自己的環境讀取這個金鑰。（原文：The SDK reads the key from your own environment.）",
          example: "<your own key>",
        },
      ],
    },
  ],
};

export const PREVIEW = {
  target: "standard",
  allowed: true,
  validation: {
    blocked: false,
    errors: [],
    warnings: [
      { code: "frontmatter.long_description", message: "description is long", path: "SKILL.md" },
    ],
    infos: [{ code: "external-url", message: "SKILL.md 內有外部網址", details: ["example.com"] }],
  },
  dependencies: ["requirements.txt: package declares external dependencies", "pypdf"],
  included_test_cases: [{ test_case_id: TEST_CASE, name: "去重複列", slug: "dedupe" }],
  excluded_test_cases: [
    { test_case_id: "tc-2", name: "我上傳的資料", reason: "user-uploaded dataset" },
  ],
  excluded_files: [
    {
      path: "node_modules/",
      reason: "excluded_dir",
      label: "依目錄規則排除",
      note: "打包器不收 node_modules/，安裝端自己重新取得依賴。",
    },
  ],
  retention_days: 30,
};

export const ARTIFACT_ROW = {
  artifact_id: ARTIFACT,
  skill_id: SKILL,
  skill_version_id: VERSION,
  target: "standard",
  file_name: "pdf-summariser-v2.zip",
  size_bytes: 4096,
  content_hash: "sha256:bbbb",
  manifest_hash: "sha256:cccc",
  status: "available",
  servable: true,
  serve_state: { value: "available", label: "可下載", note: "" },
  version_number: 2,
  latest_version_number: 2,
  version_state: { value: "current", label: "v2（最新）", note: "" },
  expires_at: "2099-01-01T00:00:00Z",
  created_at: "2026-08-17T00:00:00Z",
  download_count: 1,
  includes_test_cases: false,
  packager_version: "1.0.0",
};

export const DOWNLOADS = {
  downloads: [
    ARTIFACT_ROW,
    {
      ...ARTIFACT_ROW,
      artifact_id: "expired-1",
      servable: false,
      serve_state: {
        value: "expired",
        label: "已過期,不再提供下載",
        note: "檔案已刪除,這筆紀錄保留。同一版本隨時可以再打包一次。",
      },
      expires_at: "2026-01-01T00:00:00Z",
    },
  ],
};

export const RUNS = {
  runs: [
    {
      run_id: RUN,
      status: "succeeded",
      skill_id: SKILL,
      skill_name: "PDF Summariser",
      skill_version_id: VERSION,
      test_case_id: TEST_CASE,
      provider: "self-hosted",
      cleanup_status: {
        value: "failed",
        label: "清理失敗",
        note: "沙箱沒有被成功拆除,平台會重試。這不代表這次試跑失敗。",
      },
      evaluation: {
        value: "met",
        label: "符合",
        note: "依這次試跑當時的驗收條件判定為符合。",
      },
      created_at: "2026-08-17T00:00:00Z",
      finished_at: "2026-08-17T00:04:00Z",
    },
    {
      run_id: OTHER_RUN,
      status: "failed",
      skill_id: SKILL,
      skill_name: "PDF Summariser",
      skill_version_id: VERSION,
      test_case_id: TEST_CASE,
      provider: "self-hosted",
      status_reason: "沙箱在第 3 步逾時。",
      cleanup_status: {
        value: "cleaned",
        label: "已清理",
        note: "沙箱已拆除。",
      },
      evaluation: {
        value: "not_met",
        label: "不符合",
        note: "依這次試跑當時的驗收條件判定為不符合。",
      },
      created_at: "2026-08-16T00:00:00Z",
      finished_at: "2026-08-16T00:02:00Z",
    },
  ],
};

export const ACTIVITY = {
  complete: true,
  sources: ["run", "evaluation", "creation", "packaging", "publishing"],
  items: [
    {
      kind: "run",
      source_id: OTHER_RUN,
      summary: "PDF Summariser 的試跑",
      classification: "needs_attention",
      status: { value: "not_met", label: "未符合驗收標準", note: "依驗收條件判定。" },
      activity_at: "2026-09-30T08:00:00Z",
      context: {
        skill_id: SKILL,
        skill_name: "PDF Summariser",
        skill_version_id: VERSION,
        test_case_id: TEST_CASE,
      },
      continuation: { kind: "run", run_id: OTHER_RUN },
    },
    {
      kind: "packaging_artifact",
      source_id: ARTIFACT,
      summary: "pdf-summariser.zip",
      classification: "recent",
      status: { value: "available", label: "套件可下載", note: "" },
      activity_at: "2026-09-29T08:00:00Z",
      context: { skill_version_id: VERSION, artifact_name: "pdf-summariser.zip" },
      continuation: { kind: "packaging_artifact", artifact_id: ARTIFACT },
    },
    {
      kind: "skill_publication",
      source_id: "55555555-5555-4555-8555-555555555555",
      summary: `${PUBLISHER}/${PUBLICATION}`,
      classification: "recent",
      status: { value: "published", label: "已發佈", note: "" },
      activity_at: "2026-09-28T08:00:00Z",
      context: {
        skill_id: SKILL,
        skill_version_id: VERSION,
        publisher: PUBLISHER,
        publication_name: PUBLICATION,
      },
      continuation: {
        kind: "skill_publication",
        publisher: PUBLISHER,
        publication_name: PUBLICATION,
      },
    },
  ],
} satisfies ActivityPage;

export const RUN_ARTIFACTS = {
  truncated: false,
  artifacts: [
    {
      artifact_id: "aaaa1111-2222-3333-4444-555566667777",
      file_name: "summary.md",
      content_type: "text/markdown",
      size_bytes: 2048,
      content_hash: "sha256:dddd",
      created_at: "2026-08-17T00:03:00Z",
      purged: false,
    },
  ],
};

export const TEST_CASE_DRAFT = {
  test_case_id: TEST_CASE,
  skill_id: SKILL,
  name: "去重複列",
  user_prompt: "把重複的列刪掉，保留第一次出現的那一列。",
  acceptance_criteria: [
    { id: "c1", text: "輸出的列數少於輸入", source: "user", confirmed_at: "2026-08-17T01:00:00Z" },
    { id: "c2", text: "沒有刪掉原始欄位", source: "suggested", confirmed_at: null },
  ],
  rubric: {
    version: "content-007/writing/v1",
    items: [{ id: "c1", text: "引出顯示列數變少的那一句。", weight: 2, evidence_required: true }],
  },
  simulated_user_facts: ["重複的判斷只看第一欄的訂單編號"],
  created_at: "2026-08-17T00:00:00Z",
  updated_at: "2026-08-17T01:00:00Z",
};

export const PREFLIGHT = {
  summary_hash: "hash-one",
  estimated_cost: {
    low_credits: 13,
    typical_credits: 78,
    high_credits: 390,
    basis: "估計值，非報價。",
  },
  quota: {
    remaining_today: 3,
    remaining_window: 21,
    window_resets_at: "2026-09-01T00:00:00Z",
    limits: { daily: 5, window: 30, window_days: 30, concurrent: 2 },
  },
  notes: ["以上任何一項變更都會產生新的摘要，必須重新確認。"],
  summary: {
    skill_version_id: VERSION,
    skill_content_hash: "sha256:abc",
    test_case_id: TEST_CASE,
    datasets: [
      {
        dataset_id: "d0000000-0000-4000-8000-000000000000",
        file_name: "rows.csv",
        content_type: "text/csv",
        size_bytes: 1024,
        content_hash: "h0",
      },
    ],
    dataset_total_bytes: 1024,
    scripts: { status: "present", findings: ["scripts/run.py"] },
    tools: ["sandbox filesystem (/work, /out)"],
    mcp_servers: [],
    network: { mode: "default_deny", allow: [] },
    injected_secrets: ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN"],
    provider: { name: "self-hosted", isolation_strength: "strong", rootless: true },
    resource_limits: {
      vcpu: 2,
      memory_bytes: 4 * 1024 ** 3,
      disk_bytes: 4 * 1024 ** 3,
      max_pids: 256,
      max_open_files: 1024,
      wall_clock_soft_seconds: 600,
      wall_clock_hard_seconds: 900,
      artifact_total_bytes: 100 << 20,
      artifact_file_bytes: 25 << 20,
      token_budget: { max_input_tokens: 300000, max_output_tokens: 60000 },
    },
  },
};

export const IMPORT_LIMITS = {
  allowed_hosts: ["github.com"],
  max_zip_bytes: 10485760,
  max_unpacked_bytes: 104857600,
  max_files: 100,
  max_file_bytes: 1048576,
  max_path_depth: 8,
  max_skills_per_import: 20,
  note: "",
} satisfies SkillImportLimits;

export const LIMITS = {
  max_file_bytes: 25 << 20,
  max_test_case_bytes: 100 << 20,
  max_files_per_test_case: 20,
  max_test_cases_per_skill: 50,
  retention_days: 90,
  allowed_kinds: [
    "文字檔（.txt .md .csv .tsv .json .jsonl .xml .yaml .yml）",
    "文件（.pdf .docx .xlsx .pptx）",
  ],
  note: "檔案類型看內容判斷，不看副檔名；上傳的檔案只有這個測試題的試跑讀得到，到保存期限或你刪除時就會刪掉。",
};

export const RETENTION_POLICY = {
  collecting: true,
  retention_days: 180,
  kept: [
    { class: "dataset", retention_days: 90 },
    { class: "run_output", retention_days: 91 },
    { class: "download_package", retention_days: 30 },
    { class: "trace", retention_days: 92 },
    { class: "audit_event", retention_days: null },
  ],
  feedback: {
    what: "由已登入的參與者在 POST /feedback 送出的回報（BETA-003/004/005）",
    collected: ["kind", "message", "page_path", "run_id", "build_id", "workspace_id", "user_id"],
    free_text:
      "message 是參與者自己寫的自由文字，最多 2000 字，不遮罩、不摘要、不截斷。page_path（最多 512 字元，只收路由、不收查詢字串）與 build_id（最多 64 字元）由網頁自動帶上，但伺服器只檢查格式與長度，所以同樣可能存下任意文字，帳號刪除後也一樣保留",
    page_path: "他當時所在的路由，從不是完整網址：查詢字串可能帶個資，這個管道不收",
    run_id: "他當時看的試跑紀錄（若有），而且只在確認是他自己的試跑紀錄之後",
    on_account_deletion:
      "去識別而不是刪除：workspace_id 與 user_id 設為 NULL，文字保留（產品分析範圍複審建立在人們說了什麼之上，帳號刪除不能悄悄撤回已被計入的回報）",
    retention_days: 90,
  },
  events: [
    {
      name: "search_performed",
      when: "a search is submitted",
      attributes: ["query_length", "query_language", "result_count"],
      not_recorded: "not one word of the query itself",
    },
    {
      name: "session_started",
      when: "a visit begins",
      attributes: ["session_id", "occurred_at"],
      not_recorded: "session_id is not the login session token",
    },
  ],
  note: "there is no free-text column anywhere in the table",
};

export const TRACE_GENERAL = {
  run_id: RUN,
  status: "failed",
  status_reason: "the provider could not carry the attempt",
  complete: false,
  skills: [{ name: "pdf-summarise", decision: "activated", reason: "prompt 提到 PDF" }],
  skills_total: 1,
  resources_read: 1,
  tool_calls: {
    total: 2,
    succeeded: 1,
    failed: 1,
    total_duration_ms: 3532,
    slowest_duration_ms: 3412,
    slowest_tool: "bash",
  },
  errors: [{ category: "provision", code: "provider_error", message: "no slot" }],
  errors_total: 1,
  summary_truncated: false,
  final_output: "Removed 17 duplicate rows.",
  usage: { model: "gpt-5-mini", input_tokens: 27042, output_tokens: 1180, cost_credits: null },
  steps: [
    { status: "queued", reason: "已收到這次試跑的請求" },
    { status: "failed", reason: "the provider could not carry the attempt" },
  ],
} satisfies TraceSummary;

export const TRACE_ADVANCED = {
  run_id: RUN,
  complete: false,
  next_after: 1,
  has_more: false,
  streams: [
    {
      attempt: 1,
      emitted_by: "sandbox",
      received: 2,
      highest_seq: 3,
      missing_count: 1,
      missing_seq: [2],
      late_events: 1,
    },
  ],
  events: [
    {
      event_id: "0f0a1e6c-1c9a-4f8e-9a2b-1d5a2c7b3e01",
      attempt: 1,
      seq: 1,
      occurred_at: "2026-08-16T09:12:04.002Z",
      emitted_by: "sandbox",
      type: "script_log",
      status: "error",
      late: true,
      masked_fields: ["/message"],
      payload: { stream: "stderr", message: "boom", truncated: false },
    },
  ],
} satisfies TraceAdvanced;

export const EVALUATION = {
  evaluation_id: "eval-2",
  run_id: RUN,
  status: "completed",
  overall: "not_met",
  summary: "產出的檔案缺少要求的欄位。",
  criterion_results: [
    {
      criterion_id: "c1",
      text: "輸出的 CSV 含有 email 欄位",
      result: "failed",
      source: "model",
      reason: "最終輸出的表頭沒有 email。",
      evidence: [
        {
          kind: "trace_event",
          trace_event_id: "0f0a1e6c-1c9a-4f8e-9a2b-1d5a2c7b3e01",
          occurred_at: "2026-08-16T09:12:04.002Z",
          available: false,
          excerpt: "header: name,phone",
          excerpt_truncated: true,
        },
      ],
    },
    {
      criterion_id: "c3",
      text: "報告有貼出正文",
      result: "undetermined",
      source: "model",
      reason: "evidence_unverifiable: no trace event was sent to the judge.",
      evidence: [],
    },
  ],
  deterministic_findings: [
    {
      category: "activation",
      severity: "warning",
      message: "沒有出現小工具啟用事件。",
      evidence: [],
    },
  ],
  judge_model: "gpt-6-sol",
  judge_prompt_version: "judge-2026-08-17",
  rubric_version: "content-007/writing/v1",
  evidence_complete: false,
  cost: {
    evaluation_credits: 28,
    source: "gateway",
    note: "權威數字是閘道對這個 evaluation_id 的 per-key 實付。",
  },
  feedback: { helpful: false, comment: "沒說到重點。", submitted_at: "2026-08-17T03:00:00Z" },
  evaluated_at: "2026-08-17T02:00:00Z",
  superseded_at: null,
};

export const REVISIONS = {
  revisions: [
    {
      evaluation_id: "eval-2",
      judge_prompt_version: "judge-2026-08-17",
      overall: "not_met",
      evaluated_at: "2026-08-17T02:00:00Z",
      superseded_at: null,
    },
    {
      evaluation_id: "eval-1",
      judge_prompt_version: "judge-2026-08-01",
      overall: "undetermined",
      evaluated_at: "2026-08-16T02:00:00Z",
      superseded_at: "2026-08-17T02:00:00Z",
    },
  ],
};

export const SUGGESTIONS = {
  evaluation_id: "eval-2",
  suggestions: [
    {
      suggestion_id: "s1",
      category: "skill",
      problem: "SKILL.md 沒有交代輸出欄位。",
      evidence: [],
      target_path: "SKILL.md",
      expected_impact: "模型會照著列出的欄位輸出。",
      decision: "accepted",
    },
  ],
};

export function comparisonSide(runId: string, evaluated: boolean) {
  return {
    run_id: runId,
    skill_id: SKILL,
    skill_version_id: VERSION,
    test_case_id: TEST_CASE,
    status: evaluated ? "succeeded" : "failed",
    evaluation: evaluated
      ? {
          evaluation_id: "eval-2",
          status: "completed",
          overall: "not_met",
          cost: { evaluation_credits: 26, source: "gateway", note: "" },
        }
      : undefined,
    final_output: "Removed 17 duplicate rows.",
    errors: [{ category: "provision", code: "provider_error", message: "no slot" }],
    duration_ms: 4200,
    cost: {
      credits: 169,
      is_lower_bound: true,
      authoritative_source: "模型閘道對這次試跑的 per-key 實付",
    },
    inputs_available: evaluated,
  };
}

export const COMPARISON = {
  runs: [comparisonSide(RUN, true), comparisonSide(OTHER_RUN, false)],
  criterion_matrix: [
    {
      criterion_id: "c1",
      text: "輸出的 CSV 含有 email 欄位",
      results: [
        { run_id: RUN, result: "failed", source: "model" },
        { run_id: OTHER_RUN, result: null },
      ],
    },
  ],
  version_diff_url: `/skills/${SKILL}/versions/diff?from=v1&to=v2`,
};

export const SKILL_VERSIONS = {
  versions: [
    {
      version_id: VERSION,
      version_number: 2,
      content_hash: "sha256:bbbb",
      created_at: "2026-08-17T00:00:00Z",
      held_for_evaluation: false,
      promoted: false,
    },
    {
      version_id: "22222222-2222-2222-2222-111111111111",
      version_number: 1,
      content_hash: "sha256:aaaa",
      created_at: "2026-08-01T10:00:00Z",
      held_for_evaluation: false,
      promoted: false,
    },
  ],
} satisfies SkillVersions;

export const OWN_PUBLISHER = {
  name: PUBLISHER,
  created_at: "2026-08-01T00:00:00Z",
} satisfies Publisher;

const DOWNLOAD_NOTE =
  "登入後可以下載這一版的標準 Agent 小工具套件；下載會記在你自己的工作區，保存期限與下載紀錄照你自己打包的套件一樣。";

const BUNDLE_DOWNLOAD_NOTE =
  "登入後可以下載這一版的 Agent Plugin：含成員的 Agent 小工具、說明檔，以及成員用到且列在平台 MCP 工具清單上的 MCP 伺服器設定，不含其他宿主專屬元件；下載會記在你自己的工作區，保存期限與下載紀錄照你自己打包的套件一樣。";

export const OWN_PUBLICATION = {
  kind: "skill",
  publisher: PUBLISHER,
  name: PUBLICATION,
  address: `/p/${PUBLISHER}/${PUBLICATION}`,
  status: "published",
  status_changed_at: "2026-08-10T00:00:00Z",
  availability: { value: "available", label: "提供中", note: "" },
  acquisition: { available: true, note: DOWNLOAD_NOTE },
  releases: [
    {
      version_id: VERSION,
      version_number: 2,
      content_hash: "sha256:aa",
      released_at: "2026-08-10T00:00:00Z",
      rights_attested: false,
      findings: { errors: [], warnings: [], infos: [] },
    },
  ],
} satisfies Publication;

export const OWN_PUBLICATIONS = {
  publications: [
    {
      skill_id: SKILL,
      publisher: PUBLISHER,
      name: PUBLICATION,
      address: `/p/${PUBLISHER}/${PUBLICATION}`,
      status: "published",
      status_changed_at: "2026-08-10T00:00:00Z",
      availability: { value: "available", label: "提供中", note: "" },
      acquisition: { available: true, note: DOWNLOAD_NOTE },
      catalog_exposure: { state: "listed" },
      latest_release: {
        version_id: VERSION,
        version_number: 2,
        released_at: "2026-08-10T00:00:00Z",
      },
    },
  ],
} satisfies { publications: OwnerPublicationSummary[] };

export const PUBLIC_PUBLICATION = {
  kind: "skill",
  publisher: PUBLISHER,
  name: PUBLICATION,
  address: `/p/${PUBLISHER}/${PUBLICATION}`,
  availability: { value: "available", label: "提供中", note: "" },
  skill: { name: "PDF Summariser", summary: "把 PDF 整理成摘要" },
  release: {
    release_id: "66666666-6666-6666-6666-000000000002",
    version_number: 2,
    content_hash: "sha256:aa",
    released_at: "2026-08-10T00:00:00Z",
    findings: { errors: [], warnings: [], infos: [] },
    license: { expression: "MIT", source: "repo-license-file" },
    redistribution: { value: "allowed", label: "可再散布", note: "MIT，可再散布。" },
  },
  releases: [
    {
      release_id: "66666666-6666-6666-6666-000000000002",
      version_number: 2,
      content_hash: "sha256:aa",
      released_at: "2026-08-10T00:00:00Z",
    },
  ],
  exposure: {
    available: false,
    note: "這個發佈物目前不在搜尋與目錄裡；只有拿到這個連結的人看得到。",
  },
  acquisition: { available: true, note: DOWNLOAD_NOTE },
} satisfies PublicPublication;

export const PUBLIC_BUNDLE_PUBLICATION = {
  kind: "bundle",
  publisher: PUBLISHER,
  name: "pdf-toolkit",
  address: `/p/${PUBLISHER}/pdf-toolkit`,
  availability: { value: "available", label: "提供中", note: "" },
  bundle: {
    version: "1.1.0",
    description: "一組跟 PDF 有關的小工具。",
    members: [
      { name: "summariser", version_number: 3, content_hash: "sha256:cc" },
      { name: "splitter", version_number: 1, content_hash: "sha256:dd" },
    ],
  },
  bundle_release: {
    release_id: "77777777-7777-7777-7777-000000000002",
    version: "1.1.0",
    content_hash: "sha256:bundle-2",
    released_at: "2026-09-10T00:00:00Z",
    findings: { errors: [], warnings: [], infos: [] },
    changes: [
      { name: "summariser", change: "changed", from: 2, to: 3 },
      { name: "splitter", change: "added", to: 1 },
    ],
  },
  releases: [
    {
      release_id: "77777777-7777-7777-7777-000000000002",
      version: "1.1.0",
      content_hash: "sha256:bundle-2",
      released_at: "2026-09-10T00:00:00Z",
      changes: [
        { name: "summariser", change: "changed", from: 2, to: 3 },
        { name: "splitter", change: "added", to: 1 },
      ],
    },
    {
      release_id: "77777777-7777-7777-7777-000000000001",
      version: "1.0.0",
      content_hash: "sha256:bundle-1",
      released_at: "2026-09-01T00:00:00Z",
    },
  ],
  exposure: {
    available: false,
    note: "這個發佈物目前不在搜尋與目錄裡；只有拿到這個連結的人看得到。",
  },
  acquisition: { available: true, note: BUNDLE_DOWNLOAD_NOTE },
} satisfies PublicPublication;

export const OWN_BUNDLE = {
  bundle: "pdf-toolkit",
  version: "1.1.0",
  description: "一組跟 PDF 有關的小工具。",
  content_hash: "sha256:bundle-2",
  created_at: "2026-09-10T00:00:00Z",
  members: [
    {
      skill_id: SKILL,
      version_id: VERSION,
      name: "summariser",
      version_number: 3,
      content_hash: "sha256:cc",
    },
    {
      skill_id: SKILL_B,
      version_id: "22222222-2222-2222-2222-333333333333",
      name: "splitter",
      version_number: 1,
      content_hash: "sha256:dd",
    },
  ],
} satisfies BundleVersion;

export const VERSION_DIFF = {
  files: [
    { path: "SKILL.md", status: "modified", diff: "@@ -1 +1 @@\n-old\n+new" },
    { path: "assets/logo.png", status: "modified" },
  ],
};

export const ADMIN_ACCOUNT = {
  user_id: "f1111111-1111-4111-8111-111111111111",
  email: "member@example.com",
  display_name: "封測者甲",
  workspace_id: "f2222222-2222-4222-8222-222222222222",
  created_at: "2026-08-20T00:00:00Z",
  deletion_requested_at: null,
  in_beta_allowlist: true,
} satisfies AccountLookup;

export const ADMIN_LEDGER = {
  workspace_id: "f2222222-2222-4222-8222-222222222222",
  balance_credits: 120,
  entries: [
    {
      kind: "debit",
      delta_credits: -30,
      ref_type: "run",
      estimated: true,
      created_at: "2026-09-11T08:00:00Z",
    },
    {
      kind: "grant",
      delta_credits: 150,
      ref_type: null,
      estimated: false,
      created_at: "2026-09-10T08:00:00Z",
    },
  ],
} satisfies CreditLedger;

export const ADMIN_SKILLS = {
  skills: [
    {
      skill_id: SKILL,
      workspace_id: "f2222222-2222-4222-8222-222222222222",
      name: "PDF Summariser",
      access_restriction: null,
      redistribution: "unknown",
      takedown_at: null,
      takedown_reason: null,
      deleted_at: null,
      versions: [
        {
          version_id: "f4444444-4444-4444-8444-444444444402",
          version_number: 2,
          created_at: "2026-12-01T04:00:00Z",
          suspended: false,
        },
        {
          version_id: "f4444444-4444-4444-8444-444444444401",
          version_number: 1,
          created_at: "2026-11-01T04:00:00Z",
          suspended: true,
        },
      ],
    },
  ],
} satisfies { skills: SkillGovernance[] };

export const ADMIN_DISPATCH = {
  dispatching: false,
  halts: [
    {
      target: "pool",
      source: "p1_incident",
      reason: "sandbox escape suspected on node-2",
      declared_at: "2026-09-11T09:00:00Z",
      clear_rounds: 0,
      automatic_recovery: false,
    },
  ],
} satisfies DispatchStatus;

export const ADMIN_MAINTENANCE = {
  providers: [
    {
      provider: "node-1",
      configured: true,
      open_attempts: 0,
      uncleaned_runs: 0,
      resources_on_node: 0,
      retirable: false,
      blockers: ["not_in_maintenance"],
    },
    {
      provider: "node-2",
      configured: true,
      maintenance: { reason: "replace the disk", since: "2026-09-11T08:00:00Z" },
      open_attempts: 2,
      uncleaned_runs: 1,
      resources_on_node: 1,
      retirable: false,
      blockers: ["open_attempts", "uncleaned_runs", "resources_on_node"],
    },
  ],
} satisfies { providers: ProviderMaintenance[] };

export const ADMIN_ROSTERS = {
  operator_user_ids: ["11111111-1111-1111-1111-111111111111"],
  beta_allowlist: [],
} satisfies Rosters;

export const ADMIN_EXPOSURE_RELEASE = {
  release_id: "55555555-5555-5555-5555-555555555555",
  version_id: VERSION,
  version_number: 2,
  content_hash: "sha256:aa",
  released_at: "2026-08-10T00:00:00Z",
} satisfies ExposureRelease;

export const ADMIN_EXPOSURE_QUEUE = {
  publications: [
    {
      publisher: PUBLISHER,
      name: PUBLICATION,
      address: `/p/${PUBLISHER}/${PUBLICATION}`,
      release: ADMIN_EXPOSURE_RELEASE,
      sequence: 2,
      reviewed_again: true,
    },
  ],
} satisfies { publications: ExposureQueueEntry[] };

export const ADMIN_EXPOSURE_CASE = {
  publisher: PUBLISHER,
  name: PUBLICATION,
  address: `/p/${PUBLISHER}/${PUBLICATION}`,
  status: "published",
  release: ADMIN_EXPOSURE_RELEASE,
  sequence: 2,
  exposed: false,
  approval: { allowed: true },
  snapshot: {
    version_id: VERSION,
    current: true,
    name: "PDF Summariser",
    summary: "把 PDF 整理成摘要",
    enriched_summary: "把 PDF 整理成重點摘要，附上引用頁碼。",
    task_examples: "把這份合約整理成三點摘要",
    tags: ["pdf", "summary"],
    limitations: "不處理掃描影像檔",
    enriched: true,
    digest: "sha256:snap-bb",
    enrichment_findings: [
      { rule: "runtime_not_in_limitations", field: "limitations", token: "python" },
      { rule: "unsupported_appraisal", field: "summary", token: "professional" },
      { rule: "non_english_in_en_example", field: "task_examples[0].en" },
    ],
  },
  history: [
    {
      sequence: 1,
      release_id: ADMIN_EXPOSURE_RELEASE.release_id,
      content_hash: "sha256:aa",
      snapshot_digest: "sha256:snap-aa",
      decision: "approved",
      reason: "內容符合規範",
      reviewer_user_id: "u-1",
      reviewed_at: "2026-08-11T00:00:00Z",
    },
  ],
} satisfies ExposureCase;

export const ADMIN_AUDIT_LOG = {
  events: [
    {
      actor_kind: "person",
      actor_user_id: "u-1",
      actor_agent_id: null,
      action: "credit.grant",
      resource_type: "credit_entry",
      resource_id: "f1111111-1111-4111-8111-111111111111",
      workspace_id: "f2222222-2222-4222-8222-222222222222",
      occurred_at: "2026-09-10T08:00:00Z",
      metadata: { kind: "grant", credits: 150, reason: "beta reward" },
    },
    {
      actor_kind: "person",
      actor_user_id: "u-1",
      actor_agent_id: null,
      action: "account.lookup",
      resource_type: "account",
      resource_id: "f1111111-1111-4111-8111-111111111111",
      workspace_id: "f2222222-2222-4222-8222-222222222222",
      occurred_at: "2026-09-10T07:59:00Z",
      metadata: {},
    },
  ],
} satisfies { events: OperatorAuditEvent[] };

export const ADMIN_TREND_COST = {
  from: "2026-09-06",
  to: "2026-09-12",
  buckets: [
    { day: "2026-09-06", key: "review", count: 2, total: 2400 },
    { day: "2026-09-08", key: "review", count: 1, total: 1200 },
    { day: "2026-09-12", key: "generate", count: 3, total: 90000 },
  ],
} satisfies Trend<DailyAmount>;

export const ADMIN_TREND_CREDITS = {
  from: "2026-09-06",
  to: "2026-09-12",
  buckets: [
    { day: "2026-09-10", key: "grant", count: 1, total: 150 },
    { day: "2026-09-11", key: "debit", count: 4, total: -32 },
  ],
  balance_total: 1268,
} satisfies CreditTrend;

export const ADMIN_TREND_RUNS = {
  from: "2026-09-06",
  to: "2026-09-12",
  buckets: [
    { day: "2026-09-11", key: "succeeded", count: 5 },
    { day: "2026-09-11", key: "failed", count: 1 },
  ],
} satisfies Trend;

export const ADMIN_TREND_FUNNEL = {
  from: "2026-09-06",
  to: "2026-09-12",
  buckets: [
    { day: "2026-09-11", key: "search_performed", count: 12 },
    { day: "2026-09-11", key: "skill_detail_viewed", count: 7 },
    { day: "2026-09-11", key: "run_started", count: 2 },
  ],
  stages: [
    {
      key: "search_performed",
      label: "搜尋",
      grain: "每個瀏覽工作階段一天算一次，這一段系統性偏高。",
    },
    { key: "skill_detail_viewed", label: "看小工具詳情", grain: "粒度同搜尋。" },
    { key: "run_started", label: "開始試跑", grain: "每個工作區一天算一次，不能相除成轉換率。" },
    { key: "download_started", label: "按下下載", grain: "每個工作區一天算一次；打包仍可能被拒。" },
  ],
} satisfies FunnelTrend;

export const ADMIN_TREND_JOURNEYS = {
  from: "2026-09-06",
  to: "2026-09-12",
  promise_minutes: 10,
  journey_window_hours: 24,
  buckets: [
    { day: "2026-09-11", key: "searched", count: 20 },
    { day: "2026-09-11", key: "downloaded", count: 5 },
    { day: "2026-09-11", key: "within_promise", count: 2 },
  ],
  period: { searched: 20, downloaded: 5, within_promise: 2, median_minutes: 14.5 },
} satisfies JourneyTrend;

export const ADMIN_TREND_ACTIONS = {
  from: "2026-09-06",
  to: "2026-09-12",
  buckets: [
    { day: "2026-09-10", key: "account.lookup", count: 1 },
    { day: "2026-09-10", key: "credit.grant", count: 1 },
  ],
} satisfies Trend;

export const ADMIN_SETTINGS = {
  judge_panel: { enabled: false },
  injection_check: { enabled: false },
  reflection_candidates: { count: 1 },
} satisfies PlatformSettings;

export const ADMIN_MCP_TOOLS = {
  tools: [
    {
      id: "7a1c0000-0000-4000-8000-000000000001",
      reference: "mcp__calendar__create_event",
      server: "calendar",
      tool: "create_event",
      purpose: "Creates an event on the team calendar.",
      parameters: "title, start, end",
      server_url: "https://mcp.example.com/calendar",
      reason: "sales asked for meeting follow-ups",
      created_at: "2026-11-01T08:00:00Z",
    },
    {
      id: "7a1c0000-0000-4000-8000-000000000002",
      reference: "mcp__mail__send",
      server: "mail",
      tool: "send",
      purpose: "Sends an email.",
      parameters: "",
      server_url: "https://mcp.example.com/mail",
      reason: "pilot",
      created_at: "2026-10-01T08:00:00Z",
      retired_at: "2026-10-20T08:00:00Z",
      retire_reason: "the pilot ended",
    },
  ],
} satisfies { tools: MCPTool[] };

export const ADMIN_RUN_SETTINGS = {
  continuation_rounds: { rounds: 3, min: 1, max: 10 },
  model_budget: { credits: 650, default_credits: 650, min_credits: 65, max_credits: 6500 },
  tokens_per_minute: { limit: 200000, default_limit: 200000, min: 10000, max: 2000000 },
} satisfies RunSettings;

export const ADMIN_MODEL_BUDGETS = {
  budgets: [
    {
      kind: "judge-run",
      seconds: 90,
      default_seconds: 130,
      min_seconds: 1,
      max_seconds: 130,
      reason: "閘道最近變慢，先收緊等待",
      set_at: "2026-09-19T08:00:00Z",
    },
    {
      kind: "match-reasons",
      seconds: null,
      default_seconds: 8,
      min_seconds: 1,
      max_seconds: 8,
      reason: null,
      set_at: null,
    },
  ],
};

export const ADMIN_COST_STATISTICS = {
  statistics: [
    {
      kind: "match_reasons",
      window_start: "2026-08-12T00:00:00Z",
      window_end: "2026-09-11T00:00:00Z",
      sample_count: 0,
      p50_usd_micros: null,
      p90_usd_micros: null,
      p95_usd_micros: null,
      max_usd_micros: null,
    },
    {
      kind: "review",
      window_start: "2026-08-12T00:00:00Z",
      window_end: "2026-09-11T00:00:00Z",
      sample_count: 40,
      p50_usd_micros: 1200,
      p90_usd_micros: 3400,
      p95_usd_micros: 4100,
      max_usd_micros: 9000,
    },
  ],
} satisfies { statistics: CostStatisticsWindow[] };

export const AGENT_REPORT_RUN = "9a1f3c2e-0b4d-4e5f-8a6b-7c8d9e0f1a2b";
export const AGENT_FAILED_RUN = "1b2c3d4e-5f60-4718-89ab-cdef01234567";

export const ADMIN_AGENTS = {
  agents: [
    {
      name: "daily-report",
      purpose:
        "Reads the daily maintenance report and tells operators, in plain words, what is fine and what needs attention.",
      model_role: "skillhub-ops-report",
      daily_spend_cap_usd_micros: 200000,
      default_daily_spend_cap_usd_micros: 200000,
      daily_spend_cap_overridden: false,
      tools: ["maintenance_report"],
      actions: [],
      enabled: true,
      owner_user_id: "22222222-2222-2222-2222-222222222222",
    },
  ],
} satisfies { agents: PlatformAgent[] };

export const ADMIN_AGENT_RUNS = {
  total: 2,
  runs: [
    {
      id: AGENT_FAILED_RUN,
      agent: "daily-report",
      status: "failed",
      reason:
        'operations: the result failed its check: item 1: it cites "/capacity/cpu_percent", which no tool returned',
      started_at: "2026-10-07T02:00:00Z",
      finished_at: "2026-10-07T02:00:41Z",
      result: {
        items: [
          { status: "attention", text: "CPU 使用率偏高。", cites: ["/capacity/cpu_percent"] },
        ],
      },
      steps: 2,
      usd_micros: 1800,
      unpriced_steps: 1,
    },
    {
      id: AGENT_REPORT_RUN,
      agent: "daily-report",
      status: "completed",
      started_at: "2026-10-06T02:00:00Z",
      finished_at: "2026-10-06T02:00:37Z",
      result: {
        items: [
          {
            status: "attention",
            text: "分割表輪替從來沒有成功過，已經超過兩個週期。",
            cites: [
              "/maintenance_jobs/rotate-partitions/last_succeeded_at",
              "/maintenance_jobs/rotate-partitions/overdue_ratio",
            ],
          },
          {
            status: "fine",
            text: "照現在的成長速度，資料庫還要 412 天才會超過還原預算。",
            cites: ["/capacity/days_until_budget"],
          },
        ],
      },
      steps: 2,
      usd_micros: 3100,
      unpriced_steps: 0,
    },
  ],
} satisfies { runs: PlatformAgentRun[]; total: number };

export const ADMIN_AGENT_STEPS = {
  steps: [
    {
      seq: 0,
      tool: "maintenance_report",
      arguments: "{}",
      result: '{"capacity":{"database_bytes":5368709120}}',
      model: "gpt-6-luna",
      prompt_tokens: 812,
      completion_tokens: 14,
      usd_micros: 1200,
      created_at: "2026-10-06T02:00:12Z",
    },
    {
      seq: 1,
      tool: "finish",
      arguments: '{"items":[]}',
      result: "",
      model: "gpt-6-luna",
      prompt_tokens: 1630,
      completion_tokens: 220,
      usd_micros: 1900,
      created_at: "2026-10-06T02:00:37Z",
    },
  ],
} satisfies { steps: PlatformAgentStep[] };

export const AGENT_FINDING = "5c1d2e3f-4a5b-4c6d-8e7f-90a1b2c3d4e5";

export const ADMIN_AGENT_FINDINGS = {
  findings: [
    {
      id: AGENT_FINDING,
      agent: "daily-report",
      status: "open",
      title: "分割表輪替從來沒有成功過，已經超過兩個週期。",
      cites: [
        "/maintenance_jobs/rotate-partitions/last_succeeded_at",
        "/maintenance_jobs/rotate-partitions/overdue_ratio",
      ],
      first_seen_at: "2026-10-05T02:00:37Z",
      last_seen_at: "2026-10-07T02:00:41Z",
      seen_count: 3,
      status_changed_at: "2026-10-05T02:00:37Z",
    },
  ],
  counts: { open: 1, acknowledged: 1, resolved: 4, dismissed: 0, recovered: 2 },
} satisfies {
  findings: PlatformAgentFinding[];
  counts: Record<FindingStatus, number>;
};

export const AGENT_PROPOSAL = "7e2f3a4b-5c6d-4e7f-8a9b-0c1d2e3f4a5b";

export const ADMIN_AGENT_PROPOSALS = {
  total: 1,
  proposals: [
    {
      id: AGENT_PROPOSAL,
      agent: "daily-report",
      action: "run-rotate-partitions",
      tier: "destructive",
      reason: "分割表輪替從來沒有成功過，建議現在補跑一次。",
      status: "proposed",
      proposed_at: "2026-10-08T02:00:00Z",
      expires_at: "2026-10-09T02:00:00Z",
    },
  ],
} satisfies { proposals: PlatformAgentProposal[]; total: number };

export const ADMIN_AGENT_PROPOSAL = {
  ...ADMIN_AGENT_PROPOSALS.proposals[0],
  run_id: "3a4b5c6d-7e8f-4a9b-8c0d-1e2f3a4b5c6d",
  cites: ["/maintenance_jobs/rotate-partitions/overdue_ratio"],
  preview: {
    counts: [
      { key: "trace_partitions_created", count: 2, at_most: false },
      { key: "trace_partitions_dropped", count: 1, at_most: false },
      { key: "trace_events_removed", count: 1834, at_most: false },
    ],
  },
} satisfies PlatformAgentProposalDetail;

export const ADMIN_AGENT_FINDING = {
  finding: ADMIN_AGENT_FINDINGS.findings[0],
  events: [
    {
      seq: 0,
      kind: "opened",
      run_id: AGENT_REPORT_RUN,
      text: "分割表輪替從來沒有成功過，已經超過兩個週期。",
      evidence: {
        "/maintenance_jobs/rotate-partitions/last_succeeded_at": null,
        "/maintenance_jobs/rotate-partitions/overdue_ratio": 2.4,
      },
      occurred_at: "2026-10-05T02:00:37Z",
    },
    {
      seq: 1,
      kind: "seen",
      run_id: AGENT_REPORT_RUN,
      text: "分割表輪替從來沒有成功過，已經超過兩個週期。",
      evidence: {
        "/maintenance_jobs/rotate-partitions/last_succeeded_at": null,
        "/maintenance_jobs/rotate-partitions/overdue_ratio": 3.4,
      },
      occurred_at: "2026-10-06T02:00:37Z",
    },
  ],
} satisfies { finding: PlatformAgentFinding; events: PlatformAgentFindingEvent[] };

export const CHECK_KINDS = {
  kinds: [
    {
      kind: "contains_values",
      category: "grader",
      label: "回答提到指定的值",
      description: "最終回答提到每個值；數字與日期認常見寫法",
      values: { min: 1, max: 20 },
      children: { min: 0, max: 0 },
      at_least: false,
    },
    {
      kind: "judge",
      category: "grader",
      label: "評審判定",
      description: "交給評審模型依這條驗收條件的文字判定",
      values: { min: 0, max: 0 },
      children: { min: 0, max: 0 },
      at_least: false,
    },
    {
      kind: "prompt_grader",
      category: "grader",
      label: "Prompt 評分器",
      description: "依選定評分器版本的評分指示，請評審模型判定這條驗收條件；值是評分器版本的 id",
      values: { min: 1, max: 1 },
      children: { min: 0, max: 0 },
      at_least: false,
    },
    {
      kind: "sequence",
      category: "composite",
      label: "串聯",
      description: "依序執行，前一步沒通過就停下，後面的步驟不執行",
      values: { min: 0, max: 0 },
      children: { min: 1, max: 50 },
      at_least: false,
    },
    {
      kind: "each",
      category: "composite",
      label: "Fan-Out",
      description:
        "對每個值各執行一次子節點（子節點的值可用 {item} 代入），至少 at_least 個通過才算通過；at_least 為 0 表示全部",
      values: { min: 1, max: 20 },
      children: { min: 1, max: 1 },
      at_least: true,
    },
  ],
  max_nodes: 50,
  max_depth: 8,
} satisfies CheckKinds;

export const WORKSPACE_GRADER = {
  id: "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b",
  name: "語氣",
  scope: "workspace",
  version_id: "7a2e3d4c-5b6f-4071-9b8c-0d1e2f3a4b5c",
  version: 2,
  instructions: "回覆聽起來簡短或冷淡就判定沒通過。",
  revised_at: "2026-10-10T08:00:00Z",
} satisfies Grader;

export const PLATFORM_GRADER = {
  id: "8b3f4e5d-6c70-4182-8c9d-1e2f3a4b5c6d",
  name: "引用出處",
  scope: "platform",
  version_id: "9c405f6e-7d81-4293-9dae-2f3a4b5c6d7e",
  version: 1,
  instructions: "回答引用的每個事實都要附出處；缺一個就判定沒通過。",
  revised_at: "2026-10-09T08:00:00Z",
} satisfies Grader;

type RouteResult = { body: unknown; status: number };

export function evaluationBatch(
  id: string,
  overrides: Partial<EvaluationBatch> = {},
): EvaluationBatch {
  return {
    id,
    skill_id: SKILL,
    skill_version_id: VERSION,
    trials: 2,
    with_skill_withheld: true,
    status: "launched",
    created_at: "2026-11-05T09:00:00Z",
    ...overrides,
  };
}

export const BATCH_REPORT: BatchReport = {
  batch: evaluationBatch(BATCH),
  test_cases: [
    {
      test_case_id: TEST_CASE,
      trials: [
        { trial: 1, run_id: OTHER_RUN, end_run_id: RUN, outcome: "met" },
        { trial: 2, run_id: OTHER_RUN, outcome: "not_met" },
      ],
      passed: 1,
      judged: 2,
      pass_at_k: true,
      pass_all_k: false,
      prompt_varied_across: false,
    },
  ],
  passed: 1,
  judged: 2,
  pass_rate: 0.5,
  pass_rate_95: { low: 0.09, high: 0.91 },
  test_cases_all_passed: 0,
  test_cases_decided: 1,
  skill_withheld: {
    test_cases: [
      {
        test_case_id: TEST_CASE,
        trials: [
          { trial: 1, outcome: "not_met" },
          { trial: 2, outcome: "not_met" },
        ],
        passed: 0,
        judged: 2,
        pass_at_k: false,
        pass_all_k: false,
        prompt_varied_across: false,
      },
    ],
    passed: 0,
    judged: 2,
    pass_rate: 0,
    pass_rate_95: { low: 0, high: 0.66 },
    test_cases_all_passed: 0,
    test_cases_decided: 1,
  },
  skill_effect: {
    paired: 1,
    unpaired: 0,
    difference: 0.5,
    verdict: "too_few_pairs",
    better: 1,
    worse: 0,
    tied: 0,
  },
};

export const BATCH_COMPARISON: BatchComparison = {
  reference: evaluationBatch(OTHER_BATCH, {
    with_skill_withheld: false,
    created_at: "2026-11-01T09:00:00Z",
  }),
  candidate: evaluationBatch(BATCH),
  paired: 1,
  unpaired: 0,
  difference: 0.25,
  verdict: "too_few_pairs",
  candidate_better: 1,
  reference_better: 0,
  tied: 0,
};

function ok(body: unknown, status = 200): RouteResult {
  return { body, status };
}

type RouteMatcher = (path: string, url: string) => RouteResult | undefined;

const ADMIN_TRENDS: Record<string, Trend> = {
  "/admin/trends/cost": ADMIN_TREND_COST,
  "/admin/trends/credits": ADMIN_TREND_CREDITS,
  "/admin/trends/runs": ADMIN_TREND_RUNS,
  "/admin/trends/operator-actions": ADMIN_TREND_ACTIONS,
  "/admin/trends/funnel": ADMIN_TREND_FUNNEL,
  "/admin/trends/journeys": ADMIN_TREND_JOURNEYS,
};

const ROUTES: RouteMatcher[] = [
  (path) =>
    path === `/skills/${SKILL}/evaluation-batches`
      ? ok({
          batches: [
            evaluationBatch(BATCH),
            evaluationBatch(OTHER_BATCH, {
              with_skill_withheld: false,
              created_at: "2026-11-01T09:00:00Z",
            }),
          ],
        })
      : undefined,
  (path) =>
    path === `/skills/${SKILL}/evaluation-batches/${BATCH}/comparison`
      ? ok(BATCH_COMPARISON)
      : undefined,
  (path) =>
    path === `/skills/${SKILL}/evaluation-batches/${BATCH}` ? ok(BATCH_REPORT) : undefined,
  (path) =>
    path === `/skills/${SKILL}/evaluation-batches/${BATCH}/reflections`
      ? ok({ reflections: [] })
      : undefined,
  (path) => (path === "/admin/accounts" ? ok(ADMIN_ACCOUNT) : undefined),
  (path) =>
    path.startsWith("/admin/credits/") && !path.endsWith("/grants") ? ok(ADMIN_LEDGER) : undefined,
  (path) => (path === "/admin/skills" ? ok(ADMIN_SKILLS) : undefined),
  (path) => (path === "/admin/dispatch" ? ok(ADMIN_DISPATCH) : undefined),
  (path) => (path === "/admin/dispatch/maintenance" ? ok(ADMIN_MAINTENANCE) : undefined),
  (path) => (path === "/admin/rosters" ? ok(ADMIN_ROSTERS) : undefined),
  (path) => (path === "/admin/audit-log" ? ok(ADMIN_AUDIT_LOG) : undefined),
  (path) => (path === "/admin/cost-statistics" ? ok(ADMIN_COST_STATISTICS) : undefined),
  (path) => (path === "/admin/model-budgets" ? ok(ADMIN_MODEL_BUDGETS) : undefined),
  (path) => (path === "/admin/exposure-reviews" ? ok(ADMIN_EXPOSURE_QUEUE) : undefined),
  (path) => (path === "/admin/agents" ? ok(ADMIN_AGENTS) : undefined),
  (path) => (path === "/admin/settings" ? ok(ADMIN_SETTINGS) : undefined),
  (path) => (path === "/admin/settings/runs" ? ok(ADMIN_RUN_SETTINGS) : undefined),
  (path) => (path === "/admin/mcp-tools" ? ok(ADMIN_MCP_TOOLS) : undefined),
  (path) => (path === "/evaluation/check-kinds" ? ok(CHECK_KINDS) : undefined),
  (path) =>
    path === "/evaluation/graders"
      ? ok({ graders: [PLATFORM_GRADER, WORKSPACE_GRADER] })
      : undefined,
  (path) => (path === "/admin/evaluation/graders" ? ok({ graders: [PLATFORM_GRADER] }) : undefined),
  (path) => (path === "/admin/agents/runs" ? ok(ADMIN_AGENT_RUNS) : undefined),
  (path) => {
    const run = ADMIN_AGENT_RUNS.runs.find((item) => path === `/admin/agents/runs/${item.id}`);
    return run ? ok(run) : undefined;
  },
  (path) => (path === "/admin/agents/findings" ? ok(ADMIN_AGENT_FINDINGS) : undefined),
  (path) => (/^\/admin\/agents\/findings\/[^/]+$/.test(path) ? ok(ADMIN_AGENT_FINDING) : undefined),
  (path) => (path === "/admin/agents/proposals" ? ok(ADMIN_AGENT_PROPOSALS) : undefined),
  (path) =>
    /^\/admin\/agents\/proposals\/[^/]+$/.test(path) ? ok(ADMIN_AGENT_PROPOSAL) : undefined,
  (path) =>
    /^\/admin\/agents\/runs\/[^/]+\/steps$/.test(path) ? ok(ADMIN_AGENT_STEPS) : undefined,
  (path) =>
    path === `/admin/publications/${PUBLISHER}/${PUBLICATION}/exposure`
      ? ok(ADMIN_EXPOSURE_CASE)
      : undefined,
  (path, url) => {
    const trend = ADMIN_TRENDS[path];
    if (!trend) return undefined;
    const days = Number(new URLSearchParams(url.split("?")[1]).get("days") ?? 30);
    const from = new Date(Date.parse(`${trend.to}T00:00:00Z`) - (days - 1) * 86_400_000);
    return ok({ ...trend, from: from.toISOString().slice(0, 10) });
  },
  (path) => (path === "/api/skills/search/reasons" ? ok(SEARCH_REASONS) : undefined),
  (path) => (path.startsWith("/api/skills/search") ? ok(SEARCH) : undefined),
  (path, url) => {
    if (!path.startsWith("/api/skills/catalog")) return undefined;
    const category = new URLSearchParams(url.split("?")[1] ?? "").get("category");
    if (!category) return ok(CATALOG);
    const results = CATALOG.results.filter((row) => row.category.value === category);
    return ok({ ...CATALOG, results, total: results.length });
  },
  (path) => (path.endsWith("/files") ? ok(FILES) : undefined),
  (path) =>
    path.startsWith("/api/skills/")
      ? ok(skillDetail(path.slice("/api/skills/".length), "PDF Summariser"))
      : undefined,
  (path) => (path === "/me" ? ok({ ...ME }) : undefined),
  (path) => (path === "/me/credits" ? ok({ balance_credits: 120 }) : undefined),
  (path) => (path === "/me/activity" ? ok(ACTIVITY) : undefined),
  (path) =>
    path === "/me/credits/entries"
      ? ok({ entries: [], note: "目前沒有點數進出紀錄。" })
      : undefined,
  (path) => (path === "/me/bundles" ? ok({ bundles: [] }) : undefined),
  (path) => (path === "/me/publications" ? ok(OWN_PUBLICATIONS) : undefined),
  (path) => (path === "/me/publisher" ? ok(OWN_PUBLISHER) : undefined),
  (path) => (path === `/skills/${SKILL}/publication` ? ok(OWN_PUBLICATION) : undefined),
  (path) =>
    path === `/publications/${PUBLISHER}/${PUBLICATION}` ? ok(PUBLIC_PUBLICATION) : undefined,
  (path) => (path === "/policy/data-retention" ? ok(RETENTION_POLICY) : undefined),
  (path) => (path === "/packaging/targets" ? ok(TARGETS) : undefined),
  (path) => (path.endsWith("/packaging/preview") ? ok(PREVIEW) : undefined),
  (path) => (path === "/downloads" ? ok(DOWNLOADS) : undefined),
  (path) =>
    path === `/downloads/${ARTIFACT}/records`
      ? ok({ records: [{ downloaded_at: "2026-08-17T09:00:00Z", actor: "tester" }] })
      : undefined,
  (path) => (path === "/runs" ? ok(RUNS) : undefined),
  (path) => (path.endsWith("/artifacts") ? ok(RUN_ARTIFACTS) : undefined),
  (path) => (path === "/test-cases/limits" ? ok(LIMITS) : undefined),
  (path) => (path === "/skills/import/limits" ? ok(IMPORT_LIMITS) : undefined),
  (path) =>
    path.endsWith("/datasets")
      ? ok({
          datasets: [
            {
              dataset_id: "d0000000-0000-4000-8000-000000000000",
              file_name: "rows.csv",
              content_type: "text/csv",
              size_bytes: 1024,
              content_hash: "sha256:d0",
              expires_at: "2026-11-15T00:00:00Z",
            },
          ],
          total_bytes: 1024,
        })
      : undefined,
  (path) =>
    path === "/test-cases"
      ? ok({
          test_cases: [
            {
              ...TEST_CASE_DRAFT,
              skill_name: "PDF Summariser",
              criteria_confirmed: 1,
              criteria_total: 2,
              has_rubric: true,
            },
          ],
        })
      : undefined,
  (path) => (path.startsWith("/test-cases/") ? ok(TEST_CASE_DRAFT) : undefined),
  (path) =>
    path === "/skills"
      ? ok({
          skills: [
            {
              skill_id: SKILL,
              name: "PDF Summariser",
              summary: "摘要",
              redistribution: "unknown",
              access_restriction: null,
              risk: {
                scan_status: "scanned",
                level: "disclosed",
                warnings: 0,
                disclosures: [
                  {
                    code: "script-file",
                    label: "含可執行 Script 檔案",
                    note: "平台不曾執行它們——這是靜態掃描的結果,不是行為分析。",
                  },
                ],
                note: "來自匯入時的靜態掃描,不執行套件內任何程式碼;開啟小工具可看逐項結果。",
              },
              verification: {
                value: "scanned",
                label: "已掃描",
                note: "匯入這個版本時做過靜態掃描,不執行套件內任何程式碼;逐項結果在小工具頁面。",
                scanned_at: "2026-08-01T10:00:00Z",
              },
            },
          ],
          limit: 100,
          truncated: false,
          total: 1,
        })
      : undefined,
  (path) => (path.includes("/versions/diff") ? ok(VERSION_DIFF) : undefined),
  (path) => (path.endsWith("/diff") ? ok(VERSION_DIFF) : undefined),
  (path) => (path.endsWith("/versions") ? ok(SKILL_VERSIONS) : undefined),
  (path) => (path.endsWith("/runs/preflight") ? ok(PREFLIGHT) : undefined),
  (path, url) =>
    path.endsWith("/trace")
      ? ok(url.includes("advanced") ? TRACE_ADVANCED : TRACE_GENERAL)
      : undefined,
  (path) => (path.endsWith("/evaluation/revisions") ? ok(REVISIONS) : undefined),
  (path) => (path.endsWith("/evaluation") ? ok(EVALUATION) : undefined),
  (path) => (path.endsWith("/suggestions") ? ok(SUGGESTIONS) : undefined),
  (path) => (path.endsWith("/comparison") ? ok(COMPARISON) : undefined),
  (path) =>
    path.startsWith("/runs/")
      ? ok({
          run_id: RUN,
          skill_id: SKILL,
          skill_version_id: VERSION,
          test_case_snapshot_id: "snap-1",
          test_case_id: TEST_CASE,
        })
      : undefined,
];

export function platformResponse(input: string): RouteResult {
  const url = String(input).replace(/^https?:\/\/[^/]+/, "");
  const path = url.split("?")[0];
  for (const route of ROUTES) {
    const hit = route(path, url);
    if (hit) return hit;
  }
  return ok({ error: "not found" }, 404);
}
