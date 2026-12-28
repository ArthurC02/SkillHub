---
type: Business Rule
status: draft
sources:
  - resource: "db/migrations/0157_dispatch_maintenance.sql#L2-5"
    excerpt_sha256: "sha256:207cc4285b3b4a70f123333804c8b57a1377826489b7c73337d8ab0e08a1a229"
---
dispatch_halts keeps check dispatch_halts.source: source IN ('p1_incident', 'orphan_threshold', 'maintenance'), and a maintenance names a provider

# Relations
- Contexts: [run](/contexts/run)
