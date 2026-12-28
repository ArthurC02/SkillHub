---
type: Interaction
status: stable
relationship: customer-supplier
consistency: synchronous
delivery: "composition-root fact reader: at dispatch the run context reads, through its registry fact adapter, the unretired mcp_tools rows its Skill Version declares in allowed-tools, and hands their reference, purpose and parameters to the provider as stand-ins"
verified:
  - by: "human:ArthurC"
    at: "2026-12-28T15:44:33.676253Z"
sources:
  - resource: "apps/platform/internal/entrypoint/wiring/trial.go#L30-51"
    excerpt_sha256: "sha256:7c385e0a54bc8177e1abfc0d948d06bbd42af30533eb1fe556eaf446a154ec48"
---
# Relations
- Producer context: [ingest](/contexts/ingest)
- Consumer context: [run](/contexts/run)
