---
type: Business Rule
status: stable
owner: run-execution
version: unknown
effective_from: unknown
effective_until: unknown
verified:
  - by: "human:ArthurC"
    at: "2026-12-28T15:44:33.676253Z"
sources:
  - resource: "apps/platform/internal/trial/execution/reassign.go#L15-21"
    excerpt_sha256: "sha256:1be38a39e42fa2076af3d3eabadf3fbc9e0360105df4c9963295ff559cf2f4a2"
  - resource: "apps/platform/internal/trial/execution/reassign.go#L71-88"
    excerpt_sha256: "sha256:666dad4558d6f0e599a67a8c83311883edc7222c22bd8e2a8eef5366783b45a1"
  - resource: "apps/platform/internal/trial/execution/reassign.go#L103-110"
    excerpt_sha256: "sha256:3ca6250a7422e8f2bb66da53b986190203db1024dc84d809ff0b364f3cb872c3"
---
When an attempt's provider is lost the Run is dispatched to another provider once; a second loss fails the Run with provider_error.

# Relations
- Contexts: [run](/contexts/run)

# Examples
- A provider that stops answering for longer than the loss window hands the Run to another provider, never back to the one that lost it.
- A second loss ends the Run failed with provider_error and a reason saying it was already reassigned once.
