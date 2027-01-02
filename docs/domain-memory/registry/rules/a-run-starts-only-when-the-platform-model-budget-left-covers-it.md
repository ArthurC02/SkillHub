---
type: Business Rule
status: draft
sources:
  - resource: "apps/platform/internal/trial/execution/gateway.go#L464-483"
    excerpt_sha256: "sha256:a7ce1e396f28aee4fba2733bdadd3382cc18f0876b0648749f2a6451621898bf"
  - resource: "apps/platform/internal/trial/execution/gateway.go#L492-494"
    excerpt_sha256: "sha256:36bdb8c4136b8e1845cbd64232bd2b03dc615e44f83773974173ee63ee52b208"
  - resource: "apps/platform/internal/trial/execution/platform_budget_test.go#L5-25"
    excerpt_sha256: "sha256:590d365aafc26d7b61703ed9d90d005a75aa4f713adc962c325226fb95a822f0"
  - resource: "apps/platform/internal/entrypoint/api/apiserver/run_platform_budget_integration_test.go#L28-57"
    excerpt_sha256: "sha256:645bd48301897fbfb25bb96c158d059b866a2262ffbd4900a1d4d1696a4ee5de"
  - resource: "apps/platform/internal/entrypoint/api/apiserver/run_platform_budget_integration_test.go#L89-99"
    excerpt_sha256: "sha256:507e2c746c0fa5899f619522bc8e838ee82fc6d1c5b34671754b6a05f376dc58"
  - resource: "apps/platform/internal/trial/execution/service.go#L504-506"
    excerpt_sha256: "sha256:68d02b493ab8603e7e9f4f2575fe266f2dc3b09f732d184e6b328bbdcb7c675a"
  - resource: "apps/platform/internal/trial/execution/preflight.go#L158-158"
    excerpt_sha256: "sha256:33ba559701e5a03c5010204bfb4a57c74ad12b837f29c7dfd74a585d7d5cded1"
---
A trial Run is admitted only when the gateway's platform-wide model budget, less what is already spent and less the ceiling of every unfinished Run, still covers this Run's ceiling. Otherwise the preflight summary is blocked with platform_model_budget and creating the Run is refused for the same reason: no Run is created and nothing is charged, and the refusal says the budget recovers at 08:00 Taipei time. A budget or count that cannot be read admits the Run, because the gateway still enforces its own budget.

# Relations
- Contexts: [run](/contexts/run)

# Examples
- Limit 50, spent 49.75, nothing in flight, ceiling 0.25: admitted.
- Limit 50, spent 49.5, two Runs in flight, ceiling 0.25: refused.
- The gateway's budget endpoint answers 500: the preflight shows nothing blocked.
