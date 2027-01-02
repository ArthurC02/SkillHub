---
type: Business Rule
status: stable
verified:
  - by: "human:ArthurC"
    at: "2026-12-28T15:44:33.676253Z"
sources:
  - resource: "apps/platform/internal/trial/execution/service.go#L533-549"
    excerpt_sha256: "sha256:7b1fdefd5f84199074c4bff08e657f13c24f5e71b10e50d52ca86c9810b9beb0"
  - resource: "apps/platform/internal/trial/execution/job.go#L179-186"
    excerpt_sha256: "sha256:406c8f72110d7ac8a58f0924e302c250c67e786734654e1dc37b3afbb5c8ed97"
  - resource: "apps/platform/internal/entrypoint/api/apiserver/preflight_integration_test.go#L357-397"
    excerpt_sha256: "sha256:99269089bfff4f8e108fb63c47cedaa14c6d45f61f0df459bd2fc489c6bb6d18"
---
A run of a skill under an access restriction is refused when it is created, and a run that was queued before the restriction was set fails as policy_refused at dispatch, before any sandbox receives the package; while the restriction cannot be read the run stays queued.

# Relations
- Contexts: [run](/contexts/run)

# Examples
- A run queued before an operator sets license-review fails as policy_refused naming the license review, and the sandbox sees no dispatch; after the restriction is cleared a new run succeeds.
