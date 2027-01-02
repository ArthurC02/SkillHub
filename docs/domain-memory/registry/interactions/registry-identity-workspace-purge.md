---
type: Interaction
status: stable
consistency: synchronous
delivery: "composition-root hook inside the caller's transaction"
verified:
  - by: "human:ArthurC"
    at: "2027-01-02T06:17:12.516507Z"
sources:
  - resource: "apps/platform/internal/entrypoint/wiring/maintenance_actions.go#L304-304"
    excerpt_sha256: "sha256:43bb78d47775f9c9a39c76cfa855409f4794247049e9eb8492f504631e8afdd0"
  - resource: "apps/platform/internal/creator/workspace/purge.go#L72-72"
    excerpt_sha256: "sha256:3e131ca4d5a1a5c3cd4ccded7be231c677608ec7e3023f63f1197722d1801e96"
---
# Relations
- Producer context: [registry](/contexts/registry)
- Consumer context: [identity](/contexts/identity)
