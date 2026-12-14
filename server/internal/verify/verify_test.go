package verify

import (
	"context"
	"testing"
	"time"
)

func testOptions(resolver Resolver) Options {
	opts := DefaultOptions()
	opts.Resolver = resolver
	opts.Timeout = 50 * time.Millisecond
	return opts
}

func TestMXLookup(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{"acme.io": mxZone("mx.acme.io")})
	result := VerifyOne(context.Background(), "abu@acme.io", testOptions(resolver))

	if result.Status != StatusLikelyValid {
		t.Fatalf("got %s, want likely_valid", result.Status)
	}
	if result.Checks.MX == nil || !result.Checks.MX.Found || result.Checks.MX.Implicit {
		t.Fatalf("unexpected mx check: %+v", result.Checks.MX)
	}
}

func TestImplicitMXFallback(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{"acme.io": hostZone("93.184.216.34")})
	result := VerifyOne(context.Background(), "abu@acme.io", testOptions(resolver))

	if result.Status != StatusLikelyValid {
		t.Fatalf("got %s, want likely_valid", result.Status)
	}
	if result.Checks.MX == nil || !result.Checks.MX.Implicit {
		t.Fatalf("expected implicit MX, got %+v", result.Checks.MX)
	}
}

func TestNoMailServer(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{"acme.io": {}})
	result := VerifyOne(context.Background(), "abu@acme.io", testOptions(resolver))

	if result.Status != StatusInvalid {
		t.Fatalf("got %s, want invalid", result.Status)
	}
	if !hasReason(result, ReasonNoMailServer) {
		t.Fatalf("missing no_mail_server: %v", result.Reasons)
	}
}

func TestNXDomain(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{})
	result := VerifyOne(context.Background(), "abu@nope.tld", testOptions(resolver))

	if result.Status != StatusInvalid || !hasReason(result, ReasonNoMailServer) {
		t.Fatalf("got %s %v", result.Status, result.Reasons)
	}
}

func TestNullMX(t *testing.T) {
	for name, exchange := range map[string]string{"dot": ".", "empty": ""} {
		t.Run(name, func(t *testing.T) {
			resolver := newFakeResolver(map[string]zone{
				"nullmx.test": {mx: []MXRecord{{Priority: 0, Exchange: exchange}}, mxSet: true},
			})
			result := VerifyOne(context.Background(), "abu@nullmx.test", testOptions(resolver))

			if result.Status != StatusInvalid || !hasReason(result, ReasonNullMX) {
				t.Fatalf("got %s %v", result.Status, result.Reasons)
			}
			if result.Checks.MX == nil || !result.Checks.MX.NullMX {
				t.Fatalf("expected nullMx flag: %+v", result.Checks.MX)
			}
		})
	}
}

func TestNullMXWithRealRecord(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{
		"acme.io": {mx: []MXRecord{{Priority: 0, Exchange: "."}, {Priority: 10, Exchange: "mx.acme.io"}}, mxSet: true},
	})
	result := VerifyOne(context.Background(), "abu@acme.io", testOptions(resolver))

	if result.Status != StatusLikelyValid {
		t.Fatalf("got %s, want likely_valid", result.Status)
	}
	if hasReason(result, ReasonNullMX) {
		t.Fatal("null MX must be ignored when a real MX exists")
	}
}

func TestDNSErrorIsUnknown(t *testing.T) {
	result := VerifyOne(context.Background(), "abu@acme.io", testOptions(&deadResolver{}))

	if result.Status != StatusUnknown {
		t.Fatalf("got %s, want unknown", result.Status)
	}
	if len(result.Reasons) != 1 || result.Reasons[0] != ReasonDNSError {
		t.Fatalf("unexpected reasons: %v", result.Reasons)
	}
}

func TestTimeoutIsUnknown(t *testing.T) {
	opts := DefaultOptions()
	opts.Resolver = hangingResolver{}
	opts.Timeout = 10 * time.Millisecond

	result := VerifyOne(context.Background(), "abu@acme.io", opts)
	if result.Status != StatusUnknown {
		t.Fatalf("got %s, want unknown", result.Status)
	}
}

func TestSyntaxStillInvalidWhenDNSIsDown(t *testing.T) {
	result := VerifyOne(context.Background(), "not-an-address", testOptions(&deadResolver{}))
	if result.Status != StatusInvalid || !hasReason(result, ReasonInvalidSyntax) {
		t.Fatalf("got %s %v", result.Status, result.Reasons)
	}
}

func TestHealthCheckMarksBatchUnknown(t *testing.T) {
	resolver := &deadResolver{}
	opts := DefaultOptions()
	opts.Resolver = resolver
	opts.Timeout = 50 * time.Millisecond
	health := true
	opts.HealthCheck = &health

	results := Verify(context.Background(), []string{"a@acme.io", "b@example.com"}, opts)
	for _, result := range results {
		if result.Status != StatusUnknown {
			t.Fatalf("got %s, want unknown", result.Status)
		}
	}
	if len(resolver.calls) != 1 || resolver.calls[0] != HealthProbeDomain {
		t.Fatalf("expected a single probe, got %v", resolver.calls)
	}
}

func TestHealthCheckRunsNormallyWhenHealthy(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{
		HealthProbeDomain: mxZone("aspmx.l.google.com"),
		"acme.io":         mxZone("mx.acme.io"),
	})
	opts := testOptions(resolver)
	health := true
	opts.HealthCheck = &health

	results := Verify(context.Background(), []string{"a@acme.io"}, opts)
	if results[0].Status != StatusLikelyValid {
		t.Fatalf("got %s", results[0].Status)
	}
}

func TestDomainLookedUpOnce(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{"acme.io": mxZone("mx.acme.io")})
	Verify(context.Background(), []string{"a@acme.io", "b@acme.io", "c@acme.io"}, testOptions(resolver))

	calls := resolver.snapshotCalls()
	if len(calls) != 1 || calls[0] != "MX acme.io" {
		t.Fatalf("expected one lookup, got %v", calls)
	}
}

func TestBatchOrderPreserved(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{
		"a.com": mxZone("mx.a.com"),
		"b.com": mxZone("mx.b.com"),
	})
	emails := []string{"x@b.com", "x@a.com"}
	results := Verify(context.Background(), emails, testOptions(resolver))

	if results[0].Email != "x@b.com" || results[1].Email != "x@a.com" {
		t.Fatalf("order broken: %v", []string{results[0].Email, results[1].Email})
	}
}

func TestConcurrencyLimit(t *testing.T) {
	zones := map[string]zone{}
	emails := make([]string, 0, 20)
	for i := 0; i < 20; i++ {
		domain := "d" + string(rune('a'+i)) + ".test"
		zones[domain] = mxZone("mx." + domain)
		emails = append(emails, "x@"+domain)
	}
	resolver := newFakeResolver(zones)
	opts := testOptions(resolver)
	opts.Concurrency = 3

	Verify(context.Background(), emails, opts)
	if peak := resolver.peakInFlight(); peak > 3 {
		t.Fatalf("peak %d exceeded concurrency 3", peak)
	}
}

func TestEmptyBatch(t *testing.T) {
	if results := Verify(context.Background(), nil, DefaultOptions()); len(results) != 0 {
		t.Fatalf("expected no results, got %d", len(results))
	}
}

func hasReason(result Result, reason Reason) bool {
	for _, candidate := range result.Reasons {
		if candidate == reason {
			return true
		}
	}
	return false
}

func TestBatchDeadline(t *testing.T) {
	opts := DefaultOptions()
	opts.Resolver = hangingResolver{}
	opts.Timeout = 5 * time.Second
	opts.Deadline = 50 * time.Millisecond

	started := time.Now()
	results := Verify(context.Background(), []string{"a@acme.io", "b@example.com", "c@third.test"}, opts)
	if elapsed := time.Since(started); elapsed > 2*time.Second {
		t.Fatalf("batch took %s; the deadline did not apply", elapsed)
	}

	for _, result := range results {
		if result.Status != StatusUnknown {
			t.Fatalf("got %s, want unknown", result.Status)
		}
		if result.Checks.MX == nil || result.Checks.MX.Error != "deadline_exceeded" {
			t.Fatalf("unexpected mx check: %+v", result.Checks.MX)
		}
	}
}

func TestCustomProbeDomain(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{
		"probe.test": mxZone("mx.probe.test"),
		"acme.io":    mxZone("mx.acme.io"),
	})
	opts := testOptions(resolver)
	health := true
	opts.HealthCheck = &health
	opts.ProbeDomain = "probe.test"

	results := Verify(context.Background(), []string{"a@acme.io"}, opts)
	if results[0].Status != StatusLikelyValid {
		t.Fatalf("got %s", results[0].Status)
	}
	calls := resolver.snapshotCalls()
	if len(calls) == 0 || calls[0] != "MX probe.test" {
		t.Fatalf("expected the custom probe first, got %v", calls)
	}
}
