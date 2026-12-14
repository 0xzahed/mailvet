package api

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"verimail/server/internal/verify"
)

type stubZone struct {
	mx    []verify.MXRecord
	hosts []string
}

// stubResolver answers MX for every domain it knows about.
type stubResolver struct {
	zones map[string]stubZone
	fail  bool
}

func stubError(code string, notFound bool) error {
	return &net.DNSError{Err: code, Name: "stub", IsNotFound: notFound}
}

func (s stubResolver) zone(domain string) (stubZone, error) {
	if s.fail {
		return stubZone{}, stubError("ESERVFAIL", false)
	}
	zone, ok := s.zones[domain]
	if !ok {
		return stubZone{}, stubError("ENOTFOUND", true)
	}
	return zone, nil
}

func (s stubResolver) LookupMX(_ context.Context, domain string) ([]verify.MXRecord, error) {
	zone, err := s.zone(domain)
	if err != nil {
		return nil, err
	}
	return zone.mx, nil
}

func (s stubResolver) LookupHost(_ context.Context, domain string) ([]string, error) {
	zone, err := s.zone(domain)
	if err != nil {
		return nil, err
	}
	return zone.hosts, nil
}

func newTestHandler(t *testing.T, resolver verify.Resolver) http.Handler {
	t.Helper()
	return NewHandler(Config{
		Version:          "test",
		Resolver:         resolver,
		Timeout:          50 * time.Millisecond,
		MaxEmails:        100,
		MaxCSVRows:       500,
		RatePerMinute:    0,
		DisableRateLimit: true,
	})
}

func mxResolver() stubResolver {
	return stubResolver{zones: map[string]stubZone{
		"acme.io":   {mx: []verify.MXRecord{{Priority: 10, Exchange: "mx.acme.io"}}},
		"gmail.com": {mx: []verify.MXRecord{{Priority: 5, Exchange: "gmail-smtp-in.l.google.com"}}},
	}}
}

func do(t *testing.T, handler http.Handler, method, path, contentType, body string) *httptest.ResponseRecorder {
	t.Helper()
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	if contentType != "" {
		request.Header.Set("Content-Type", contentType)
	}
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	return recorder
}

func decode[T any](t *testing.T, recorder *httptest.ResponseRecorder) T {
	t.Helper()
	var payload T
	if err := json.Unmarshal(recorder.Body.Bytes(), &payload); err != nil {
		t.Fatalf("bad JSON: %v (%s)", err, recorder.Body.String())
	}
	return payload
}

func TestHealth(t *testing.T) {
	handler := newTestHandler(t, mxResolver())
	recorder := do(t, handler, http.MethodGet, "/api/health", "", "")

	if recorder.Code != http.StatusOK {
		t.Fatalf("status %d", recorder.Code)
	}
	body := decode[struct {
		OK                bool `json:"ok"`
		SMTP              bool `json:"smtp"`
		DisposableDomains int  `json:"disposableDomains"`
	}](t, recorder)

	if !body.OK {
		t.Fatal("health must report ok")
	}
	if body.SMTP {
		t.Fatal("SMTP must be reported as disabled")
	}
	if body.DisposableDomains < 1000 {
		t.Fatalf("disposable list looks broken: %d", body.DisposableDomains)
	}
}

func TestMeta(t *testing.T) {
	handler := newTestHandler(t, mxResolver())
	recorder := do(t, handler, http.MethodGet, "/api/meta", "", "")
	body := decode[struct {
		Providers []string `json:"providers"`
	}](t, recorder)

	if len(body.Providers) != 9 {
		t.Fatalf("expected 9 providers, got %d", len(body.Providers))
	}
}

func TestVerifyBatch(t *testing.T) {
	handler := newTestHandler(t, mxResolver())
	recorder := do(t, handler, http.MethodPost, "/api/verify", "application/json",
		`{"emails":["abu@acme.io","info@acme.io","nope"]}`)

	if recorder.Code != http.StatusOK {
		t.Fatalf("status %d: %s", recorder.Code, recorder.Body.String())
	}
	body := decode[verifyResponse](t, recorder)

	if len(body.Results) != 3 {
		t.Fatalf("expected 3 results, got %d", len(body.Results))
	}
	if body.Results[0].Status != verify.StatusLikelyValid {
		t.Fatalf("got %s", body.Results[0].Status)
	}
	if body.Results[1].Status != verify.StatusRisky {
		t.Fatalf("got %s", body.Results[1].Status)
	}
	if body.Results[2].Status != verify.StatusInvalid {
		t.Fatalf("got %s", body.Results[2].Status)
	}
	if body.Summary.LikelyValid != 1 || body.Summary.Risky != 1 || body.Summary.Invalid != 1 {
		t.Fatalf("bad summary: %+v", body.Summary)
	}
}

func TestVerifyKeepsProviderAndFreeFlag(t *testing.T) {
	handler := newTestHandler(t, mxResolver())
	recorder := do(t, handler, http.MethodPost, "/api/verify", "application/json",
		`{"emails":["abu@gmail.com"]}`)
	body := decode[verifyResponse](t, recorder)

	if body.Results[0].Checks.Provider != "google" {
		t.Fatalf("provider = %q", body.Results[0].Checks.Provider)
	}
	if !body.Results[0].Checks.FreeProvider {
		t.Fatal("gmail.com must be flagged as a free provider")
	}
}

func TestVerifyOffline(t *testing.T) {
	handler := newTestHandler(t, mxResolver())
	recorder := do(t, handler, http.MethodPost, "/api/verify", "application/json",
		`{"emails":["abu@acme.io"],"checkDns":false}`)
	body := decode[verifyResponse](t, recorder)

	if body.Results[0].Checks.MX != nil {
		t.Fatal("mx must be absent when checkDns is false")
	}
}

func TestVerifyValidation(t *testing.T) {
	handler := newTestHandler(t, mxResolver())

	if code := do(t, handler, http.MethodPost, "/api/verify", "application/json", `{"emails":[]}`).Code; code != http.StatusBadRequest {
		t.Fatalf("empty batch: status %d", code)
	}
	if code := do(t, handler, http.MethodPost, "/api/verify", "application/json", `not json`).Code; code != http.StatusBadRequest {
		t.Fatalf("bad JSON: status %d", code)
	}

	tooMany := make([]string, 101)
	for i := range tooMany {
		tooMany[i] = `"a@acme.io"`
	}
	body := `{"emails":[` + strings.Join(tooMany, ",") + `]}`
	if code := do(t, handler, http.MethodPost, "/api/verify", "application/json", body).Code; code != http.StatusRequestEntityTooLarge {
		t.Fatalf("too many: status %d", code)
	}
}

func TestDNSFailureIsUnknown(t *testing.T) {
	handler := newTestHandler(t, stubResolver{fail: true})
	recorder := do(t, handler, http.MethodPost, "/api/verify", "application/json",
		`{"emails":["abu@acme.io"]}`)
	body := decode[verifyResponse](t, recorder)

	if body.Results[0].Status != verify.StatusUnknown {
		t.Fatalf("got %s, want unknown", body.Results[0].Status)
	}
}

func TestVerifyCSVAsText(t *testing.T) {
	handler := newTestHandler(t, mxResolver())
	recorder := do(t, handler, http.MethodPost, "/api/verify/csv", "text/csv",
		"name,email\nAbu,abu@acme.io\nBot,info@acme.io\n")

	if recorder.Code != http.StatusOK {
		t.Fatalf("status %d: %s", recorder.Code, recorder.Body.String())
	}
	body := decode[csvResponse](t, recorder)

	if body.Column != "email" {
		t.Fatalf("column = %q", body.Column)
	}
	if body.Rows != 2 {
		t.Fatalf("rows = %d", body.Rows)
	}
	lines := strings.Split(strings.TrimSpace(body.CSV), "\n")
	if lines[0] != "name,email,verimail_status,verimail_reasons,verimail_normalized,verimail_suggestion" {
		t.Fatalf("header = %q", lines[0])
	}
	if !strings.Contains(lines[1], "likely_valid") {
		t.Fatalf("row = %q", lines[1])
	}
	if !strings.Contains(lines[2], "role_account") {
		t.Fatalf("row = %q", lines[2])
	}
}

func TestVerifyCSVAsJSON(t *testing.T) {
	handler := newTestHandler(t, mxResolver())
	recorder := do(t, handler, http.MethodPost, "/api/verify/csv", "application/json",
		`{"csv":"email\nabu@acme.io\n"}`)

	if recorder.Code != http.StatusOK {
		t.Fatalf("status %d: %s", recorder.Code, recorder.Body.String())
	}
	body := decode[csvResponse](t, recorder)
	if body.Results[0].Status != verify.StatusLikelyValid {
		t.Fatalf("got %s", body.Results[0].Status)
	}
}

func TestVerifyCSVErrors(t *testing.T) {
	handler := newTestHandler(t, mxResolver())

	if code := do(t, handler, http.MethodPost, "/api/verify/csv", "text/csv", "").Code; code != http.StatusBadRequest {
		t.Fatalf("empty csv: status %d", code)
	}
	if code := do(t, handler, http.MethodPost, "/api/verify/csv", "text/csv", "name,age\nAbu,30\n").Code; code != http.StatusBadRequest {
		t.Fatalf("no column: status %d", code)
	}

	rows := []string{"email"}
	for i := 0; i < 501; i++ {
		rows = append(rows, "abu@acme.io")
	}
	if code := do(t, handler, http.MethodPost, "/api/verify/csv", "text/csv", strings.Join(rows, "\n")).Code; code != http.StatusRequestEntityTooLarge {
		t.Fatalf("too many rows: status %d", code)
	}
}

func TestRateLimit(t *testing.T) {
	handler := NewHandler(Config{
		Version:       "test",
		Resolver:      mxResolver(),
		Timeout:       50 * time.Millisecond,
		MaxEmails:     100,
		MaxCSVRows:    500,
		RatePerMinute: 1,
	})

	first := do(t, handler, http.MethodPost, "/api/verify", "application/json", `{"emails":["a@acme.io"]}`)
	if first.Code != http.StatusOK {
		t.Fatalf("first request: status %d", first.Code)
	}
	second := do(t, handler, http.MethodPost, "/api/verify", "application/json", `{"emails":["a@acme.io"]}`)
	if second.Code != http.StatusTooManyRequests {
		t.Fatalf("second request: status %d, want 429", second.Code)
	}
}

func TestNotFound(t *testing.T) {
	handler := newTestHandler(t, mxResolver())
	if code := do(t, handler, http.MethodGet, "/api/nope", "", "").Code; code != http.StatusNotFound {
		t.Fatalf("status %d", code)
	}
}

func TestClientKeyTrustProxy(t *testing.T) {
	request := httptest.NewRequest(http.MethodPost, "/api/verify", nil)
	request.RemoteAddr = "10.0.0.9:5555"
	request.Header.Set("X-Real-IP", "203.0.113.7")

	if got := clientKey(request, false); got != "10.0.0.9" {
		t.Fatalf("without TRUST_PROXY: got %q", got)
	}
	if got := clientKey(request, true); got != "203.0.113.7" {
		t.Fatalf("with TRUST_PROXY: got %q", got)
	}

	request.Header.Set("X-Real-IP", "not-an-ip")
	if got := clientKey(request, true); got != "10.0.0.9" {
		t.Fatalf("invalid header must fall back to the peer: %q", got)
	}
}

func TestRateLimitKeysOnForwardedIP(t *testing.T) {
	handler := NewHandler(Config{
		Version:       "test",
		Resolver:      mxResolver(),
		Timeout:       50 * time.Millisecond,
		MaxEmails:     100,
		MaxCSVRows:    500,
		RatePerMinute: 1,
		TrustProxy:    true,
	})

	call := func(ip string) int {
		request := httptest.NewRequest(http.MethodPost, "/api/verify", strings.NewReader(`{"emails":["a@acme.io"]}`))
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("X-Real-IP", ip)
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		return recorder.Code
	}

	if code := call("198.51.100.1"); code != http.StatusOK {
		t.Fatalf("first visitor: %d", code)
	}
	if code := call("198.51.100.1"); code != http.StatusTooManyRequests {
		t.Fatalf("same visitor should be limited: %d", code)
	}
	if code := call("198.51.100.2"); code != http.StatusOK {
		t.Fatalf("a different visitor must get its own bucket: %d", code)
	}
}
