---
type: Interaction
status: stable
consistency: synchronous
delivery: "composition-root hook inside the caller's transaction"
verified:
  - by: "human:ArthurC"
    at: "2027-01-02T06:17:12.516507Z"
sources:
  - resource: "apps/platform/internal/entrypoint/wiring/maintenance_actions.go#L277-277"
    excerpt_sha256: "sha256:e26bc149ef018334dc26aa8258b4d7553af266f31a16eaf0fe14f027f0f14e5f"
---
# Relations
- Producer context: [publishing](/contexts/publishing)
- Consumer context: [registry](/contexts/registry)
