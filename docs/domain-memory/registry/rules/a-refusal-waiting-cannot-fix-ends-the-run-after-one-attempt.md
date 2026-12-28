---
type: Business Rule
status: stable
verified:
  - by: "human:ArthurC"
    at: "2026-12-28T15:44:33.676253Z"
sources:
  - resource: "apps/platform/internal/trial/execution/job.go#L339-356"
    excerpt_sha256: "sha256:2167169da0da3f70e8ce0bedd0a806f1fcd2c92b422195f92b74ff6a1764221f"
  - resource: "apps/platform/internal/entrypoint/api/apiserver/run_dispatch_characterization_test.go#L211-227"
    excerpt_sha256: "sha256:e2a28869548a08225d5a0aa3c2311cc050c9a703ca2b830cb3b48e512d060918"
---
A provider refusal that is neither unavailable nor full is final, so no further attempt starts.

# Relations
- Contexts: [run](/contexts/run)

# Examples
- A provider answering 400 leaves the run failed after exactly one attempt.
