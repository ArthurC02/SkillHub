package metrics

import (
	"errors"
	"log/slog"
	"net/http"
	"net/http/pprof"
	"os"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

const (
	labelProvider = "provider"
	labelResult   = "result"
)

var (
	fastBuckets  = []float64{0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10}
	runBuckets   = []float64{1, 5, 15, 30, 60, 120, 300, 600, 900, 1800}
	traceBuckets = []float64{0.25, 0.5, 1, 2, 3, 5, 10, 30, 60}
)

var (
	CreationCostSessions = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_creation_cost_sessions",
		Help: "Retained unexpired sessions created in the last 24 hours by cost coverage; known-so-far, including active sessions, not final or billed totals. Independent replicas must not be summed.",
	}, []string{"coverage"})
	CreationKnownSpend = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_creation_known_spend_usd",
		Help: "Known-so-far cost summed only across fully observed, settled session snapshots in the selected cohort; absent when no such session exists. Not a ledger or billing input.",
	}, nil)
	CreationMaxKnownCost = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_creation_max_known_session_cost_usd",
		Help: "Largest known-so-far cost among fully observed, settled session snapshots in the selected cohort; absent when none exists. Active sessions may spend more later.",
	}, nil)
	CreationCostObservationSuccess = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_creation_cost_observation_success",
		Help: "Whether the latest Creation cost snapshot was read successfully; failure withdraws counts, amounts and time.",
	}, nil)
	CreationCostObservedAt = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_creation_cost_observed_at_seconds",
		Help: "Upper exclusive root-session cohort bound of the latest successful cost observation, in Unix seconds; absent after a failed read.",
	}, nil)
)

var (
	SearchDuration = promauto.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "skillhub_search_duration_seconds",
		Help:    "Intent search latency by retrieval mode (DISC-001, NFR-004).",
		Buckets: fastBuckets,
	}, []string{"mode"})
	RuntimeSearchEvents = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_runtime_search_events",
		Help: "Retained sandbox platform-search tool events in the last 24 hours, including refused or failed invocations; observed evidence, not all provider calls. Identical replicas must not be summed.",
	}, nil)
	RuntimeSearchObservationSuccess = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_runtime_search_observation_success",
		Help: "Whether the latest runtime-search evidence snapshot was read successfully; 0 removes the observed event counts.",
	}, nil)
	RuntimeSearchObservedAt = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_runtime_search_observed_at_seconds",
		Help: "Upper exclusive event-time bound of the latest successful runtime-search evidence snapshot, in Unix seconds; absent after a failed read.",
	}, nil)
)

var (
	RunCreated = promauto.NewCounter(prometheus.CounterOpts{
		Name: "skillhub_run_created_total",
		Help: "Runs accepted and queued (RUN-001).",
	})
	ContinuationChains = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_continuation_chains",
		Help: "Retained root Runs created in the last 24 hours, including unfinished and evaluation Runs. Independent replicas must not be summed.",
	}, nil)
	ContinuationRounds = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_continuation_rounds",
		Help: "Retained continuation edges observed before the snapshot upper bound across the selected root-Run cohort; an initial Run contributes zero.",
	}, nil)
	ContinuationLongest = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_continuation_longest_rounds",
		Help: "Longest observed continuation chain in the selected root-Run cohort, measured in edges; meaningful only with the cohort count.",
	}, nil)
	ContinuationObservationSuccess = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_continuation_observation_success",
		Help: "Whether the latest continuation-chain snapshot was read successfully; 0 withdraws data and timestamp.",
	}, nil)
	ContinuationObservedAt = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_continuation_observed_at_seconds",
		Help: "Upper exclusive time bound of the latest successful continuation snapshot, in Unix seconds; absent after a failed read.",
	}, nil)
	RunRefused = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "skillhub_run_refused_total",
		Help: "Run requests refused before queueing, by reason (RUN-005).",
	}, []string{"reason"})
	RunTerminal = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "skillhub_run_terminal_total",
		Help: "Runs reaching a terminal state, by status and failure class (RUN-006).",
	}, []string{"status", "failure_class"})

	RunQueueDuration = promauto.NewHistogram(prometheus.HistogramOpts{
		Name:    "skillhub_run_queue_duration_seconds",
		Help:    "Time from run creation to the first provisioning transition (O11Y-001).",
		Buckets: runBuckets,
	})

	RunDuration = promauto.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "skillhub_run_duration_seconds",
		Help:    "Time from run creation to its terminal state (O11Y-001).",
		Buckets: runBuckets,
	}, []string{"status"})
)

var (
	Cleanup = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "skillhub_run_cleanup_total",
		Help: "Cleanup passes by outcome (RUN-007).",
	}, []string{labelResult})
	CleanupDuration = promauto.NewHistogram(prometheus.HistogramOpts{
		Name:    "skillhub_run_cleanup_duration_seconds",
		Help:    "How long one run's cleanup took (RUN-007).",
		Buckets: fastBuckets,
	})

	CleanupBacklog = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_run_cleanup_backlog",
		Help: "Terminal runs whose cleanup has not completed (O11Y-003).",
	}, nil)

	RunsQueued = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_runs_queued",
		Help: "Runs waiting in the queue for a sandbox, cancelled ones excluded.",
	}, nil)
	RunQueueOldestSeconds = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_run_queue_oldest_seconds",
		Help: "How long the oldest run still waiting in the queue has waited, 0 when none waits.",
	}, nil)

	GatewayRevokeFailed = promauto.NewCounter(prometheus.CounterOpts{
		Name: "skillhub_gateway_revoke_failed_total",
		Help: "Virtual Key revocations that failed during cleanup (SBX-012).",
	})
	ModelPlatformBudgetExhausted = promauto.NewCounter(prometheus.CounterOpts{
		Name: "skillhub_model_platform_budget_exhausted_total",
		Help: "Model calls the gateway refused because its platform-wide budget was spent.",
	})
	ModelPlatformSpendUSD = promauto.NewGauge(prometheus.GaugeOpts{
		Name: "skillhub_model_platform_spend_usd",
		Help: "What the model gateway reports spent against its platform-wide budget this period.",
	})
	ModelPlatformBudgetUSD = promauto.NewGauge(prometheus.GaugeOpts{
		Name: "skillhub_model_platform_budget_usd",
		Help: "The model gateway's platform-wide budget for the period.",
	})
	ModelPlatformBudgetReadAt = promauto.NewGauge(prometheus.GaugeOpts{
		Name: "skillhub_model_platform_budget_read_timestamp_seconds",
		Help: "When the platform-wide model budget was last read successfully.",
	})
	SandboxDestroyFailed = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "skillhub_sandbox_destroy_failed_total",
		Help: "Sandbox teardowns that failed during cleanup (SBX-012).",
	}, []string{labelProvider})

	RunTokenCeilingBreached = promauto.NewCounter(prometheus.CounterOpts{
		Name: "skillhub_run_token_ceiling_breached_total",
		Help: "Runs the worker stopped for passing their token ceiling (PDM-005 §5.2a-4).",
	})
	RunTokenUsageUnreadable = promauto.NewCounter(prometheus.CounterOpts{
		Name: "skillhub_run_token_usage_unreadable_total",
		Help: "Token-ceiling checks that could not read the gateway and let the run continue (PDM-005 §5.2a-4).",
	})

	BacklogOldestSeconds = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_backlog_oldest_seconds",
		Help: "Age of the oldest item waiting in a background backlog, 0 when the backlog is empty.",
	}, []string{"backlog"})

	DatabaseBytes = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_database_bytes",
		Help: "Size of the core database at its latest daily sample.",
	}, nil)
	RestoreBudgetBytes = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_restore_budget_bytes",
		Help: "Largest database that restores from backup within the restore window at the configured restore rate.",
	}, nil)
	MaintenanceOverdueRatio = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_maintenance_overdue_ratio",
		Help: "Time since a scheduled maintenance job last succeeded (or was first registered), in multiples of its period.",
	}, []string{"job"})
	RestoreBudgetDaysLeft = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_restore_budget_days_left",
		Help: "Days until the database outgrows the restore budget at its recent growth, +Inf when it is not growing.",
	}, nil)
)

const (
	BacklogOrphanObjects = "orphan_objects"
	BacklogSourceChecks  = "source_checks"
	BacklogEnrichment    = "enrichment"
)

const (
	CeilingUpload   = "upload"
	CeilingURL      = "url"
	CeilingProduced = "produced"
)

var PackageSizeRefused = promauto.NewCounterVec(prometheus.CounterOpts{
	Name: "skillhub_package_size_refused_total",
	Help: "Packages refused for exceeding a size ceiling, by which ceiling (03:INGEST-016, 05 R-13).",
}, []string{"ceiling"})

const (
	RouteImportUpload  = "skills_import_upload"
	RouteImportURL     = "skills_import_url"
	RouteGenerate      = "skills_generate"
	RoutePublicSearch  = "public_search"
	RouteSearchReasons = "search_reasons"
	RouteCatalog       = "catalog_browse"
	RouteSuggest       = "criteria_suggest"
	RouteFeedback      = "feedback"
)

var RateLimited = promauto.NewCounterVec(prometheus.CounterOpts{
	Name: "skillhub_rate_limited_total",
	Help: "Requests refused with 429 by the per-IP token bucket, by route (02:NFR-001 clause 5).",
}, []string{"route"})

var OutboxDeadLettered = promauto.NewCounterVec(prometheus.CounterOpts{
	Name: "skillhub_outbox_dead_lettered_total",
	Help: "Domain events isolated after repeated delivery failure (Poison Message).",
}, []string{"event_type"})

var OutboxDeadLetteredCurrent = promauto.NewGaugeVec(prometheus.GaugeOpts{
	Name: "skillhub_outbox_dead_lettered",
	Help: "Domain events currently sitting isolated in the outbox, awaiting a human.",
}, nil)

var (
	ProviderCapability = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "skillhub_provider_capability_total",
		Help: "GET /capability attempts by outcome (O11Y-002, RUN-005).",
	}, []string{labelProvider, labelResult})

	ProviderRequest = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "skillhub_provider_request_total",
		Help: "Sandbox provider calls by operation and status class (O11Y-002).",
	}, []string{labelProvider, "operation", "class"})
	ProviderRequestDuration = promauto.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "skillhub_provider_request_duration_seconds",
		Help:    "Sandbox provider call latency (O11Y-002).",
		Buckets: fastBuckets,
	}, []string{labelProvider, "operation"})
)

var (
	OrphanScan = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "skillhub_orphan_scan_total",
		Help: "Orphan scan passes per provider by outcome (RUN-007, O11Y-003).",
	}, []string{labelProvider, labelResult})
	OrphanScanFinished = promauto.NewCounter(prometheus.CounterOpts{
		Name: "skillhub_orphan_scan_finished_total",
		Help: "Worker orphan scan attempts returned, including empty-provider scans and errors; this does not indicate success.",
	})

	OrphanSandbox = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "skillhub_orphan_sandbox_total",
		Help: "Sandboxes the orphan scan acted on, by outcome (O11Y-003).",
	}, []string{labelProvider, "action"})

	OrphanPersistent = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_orphan_sandbox_persistent",
		Help: "Leaked sandboxes present for two or more consecutive reconciler rounds (SBX-012).",
	}, []string{labelProvider})
	PersistentOrphanObservationSuccess = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_orphan_observation_success",
		Help: "Whether the latest persistent orphan observation succeeded, by provider.",
	}, []string{labelProvider})

	ObjectsMissing = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_storage_objects_missing",
		Help: "Rows whose stored object has been missing for two or more consecutive reconciler rounds (SEC-006, 04 丙-9).",
	}, []string{"resource_kind"})

	DispatchHalted = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_dispatch_halted",
		Help: "Active dispatch halts at the latest successful observation.",
	}, []string{"target", "source"})
	DispatchHaltObservationSuccess = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "skillhub_dispatch_halt_observation_success",
		Help: "Whether the latest dispatch halt observation succeeded, including an empty halt inventory.",
	}, nil)
)

var (
	TraceEvents = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "skillhub_trace_events_total",
		Help: "Trace events offered to ingestion, by outcome (TRACE-008).",
	}, []string{"source", labelResult})

	TraceMaskedFields = promauto.NewCounter(prometheus.CounterOpts{
		Name: "skillhub_trace_masked_fields_total",
		Help: "Payload values replaced by the redaction placeholder (TRACE-005).",
	})

	TraceIngestLag = promauto.NewHistogram(prometheus.HistogramOpts{
		Name:    "skillhub_trace_ingest_lag_seconds",
		Help:    "Producer timestamp to storage, per event (NFR-004).",
		Buckets: traceBuckets,
	})
	TraceIngestRejected = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "skillhub_trace_ingest_rejected_total",
		Help: "Ingestion requests refused before any event was read (TRACE-008).",
	}, []string{"reason"})
)

func StatusClass(status int) string {
	switch {
	case status == 0:
		return "error"
	case status == http.StatusTooManyRequests:
		return "throttled"
	case status >= http.StatusInternalServerError:
		return "server_error"
	case status >= http.StatusBadRequest:
		return "client_error"
	default:
		return "ok"
	}
}

func ObserveSince(o prometheus.Observer, start time.Time) {
	o.Observe(time.Since(start).Seconds())
}

const metricsReadHeaderTimeout = 5 * time.Second

func Serve(addr string) {
	if addr == "" {
		slog.Info("metrics endpoint disabled (METRICS_ADDR unset)")
		return
	}
	srv := &http.Server{Addr: addr, Handler: listenerRoutes(os.Getenv), ReadHeaderTimeout: metricsReadHeaderTimeout}
	slog.Info("metrics listening", "addr", addr)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {

		slog.Error("metrics listener stopped", "error", err)
	}
}

func listenerRoutes(lookup func(string) string) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("GET /metrics", promhttp.Handler())
	if lookup("METRICS_PROFILING") == "1" {
		mux.HandleFunc("GET /debug/pprof/", pprof.Index)
		mux.HandleFunc("GET /debug/pprof/profile", pprof.Profile)
		mux.HandleFunc("GET /debug/pprof/trace", pprof.Trace)
		slog.Warn("profiling endpoints are open on the metrics listener")
	}
	return mux
}
