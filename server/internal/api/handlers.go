package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"verimail/server/internal/verify"
)

func (s *server) handleNotFound(w http.ResponseWriter, r *http.Request) {
	writeError(w, http.StatusNotFound, "not found")
}

func (s *server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":                true,
		"version":           s.cfg.Version,
		"smtp":              false,
		"disposableDomains": verify.DisposableDomainCount(),
		"limits": map[string]int{
			"maxEmails":  s.cfg.MaxEmails,
			"maxCsvRows": s.cfg.MaxCSVRows,
		},
	})
}

func (s *server) handleMeta(w http.ResponseWriter, r *http.Request) {
	providers := make([]string, 0, len(verify.MailProviders))
	for _, provider := range verify.MailProviders {
		providers = append(providers, provider.Name)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"providers":     providers,
		"freeProviders": verify.FreeProviderCount(),
		"roleAccounts":  len(verify.RoleAccounts),
		"statuses":      []string{"invalid", "risky", "unknown", "likely_valid"},
		"reasons": []string{
			"invalid_syntax", "no_mail_server", "null_mx", "dns_error",
			"disposable", "role_account", "possible_typo", "new_domain",
		},
		"domainAge": map[string]any{
			"enabledByDefault": s.cfg.CheckDomainAge,
			"newDomainDays":    verify.NewDomainDays,
		},
		"limits": map[string]int{
			"maxEmails":     s.cfg.MaxEmails,
			"maxCsvRows":    s.cfg.MaxCSVRows,
			"concurrency":   verify.DefaultConcurrency,
			"timeoutMs":     int(s.cfg.Timeout / time.Millisecond),
			"rateLimitPerM": s.cfg.RatePerMinute,
		},
		"accuracy": "likely_valid means every offline and DNS check passed. It does not prove the mailbox exists: only SMTP can test that.",
	})
}

type verifyRequest struct {
	Emails         []string `json:"emails"`
	CheckDNS       *bool    `json:"checkDns"`
	CheckDomainAge *bool    `json:"checkDomainAge"`
}

type verifyResponse struct {
	Summary    verify.Summary  `json:"summary"`
	Results    []verify.Result `json:"results"`
	DurationMs int64           `json:"durationMs"`
}

func (s *server) handleVerify(w http.ResponseWriter, r *http.Request) {
	var request verifyRequest
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&request); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}

	emails := make([]string, 0, len(request.Emails))
	for _, email := range request.Emails {
		email = strings.TrimSpace(email)
		if email != "" {
			emails = append(emails, email)
		}
	}
	if len(emails) == 0 {
		writeError(w, http.StatusBadRequest, "pass a non-empty `emails` array")
		return
	}
	if len(emails) > s.cfg.MaxEmails {
		writeError(w, http.StatusRequestEntityTooLarge, "too many addresses; the limit is "+strconv.Itoa(s.cfg.MaxEmails))
		return
	}

	started := time.Now()
	results := verify.Verify(r.Context(), emails, s.options(checkDNSEnabled(request.CheckDNS), request.CheckDomainAge))
	writeJSON(w, http.StatusOK, verifyResponse{
		Summary:    verify.Summarize(results),
		Results:    results,
		DurationMs: time.Since(started).Milliseconds(),
	})
}

func checkDNSEnabled(flag *bool) bool {
	if flag == nil {
		return true
	}
	return *flag
}

var (
	errEmptyCSV      = errors.New("the CSV is empty")
	errNoEmailColumn = errors.New("no email column found")
	errTooManyRows   = errors.New("too many rows")
)

func (s *server) handleVerifyCSV(w http.ResponseWriter, r *http.Request) {
	mediaType := strings.ToLower(strings.TrimSpace(strings.Split(r.Header.Get("Content-Type"), ";")[0]))

	var (
		text     string
		checkDNS = true
		checkAge *bool
		column   string
	)

	switch mediaType {
	case "text/csv", "text/plain", "application/csv":
		body, err := io.ReadAll(r.Body)
		if err != nil {
			writeError(w, http.StatusBadRequest, "could not read the CSV body")
			return
		}
		text = string(body)
	default:
		var request struct {
			CSV            string `json:"csv"`
			CheckDNS       *bool  `json:"checkDns"`
			CheckDomainAge *bool  `json:"checkDomainAge"`
			Column         string `json:"column"`
		}
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&request); err != nil {
			writeError(w, http.StatusBadRequest, "invalid JSON body")
			return
		}
		text = request.CSV
		checkDNS = checkDNSEnabled(request.CheckDNS)
		checkAge = request.CheckDomainAge
		column = request.Column
	}

	response, err := s.verifyCSV(r, text, s.options(checkDNS, checkAge), column)
	if err != nil {
		switch {
		case errors.Is(err, errEmptyCSV), errors.Is(err, errNoEmailColumn):
			writeError(w, http.StatusBadRequest, err.Error())
		case errors.Is(err, errTooManyRows):
			writeError(w, http.StatusRequestEntityTooLarge, "too many rows; the limit is "+strconv.Itoa(s.cfg.MaxCSVRows))
		default:
			writeError(w, http.StatusBadRequest, err.Error())
		}
		return
	}
	writeJSON(w, http.StatusOK, response)
}
