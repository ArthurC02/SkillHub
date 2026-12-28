---
type: Business Rule
status: stable
verified:
  - by: "human:ArthurC"
    at: "2026-12-28T15:44:33.676253Z"
sources:
  - resource: "apps/platform/internal/skill/publishing/http.go#L150-150"
    excerpt_sha256: "sha256:219bae0a6b69660694667645c9f09403a77c7ec638131346d5617e3abeaf709b"
  - resource: "apps/platform/internal/entrypoint/api/apiserver/publishing_body_cap_integration_test.go#L8-34"
    excerpt_sha256: "sha256:47f37557221fe173e3cf2c21c92704a91e0613e2d880ad8cca7c9e0f39b2b662"
---
Every publishing request reads at most 64 KiB of JSON and refuses a longer body with 400.

# Relations
- Contexts: [publishing](/contexts/publishing)

# Examples
- A body of 64 KiB of spaces followed by valid JSON is refused.
