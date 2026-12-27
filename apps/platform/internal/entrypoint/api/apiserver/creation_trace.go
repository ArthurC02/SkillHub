package apiserver

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/creation"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/httpx"
)

func (h *creationHandler) Trace(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	ws, ok := h.scope(w, r)
	if !ok {
		return
	}
	id, err := creation.ParseID(r.PathValue("session_id"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "創作識別碼格式不正確。")
		return
	}
	after, err := creationTraceCursor(r)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "請使用有效的創作紀錄游標。")
		return
	}
	page, err := creation.ReadTrace(r.Context(), h.Svc.Pool, ws, id, after)
	switch {
	case errors.Is(err, creation.ErrNotFound):
		h.creationError(w, err)
	case errors.Is(err, creation.ErrInvalidCommand):
		httpx.WriteError(w, http.StatusBadRequest, "請使用有效的創作紀錄游標。")
	case err != nil:
		httpx.WriteError(w, http.StatusInternalServerError, "創作步驟紀錄目前無法讀取，請稍後再試。")
	default:
		if h.Credit == nil {
			httpx.WriteError(w, http.StatusInternalServerError, "創作步驟紀錄目前無法讀取，請稍後再試。")
			return
		}
		out, err := publicCreationTrace(page, h.Credit.CreditsForUSD)
		if err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "創作步驟紀錄目前無法讀取，請稍後再試。")
			return
		}
		httpx.WriteJSON(w, http.StatusOK, out)
	}
}

type publicTraceModel struct {
	creation.TraceModelCall
	CostUSD     *withheld `json:"cost_usd,omitempty"`
	CostCredits *int64    `json:"cost_credits"`
}

type publicTraceDetails struct {
	creation.TraceDetails
	KnownCostUSD     *withheld         `json:"known_cost_usd,omitempty"`
	KnownCostCredits *int64            `json:"known_cost_credits"`
	Model            *publicTraceModel `json:"model,omitempty"`
}

type publicTraceEvent struct {
	creation.TraceEvent
	Details *publicTraceDetails `json:"details,omitempty"`
}

type publicTracePage struct {
	creation.TracePage
	Events []publicTraceEvent `json:"events"`
}

func publicCreationTrace(page creation.TracePage, convert func(float64) (int64, bool)) (publicTracePage, error) {
	out := publicTracePage{TracePage: page, Events: make([]publicTraceEvent, 0, len(page.Events))}
	for _, event := range page.Events {
		item := publicTraceEvent{TraceEvent: event}
		if detail := event.Details; detail != nil {
			known, err := traceCredits(detail.KnownCostUSD, convert)
			if err != nil {
				return publicTracePage{}, err
			}
			item.Details = &publicTraceDetails{TraceDetails: *detail, KnownCostCredits: known}
			if model := detail.Model; model != nil {
				cost, err := traceCredits(model.CostUSD, convert)
				if err != nil {
					return publicTracePage{}, err
				}
				item.Details.Model = &publicTraceModel{TraceModelCall: *model, CostCredits: cost}
			}
		}
		out.Events = append(out.Events, item)
	}
	return out, nil
}

func traceCredits(usd *float64, convert func(float64) (int64, bool)) (*int64, error) {
	if usd == nil {
		return nil, nil
	}
	if *usd == 0 {
		return new(int64), nil
	}
	credits, ok := convert(*usd)
	if !ok {
		return nil, errNoCreditRate
	}
	return &credits, nil
}

func creationTraceCursor(r *http.Request) (int64, error) {
	values, present := r.URL.Query()["after"]
	if !present {
		return 0, nil
	}
	if len(values) != 1 || values[0] == "" {
		return 0, creation.ErrInvalidCommand
	}
	return strconv.ParseInt(values[0], 10, 64)
}
