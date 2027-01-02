---
type: Business Rule
status: stable
verified:
  - by: "human:ArthurC"
    at: "2026-12-28T15:11:56.548960Z"
sources:
  - resource: "apps/platform/internal/trial/design/testlab.go#L690-695"
    excerpt_sha256: "sha256:ad04bbcbe3c53aec2b1dbd5a2a209b61e0090301a8317daced9b5751c2b5d7e7"
  - resource: "apps/platform/internal/entrypoint/api/apiserver/testlab_integration_test.go#L288-341"
    excerpt_sha256: "sha256:f8008e0fbaf99fa909a62e1457038530da9ec765ac2d108e597c0e5e8562501a"
---
Changing the text of an acceptance criterion clears its confirmation, so a person must confirm the new wording.

# Relations
- Contexts: [testlab](/contexts/testlab)

# Examples
- A confirmed criterion edited to add a unit comes back unconfirmed.
