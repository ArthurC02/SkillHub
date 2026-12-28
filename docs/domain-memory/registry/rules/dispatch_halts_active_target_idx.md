---
type: Business Rule
status: draft
sources:
  - resource: "db/migrations/0157_dispatch_maintenance.sql#L8-9"
    excerpt_sha256: "sha256:21fc9047207214a7163b7d025b240d5a73600bc8d51a47a18162cac117b6cac5"
---
dispatch_halts keeps unique-index dispatch_halts_active_target_idx: one active halt and one active maintenance per provider

# Relations
- Contexts: [run](/contexts/run)
