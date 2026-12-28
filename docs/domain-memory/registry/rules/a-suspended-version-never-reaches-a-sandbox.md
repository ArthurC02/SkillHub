---
type: Business Rule
status: stable
verified:
  - by: "human:ArthurC"
    at: "2026-12-28T15:46:51.859100Z"
sources:
  - resource: "apps/platform/internal/trial/execution/service.go#L533-549"
    excerpt_sha256: "sha256:7b1fdefd5f84199074c4bff08e657f13c24f5e71b10e50d52ca86c9810b9beb0"
  - resource: "db/migrations/0156_version_suspension_and_enrichment_time.sql#L1-5"
    excerpt_sha256: "sha256:656058436cc6568529eac5a5f6d843dd57179d55ff94afec0470c053d58cc331"
  - resource: "apps/platform/internal/trial/execution/service_test.go#L284-307"
    excerpt_sha256: "sha256:214f57d5b9fc56056ad6465e46f002dfa5cc7d2b81f5299aa2ec2c56d2453bcb"
---
A run of a Skill version an operator suspended is refused when it is created, and a run queued before the suspension fails as policy_refused at dispatch; the stop covers every version with the same content hash, and while it cannot be read the run stays queued.

# Relations
- Contexts: [run](/contexts/run)

# Examples
- An operator suspends a version while a run of it waits: the run ends as policy_refused with no dispatch, a fork with the same content is refused too, and after the stop is lifted a new run starts.
