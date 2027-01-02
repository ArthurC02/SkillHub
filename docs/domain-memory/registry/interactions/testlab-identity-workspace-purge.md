---
type: Interaction
status: stable
consistency: synchronous
delivery: "composition-root hook inside the caller's transaction"
verified:
  - by: "human:ArthurC"
    at: "2027-01-02T06:17:12.516507Z"
sources:
  - resource: "apps/platform/internal/entrypoint/wiring/maintenance_actions.go#L298-298"
    excerpt_sha256: "sha256:a217733a385f443b66613d7181ad0fcda2d76f58af0337eb98a22bf3afc3fa2e"
  - resource: "apps/platform/internal/creator/workspace/purge.go#L62-62"
    excerpt_sha256: "sha256:9f291ec09e82f7aac8c977e0ff646df2a1963d548b316d378ea85bc222707cce"
---
# Relations
- Producer context: [testlab](/contexts/testlab)
- Consumer context: [identity](/contexts/identity)
