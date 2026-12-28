---
type: Business Rule
status: stable
verified:
  - by: "human:ArthurC"
    at: "2026-12-28T15:44:33.676253Z"
sources:
  - resource: "apps/platform/internal/skill/delivery/testcase.go#L132-136"
    excerpt_sha256: "sha256:2697ac081e3094ae729fc10fe09ab712585745f00514649eb273a26588e49f4a"
  - resource: "apps/platform/internal/entrypoint/api/apiserver/packaging_integration_test.go#L983-1008"
    excerpt_sha256: "sha256:77e55701aa91c0bf8236fe122f847cc1f299f033117179756ef7be444e7c468c"
---
When the user opts out of test cases, even curated cases stay out and are listed as user_opted_out.

# Relations
- Contexts: [packaging](/contexts/packaging)

# Examples
- A catalogue Skill packaged without test cases lists its curated case as user_opted_out.
