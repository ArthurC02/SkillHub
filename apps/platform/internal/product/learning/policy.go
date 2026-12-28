package analytics

import (
	"net/http"
	"time"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/httpx"
)

func feedbackDays(retention time.Duration) int {
	if retention <= 0 {
		return -1
	}
	days := int(retention / day)
	if retention%day != 0 {
		days++
	}
	return days
}

type dataRetentionResponse struct {
	Collecting    bool                  `json:"collecting"`
	RetentionDays int                   `json:"retention_days"`
	Feedback      feedbackDisclosure    `json:"feedback"`
	Events        []analyticsDisclosure `json:"events"`
	Kept          []keptDisclosure      `json:"kept"`
	Note          string                `json:"note"`
}

type DataClass string

const (
	ClassDataset         DataClass = "dataset"
	ClassRunOutput       DataClass = "run_output"
	ClassDownloadPackage DataClass = "download_package"
	ClassTrace           DataClass = "trace"
	ClassAuditEvent      DataClass = "audit_event"
)

func AllDataClasses() []DataClass {
	return []DataClass{ClassDataset, ClassRunOutput, ClassDownloadPackage, ClassTrace, ClassAuditEvent}
}

type keptDisclosure struct {
	Class         DataClass `json:"class"`
	RetentionDays *int      `json:"retention_days"`
}

func (h *Handler) keptClasses() []keptDisclosure {
	kept := make([]keptDisclosure, 0, len(AllDataClasses()))
	for _, class := range AllDataClasses() {
		entry := keptDisclosure{Class: class}
		if days := feedbackDays(h.KeptFor[class]); days >= 0 {
			entry.RetentionDays = &days
		}
		kept = append(kept, entry)
	}
	return kept
}

type feedbackDisclosure struct {
	What              string         `json:"what"`
	Collected         []string       `json:"collected"`
	FreeText          string         `json:"free_text"`
	Kind              []FeedbackKind `json:"kind"`
	PagePath          string         `json:"page_path"`
	RunID             string         `json:"run_id"`
	OnAccountDeletion string         `json:"on_account_deletion"`
	RetentionDays     *int           `json:"retention_days"`
	Note              string         `json:"note,omitempty"`
}

type analyticsDisclosure struct {
	Name        string   `json:"name"`
	When        string   `json:"when"`
	Attributes  []string `json:"attributes"`
	NotRecorded string   `json:"not_recorded"`
}

func retentionDays(retention time.Duration) int {
	days := feedbackDays(retention)
	if days < 0 {
		return 0
	}
	return days
}

func (h *Handler) DataRetention(w http.ResponseWriter, _ *http.Request) {
	feedback := feedbackDisclosure{
		What:              "由已登入的參與者在 POST /feedback 送出的回報（BETA-003/004/005）",
		Collected:         []string{"kind", "message", "page_path", "run_id", "build_id", "workspace_id", "user_id"},
		FreeText:          "message 是參與者自己寫的自由文字，最多 2000 字，不遮罩、不摘要、不截斷。page_path（最多 512 字元，只收路由、不收查詢字串）與 build_id（最多 64 字元）由網頁自動帶上，但伺服器只檢查格式與長度，所以同樣可能存下任意文字，帳號刪除後也一樣保留",
		Kind:              AllFeedbackKinds(),
		PagePath:          "他當時所在的路由，從不是完整網址：查詢字串可能帶個資，這個管道不收",
		RunID:             "他當時看的 Run（若有），而且只在確認是他自己的 Run 之後",
		OnAccountDeletion: "去識別而不是刪除：workspace_id 與 user_id 設為 NULL，文字保留（範圍複審建立在人們說了什麼之上，帳號刪除不能悄悄撤回已被計入的回報）",
	}
	if days := feedbackDays(h.FeedbackRetention); days >= 0 {
		feedback.RetentionDays = &days
	} else {
		feedback.Note = "這個部署沒有設定回報的保存期限（FEEDBACK_RETENTION 未設），所以這些回報會一直保留，直到設定期限並執行 maintenance purge-feedback"
	}

	retention := time.Duration(0)
	if h.Svc != nil {
		retention = h.Svc.Retention
	}
	httpx.WriteJSON(w, http.StatusOK, dataRetentionResponse{
		Collecting:    h.Svc.Enabled(),
		RetentionDays: retentionDays(retention),
		Feedback:      feedback,
		Kept:          h.keptClasses(),
		Events: []analyticsDisclosure{
			{
				Name:        EventSearchPerformed,
				When:        "送出一次搜尋時",
				Attributes:  []string{"query_length", "query_language", "result_count", "has_results", "filters_applied"},
				NotRecorded: "查詢內容一個字都沒有記；query_language 是書寫系統的分桶（han／latin／mixed／other），不是語系設定",
			},
			{
				Name:        EventSkillDetailViewed,
				When:        "開啟一個 Skill 的頁面時",
				Attributes:  []string{"skill_id"},
				NotRecorded: "你是怎麼到這一頁的——從搜尋結果來還是直接開連結，以及它在那份結果裡排第幾。這兩欄在 migration 0040 之前存在、之後刪除（04 丙-59），現在沒有任何地方記它們",
			},
			{
				Name:        EventSessionStarted,
				When:        "瀏覽器回傳分析 cookie 後，依 UTC 日期記錄當日造訪起點；並行請求可能重複，不等於人數",
				Attributes:  []string{},
				NotRecorded: "沒有專屬欄位，workspace_id 固定為 null；session_id 是獨立的隨機 cookie 值，不是登入憑證或其雜湊。保留作封測阻斷分析的預備資料，目前沒有自動讀取報表，也沒有與回報串接；不參與留存計算，不代表成功完成任務",
			},

			{
				Name:        EventDownloadStarted,
				When:        "要求下載時",
				Attributes:  []string{"artifact_id"},
				NotRecorded: "檔案實際上有沒有送出去；那件事記在 download_records，那是領域事實，而兩者分開正是這個事件存在的理由",
			},
		},

		Note: "這四個事件就是分析資料類別的全部——上面的 `feedback` 區塊是這個部署收集的另一個類別。" +
			"每一列另外都帶著四個事件共同固定的五個欄位：event_id、" +
			"event_name、occurred_at、session_id 與 workspace_id，加在上面列出的屬性之外。" +
			"session_id 就是 sh_analytics 這個 cookie 的值：它把同一個訪客的搜尋與頁面瀏覽" +
			"串成一趟旅程，保存期限同上。workspace_id 在那個訪客登入之前是 null，而且兩者" +
			"永遠不會反向對接。這張表裡沒有任何自由文字欄位——不是「遮罩過的自由文字」，" +
			"是一個都沒有——所以 schema 沒有宣告的屬性由寫入端丟棄，不會被儲存。" +
			"在部署設定保存期限之前，包括 cookie 在內什麼都不會收集。",
	})
}
