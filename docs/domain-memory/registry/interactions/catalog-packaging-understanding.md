---
type: Interaction
status: stable
relationship: customer-supplier
consistency: synchronous
delivery: composition-root fact reader
verified:
  - by: "human:ArthurC"
    at: "2026-12-28T15:44:33.676253Z"
sources:
  - resource: "apps/platform/internal/entrypoint/api/apiserver/app.go#L475-475"
    excerpt_sha256: "sha256:49cdb9e665558dabf99991b509a1931292c4d7ed4794fea51382f2fcff2a5581"
  - resource: "apps/platform/internal/entrypoint/wiring/enrichment.go#L28-33"
    excerpt_sha256: "sha256:4fa664daf26dc6dff06e1d064a01cd03525415a591e1335aa62592e312c83191"
---
# Relations
- Producer context: [catalog](/contexts/catalog)
- Consumer context: [packaging](/contexts/packaging)
