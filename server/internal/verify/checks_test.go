package verify

import (
	"context"
	"os"
	"strings"
	"testing"
)

func TestDisposableDomains(t *testing.T) {
	for _, domain := range []string{"mailinator.com", "guerrillamail.com", "10minutemail.com"} {
		if !IsDisposable(domain) {
			t.Fatalf("%s should be disposable", domain)
		}
	}
	if !IsDisposable("x.mailinator.com") {
		t.Fatal("subdomains must match")
	}
	if IsDisposable("acme.io") {
		t.Fatal("acme.io is not disposable")
	}
}

func TestDisposableListHasNoMainstreamProviders(t *testing.T) {
	mainstream := []string{
		"gmail.com", "yahoo.com", "outlook.com", "hotmail.com",
		"protonmail.com", "icloud.com", "zoho.com", "gmx.net", "yandex.com",
	}
	for _, domain := range mainstream {
		if IsDisposable(domain) {
			t.Fatalf("%s must not be in the disposable list", domain)
		}
	}
}

func TestDisposableListCount(t *testing.T) {
	count := DisposableDomainCount()
	if count < 1000 {
		t.Fatalf("list looks broken: %d domains", count)
	}
}

// The Go service ships its own copy of the CC0 list; drift would make the two
// implementations disagree.
func TestDisposableListMatchesTypeScriptPackage(t *testing.T) {
	reference, err := os.ReadFile("../../../src/data/disposable-domains.txt")
	if err != nil {
		t.Skipf("TypeScript data file not available: %v", err)
	}
	want := strings.TrimSpace(string(reference))
	got := strings.TrimSpace(disposableData)
	if got != want {
		t.Fatal("embedded disposable list drifted from src/data/disposable-domains.txt")
	}
}

func TestRoleAccounts(t *testing.T) {
	if len(RoleAccounts) != 44 {
		t.Fatalf("expected 44 role accounts, got %d", len(RoleAccounts))
	}
	for _, local := range []string{"info", "Info", "Sales+outreach", "abuse", "postmaster"} {
		if !IsRoleAccount(local) {
			t.Fatalf("%s should be a role account", local)
		}
	}
	for _, local := range []string{"abu", "abu.zahed", "salesperson"} {
		if IsRoleAccount(local) {
			t.Fatalf("%s should not be a role account", local)
		}
	}
}

func TestFreeProviders(t *testing.T) {
	if len(freeProviderList) != 28 {
		t.Fatalf("expected 28 free providers, got %d", len(freeProviderList))
	}
	if !IsFreeProvider("gmail.com") || !IsFreeProvider("GMAIL.COM") {
		t.Fatal("gmail.com must be a free provider")
	}
	if IsFreeProvider("acme.io") {
		t.Fatal("acme.io is not a free provider")
	}
}

func TestProviders(t *testing.T) {
	if len(MailProviders) != 9 {
		t.Fatalf("expected 9 providers, got %d", len(MailProviders))
	}
	cases := map[string]string{
		"aspmx.l.google.com":                  "google",
		"acme-io.mail.protection.outlook.com": "microsoft",
		"mx.zoho.com":                         "zoho",
		"aspmx.l.google.com.":                 "google",
	}
	for host, want := range cases {
		if got := DetectProvider([]string{host}); got != want {
			t.Fatalf("DetectProvider(%q) = %q, want %q", host, got, want)
		}
	}
	if DetectProvider([]string{"mx.acme.io"}) != "" {
		t.Fatal("unknown host must not map to a provider")
	}
}

func TestTypoSuggestions(t *testing.T) {
	cases := map[string]string{
		"yahooo.com":   "yahoo.com",
		"gmial.com":    "gmail.com",
		"hotmial.com":  "hotmail.com",
		"yahoo.con":    "yahoo.com",
		"example.cmo":  "example.com",
		"example.comm": "example.com",
	}
	for input, want := range cases {
		if got := SuggestDomain(input); got != want {
			t.Fatalf("SuggestDomain(%q) = %q, want %q", input, got, want)
		}
	}
	for _, known := range []string{"gmail.com", "yahoo.com", "outlook.com", "protonmail.com"} {
		if got := SuggestDomain(known); got != "" {
			t.Fatalf("%s must not be its own typo, got %q", known, got)
		}
	}
	for _, unrelated := range []string{"acme.io", "example.com", "my-company.co.uk"} {
		if got := SuggestDomain(unrelated); got != "" {
			t.Fatalf("%s must not be flagged, got %q", unrelated, got)
		}
	}
}

func TestOneEditApart(t *testing.T) {
	cases := []struct {
		a, b string
		want bool
	}{
		{"gmial.com", "gmail.com", true},
		{"gmai.com", "gmail.com", true},
		{"gmailx.com", "gmail.com", true},
		{"gnail.co", "gmail.com", false},
		{"gmail.com", "gmail.com", false},
	}
	for _, tc := range cases {
		if got := oneEditApart(tc.a, tc.b); got != tc.want {
			t.Fatalf("oneEditApart(%q,%q) = %v, want %v", tc.a, tc.b, got, tc.want)
		}
	}
}

func TestStatusPrecedence(t *testing.T) {
	if worse(StatusLikelyValid, StatusInvalid) != StatusInvalid {
		t.Fatal("invalid must beat likely_valid")
	}
	if worse(StatusUnknown, StatusRisky) != StatusRisky {
		t.Fatal("risky must beat unknown")
	}
	if worse(StatusLikelyValid, StatusUnknown) != StatusUnknown {
		t.Fatal("unknown must beat likely_valid")
	}
}

func TestAllReasonsReported(t *testing.T) {
	// Domain exists (NODATA) but has no MX and no A/AAAA: cannot receive mail.
	resolver := newFakeResolver(map[string]zone{"gmial.com": {}})
	result := VerifyOne(context.Background(), "info@gmial.com", testOptions(resolver))

	// The typo suggestion only fires when the address cannot work, so invalid
	// outranks the risky reasons.
	if result.Status != StatusInvalid {
		t.Fatalf("got %s, want invalid", result.Status)
	}
	for _, reason := range []Reason{ReasonRoleAccount, ReasonPossibleTypo, ReasonDisposable, ReasonNoMailServer} {
		if !hasReason(result, reason) {
			t.Fatalf("missing %s in %v", reason, result.Reasons)
		}
	}
	if result.Suggestion != "info@gmail.com" {
		t.Fatalf("unexpected suggestion: %q", result.Suggestion)
	}
}

func TestTypoNotReportedForWorkingDomain(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{"yahooo.com": mxZone("mx.yahooo.com")})
	result := VerifyOne(context.Background(), "abu@yahooo.com", testOptions(resolver))

	if hasReason(result, ReasonPossibleTypo) || result.Suggestion != "" {
		t.Fatalf("must not second-guess a working domain: %+v", result)
	}
	if result.Status != StatusLikelyValid {
		t.Fatalf("got %s, want likely_valid", result.Status)
	}
}

func TestTypoReportedForNullMX(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{
		"yahooo.com": {mx: []MXRecord{{Priority: 0, Exchange: "."}}, mxSet: true},
	})
	result := VerifyOne(context.Background(), "abu@yahooo.com", testOptions(resolver))

	if !hasReason(result, ReasonPossibleTypo) || result.Suggestion != "abu@yahoo.com" {
		t.Fatalf("expected a suggestion, got %+v", result)
	}
}

func TestTypoSuppressedWhenDNSFails(t *testing.T) {
	result := VerifyOne(context.Background(), "abu@yahooo.com", testOptions(&deadResolver{}))

	if hasReason(result, ReasonPossibleTypo) || result.Suggestion != "" {
		t.Fatalf("must not guess when DNS failed: %+v", result)
	}
}

func TestOfflineMode(t *testing.T) {
	resolver := newFakeResolver(map[string]zone{})
	opts := DefaultOptions()
	opts.CheckDNS = false
	opts.Resolver = resolver

	result := VerifyOne(context.Background(), "abu@acme.io", opts)
	if result.Status != StatusLikelyValid {
		t.Fatalf("got %s", result.Status)
	}
	if result.Checks.MX != nil {
		t.Fatal("mx check must be absent when DNS is off")
	}
	if calls := resolver.snapshotCalls(); len(calls) != 0 {
		t.Fatalf("no network calls expected, got %v", calls)
	}
}
