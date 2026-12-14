package api

import (
	"context"
	"net/http"
	"testing"
	"time"

	"verimail/server/internal/verify"
)

func ageHandler(t *testing.T, defaultOn bool, calls *int) http.Handler {
	t.Helper()
	return NewHandler(Config{
		Version:          "test",
		Resolver:         mxResolver(),
		Timeout:          50 * time.Millisecond,
		DisableRateLimit: true,
		CheckDomainAge:   defaultOn,
		RegistrationLookup: func(context.Context, string) (time.Time, bool) {
			*calls++
			return time.Now().Add(-5 * 24 * time.Hour), true
		},
	})
}

func TestVerifyDomainAgeFlag(t *testing.T) {
	calls := 0
	handler := ageHandler(t, false, &calls)

	off := decode[verifyResponse](t, do(t, handler, http.MethodPost, "/api/verify", "application/json",
		`{"emails":["abu@acme.io"]}`))
	if calls != 0 || off.Results[0].Status != verify.StatusLikelyValid {
		t.Fatalf("default off: calls %d status %s", calls, off.Results[0].Status)
	}

	on := decode[verifyResponse](t, do(t, handler, http.MethodPost, "/api/verify", "application/json",
		`{"emails":["abu@acme.io"],"checkDomainAge":true}`))
	if calls != 1 || on.Results[0].Status != verify.StatusRisky || on.Results[0].Reasons[0] != verify.ReasonNewDomain {
		t.Fatalf("on: calls %d result %+v", calls, on.Results[0])
	}
}

func TestDomainAgeDefaultFromConfigAndCSV(t *testing.T) {
	calls := 0
	handler := ageHandler(t, true, &calls)

	body := decode[csvResponse](t, do(t, handler, http.MethodPost, "/api/verify/csv", "application/json",
		`{"csv":"email\nabu@acme.io\n"}`))
	if calls != 1 || body.Results[0].Status != verify.StatusRisky {
		t.Fatalf("csv default on: calls %d status %s", calls, body.Results[0].Status)
	}

	off := decode[csvResponse](t, do(t, handler, http.MethodPost, "/api/verify/csv", "application/json",
		`{"csv":"email\nabu@acme.io\n","checkDomainAge":false}`))
	if calls != 1 || off.Results[0].Status != verify.StatusLikelyValid {
		t.Fatalf("csv override off: calls %d status %s", calls, off.Results[0].Status)
	}
}

func TestVerifyCSVRejectsUnknownJSONFields(t *testing.T) {
	handler := newTestHandler(t, mxResolver())
	recorder := do(t, handler, http.MethodPost, "/api/verify/csv", "application/json",
		`{"csv":"email\nabu@acme.io\n","chekDns":false}`)
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("status %d", recorder.Code)
	}
}
