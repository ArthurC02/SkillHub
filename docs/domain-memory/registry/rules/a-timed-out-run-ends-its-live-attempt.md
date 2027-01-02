---
type: Business Rule
status: stable
verified:
  - by: "human:ArthurC"
    at: "2027-01-02T06:17:12.516507Z"
sources:
  - resource: "apps/platform/internal/trial/execution/job.go#L655-659"
    excerpt_sha256: "sha256:d203da4d52e127b1846c71437af823e197d481c0a4d39f7a3c1373142583ad68"
  - resource: "apps/platform/internal/trial/execution/supervisor.go#L131-133"
    excerpt_sha256: "sha256:ed80f4c115308c77e3f95c86f9fdc297739a3f1969372a063d255f0ec7f2a225"
---
When a Run reaches its deadline while an attempt is still live, the attempt is finished as timed out in the same step that moves the Run to timed_out, whether the deadline is noticed by the Run's own job or by the supervisor; a timed-out Run never leaves a live attempt behind.

# Relations
- Contexts: [run](/contexts/run)

# Examples
- A sandbox still running at the deadline: the Run becomes timed_out and its attempt carries the timeout error class.
- A Run whose job died before its deadline: the supervisor times it out and closes the attempt the job left live.
