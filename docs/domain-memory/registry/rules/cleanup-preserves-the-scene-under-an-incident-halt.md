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
  - resource: "apps/platform/internal/trial/execution/cleanup.go#L70-78"
    excerpt_sha256: "sha256:3ac88678744ad51d550ca08e151070decc75e12bbc6751d62c1e2cc0f299c2e4"
  - resource: "apps/platform/internal/trial/execution/cleanup.go#L97-101"
    excerpt_sha256: "sha256:520c556577420b3cda465c84679af2d1fac6dcc8d9735f5c9237ee8032359349"
---
While a P1 incident halt covers the pool or an attempt's provider, cleanup leaves that attempt's sandbox standing and does not mark the Run cleaned, so the scene stays preserved until an operator lifts the halt.

# Relations
- Contexts: [run](/contexts/run)

# Examples
- A pool-wide incident halt holds every finished Run's sandbox.
- A halt naming one provider holds only the sandboxes on that provider.
- A capacity pause, which is not an incident, does not hold cleanup.
