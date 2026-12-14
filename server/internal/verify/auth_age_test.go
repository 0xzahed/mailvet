package verify

import (
	"context"
	"reflect"
	"sort"
	"sync"
	"testing"
	"time"
)

func withTXT(z zone, records ...string) zone {
	z.txt = records
	return z
}

func boolValue(p *bool) string {
	if p == nil {
		return "nil"
	}
	if *p {
		return "true"
	}
	return "false"
}

func TestSPFAndDMARCPresent(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{
		"acme.io":        withTXT(mxZone("mx.acme.io"), "google-site-verification=x", "v=spf1 include:_spf.google.com ~all"),
		"_dmarc.acme.io": withTXT(zone{}, "v=DMARC1; p=reject"),
	})
	result := VerifyOne(context.Background(), "abu@acme.io", Options{CheckDNS: true, Resolver: resolver})
	if boolValue(result.Checks.SPF) != "true" || boolValue(result.Checks.DMARC) != "true" {
		t.Fatalf("spf=%s dmarc=%s", boolValue(result.Checks.SPF), boolValue(result.Checks.DMARC))
	}
	if result.Status != StatusLikelyValid {
		t.Fatalf("status %s", result.Status)
	}
}

func TestSPFAndDMARCAbsentDoesNotChangeVerdict(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{"acme.io": withTXT(mxZone("mx.acme.io"), "other")})
	result := VerifyOne(context.Background(), "abu@acme.io", Options{CheckDNS: true, Resolver: resolver})
	if boolValue(result.Checks.SPF) != "false" || boolValue(result.Checks.DMARC) != "false" {
		t.Fatalf("spf=%s dmarc=%s", boolValue(result.Checks.SPF), boolValue(result.Checks.DMARC))
	}
	if result.Status != StatusLikelyValid || len(result.Reasons) != 0 {
		t.Fatalf("status %s reasons %v", result.Status, result.Reasons)
	}
}

func TestTXTFailureLeavesFieldUnknown(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{
		"acme.io":        mxZone("mx.acme.io"),
		"_dmarc.acme.io": {err: "ESERVFAIL"},
	})
	result := VerifyOne(context.Background(), "abu@acme.io", Options{CheckDNS: true, Resolver: resolver})
	if boolValue(result.Checks.SPF) != "false" || result.Checks.DMARC != nil {
		t.Fatalf("spf=%s dmarc=%s", boolValue(result.Checks.SPF), boolValue(result.Checks.DMARC))
	}
}

func TestLookAlikeAuthRecordsRejected(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{
		"acme.io":        withTXT(mxZone("mx.acme.io"), "v=spf10 foo"),
		"_dmarc.acme.io": withTXT(zone{}, "v=DMARC2; p=none"),
	})
	result := VerifyOne(context.Background(), "abu@acme.io", Options{CheckDNS: true, Resolver: resolver})
	if boolValue(result.Checks.SPF) != "false" || boolValue(result.Checks.DMARC) != "false" {
		t.Fatalf("spf=%s dmarc=%s", boolValue(result.Checks.SPF), boolValue(result.Checks.DMARC))
	}
}

func TestNoTXTForDeadDomain(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{"acme.io": mxZone(".")})
	result := VerifyOne(context.Background(), "abu@acme.io", Options{CheckDNS: true, Resolver: resolver})
	if result.Status != StatusInvalid || len(resolver.txtCalls) != 0 || result.Checks.SPF != nil {
		t.Fatalf("status %s txt %v", result.Status, resolver.txtCalls)
	}
}

func fixedAge(days int) RegistrationLookup {
	return func(context.Context, string) (time.Time, bool) {
		return time.Now().Add(-time.Duration(days) * 24 * time.Hour), true
	}
}

var ageZones = map[string]zone{
	"acme.io":   mxZone("mx.acme.io"),
	"old.io":    mxZone("mx.old.io"),
	"gmail.com": mxZone("gmail-smtp-in.l.google.com"),
}

func TestNewDomainIsRisky(t *testing.T) {
	result := VerifyOne(context.Background(), "abu@acme.io", Options{
		CheckDNS: true, Resolver: newFakeResolver(ageZones),
		CheckDomainAge: true, RegistrationLookup: fixedAge(3),
	})
	if result.Status != StatusRisky || !reflect.DeepEqual(result.Reasons, []Reason{ReasonNewDomain}) {
		t.Fatalf("status %s reasons %v", result.Status, result.Reasons)
	}
	if result.Checks.DomainAgeDays == nil || *result.Checks.DomainAgeDays != 3 || result.Checks.Registered == "" {
		t.Fatalf("checks %+v", result.Checks)
	}
}

func TestOldDomainUnaffected(t *testing.T) {
	result := VerifyOne(context.Background(), "abu@old.io", Options{
		CheckDNS: true, Resolver: newFakeResolver(ageZones),
		CheckDomainAge: true, RegistrationLookup: fixedAge(4000),
	})
	if result.Status != StatusLikelyValid || *result.Checks.DomainAgeDays != 4000 {
		t.Fatalf("status %s", result.Status)
	}
}

func TestDomainAgeOffByDefaultAndSkippedForFreeMail(t *testing.T) {
	calls := 0
	lookup := func(context.Context, string) (time.Time, bool) {
		calls++
		return time.Now(), true
	}
	VerifyOne(context.Background(), "abu@acme.io", Options{CheckDNS: true, Resolver: newFakeResolver(ageZones), RegistrationLookup: lookup})
	VerifyOne(context.Background(), "abu@acme.io", Options{CheckDNS: false, CheckDomainAge: true, RegistrationLookup: lookup})
	VerifyOne(context.Background(), "abu@gmail.com", Options{CheckDNS: true, Resolver: newFakeResolver(ageZones), CheckDomainAge: true, RegistrationLookup: lookup})
	if calls != 0 {
		t.Fatalf("lookup called %d times", calls)
	}
}

func TestDomainAgeFailureChangesNothing(t *testing.T) {
	result := VerifyOne(context.Background(), "abu@acme.io", Options{
		CheckDNS: true, Resolver: newFakeResolver(ageZones), CheckDomainAge: true,
		RegistrationLookup: func(context.Context, string) (time.Time, bool) { panic("boom") },
	})
	if result.Status != StatusLikelyValid || result.Checks.DomainAgeDays != nil {
		t.Fatalf("status %s", result.Status)
	}
}

func TestDomainAgeOncePerDomainInBatch(t *testing.T) {
	var mu sync.Mutex
	var seen []string
	lookup := func(_ context.Context, domain string) (time.Time, bool) {
		mu.Lock()
		seen = append(seen, domain)
		mu.Unlock()
		days := 900
		if domain == "acme.io" {
			days = 2
		}
		return time.Now().Add(-time.Duration(days) * 24 * time.Hour), true
	}
	results := Verify(context.Background(), []string{"a@acme.io", "b@acme.io", "c@old.io", "d@gmail.com"}, Options{
		CheckDNS: true, Resolver: newFakeResolver(ageZones), CheckDomainAge: true, RegistrationLookup: lookup,
	})
	sort.Strings(seen)
	if !reflect.DeepEqual(seen, []string{"acme.io", "old.io"}) {
		t.Fatalf("looked up %v", seen)
	}
	got := []Status{results[0].Status, results[1].Status, results[2].Status, results[3].Status}
	want := []Status{StatusRisky, StatusRisky, StatusLikelyValid, StatusLikelyValid}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("statuses %v", got)
	}
}

func TestDomainAgeStopsAtDeadline(t *testing.T) {
	started := time.Now()
	results := Verify(context.Background(), []string{"abu@acme.io"}, Options{
		CheckDNS: true, Resolver: newFakeResolver(ageZones), CheckDomainAge: true, Deadline: 50 * time.Millisecond,
		RegistrationLookup: func(context.Context, string) (time.Time, bool) {
			time.Sleep(5 * time.Second) // ignores ctx on purpose
			return time.Now(), true
		},
	})
	if time.Since(started) > time.Second {
		t.Fatalf("took %s", time.Since(started))
	}
	if results[0].Status != StatusLikelyValid || results[0].Checks.DomainAgeDays != nil {
		t.Fatalf("status %s", results[0].Status)
	}
}

func TestParseRegistrationDate(t *testing.T) {
	date, ok := ParseRegistrationDate([]byte(`{"events":[{"eventAction":"last changed","eventDate":"2025-01-01T00:00:00Z"},{"eventAction":"registration","eventDate":"1997-09-15T04:00:00Z"}]}`))
	if !ok || date.Format(time.RFC3339) != "1997-09-15T04:00:00Z" {
		t.Fatalf("got %v %v", date, ok)
	}
	for _, junk := range []string{`null`, `{"events":"x"}`, `{"events":[{"eventAction":"registration","eventDate":"nope"}]}`, `not json`} {
		if _, ok := ParseRegistrationDate([]byte(junk)); ok {
			t.Fatalf("accepted %s", junk)
		}
	}
	now := time.Date(2026, 12, 14, 0, 0, 0, 0, time.UTC)
	if DomainAgeDays(time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC), now) != 12 || DomainAgeDays(now.Add(48*time.Hour), now) != 0 {
		t.Fatal("DomainAgeDays")
	}
}
