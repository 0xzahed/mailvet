package verify

import (
	"strings"
	"testing"
)

func TestCheckSyntaxValid(t *testing.T) {
	result := CheckSyntax("abu@example.com")
	if !result.Valid {
		t.Fatalf("expected valid, got %s", result.Error)
	}
	if result.Normalized == nil || *result.Normalized != "abu@example.com" {
		t.Fatalf("unexpected normalized: %v", result.Normalized)
	}
}

func TestCheckSyntaxFailures(t *testing.T) {
	cases := []struct {
		name  string
		input string
		want  SyntaxError
	}{
		{"no dot in domain", "a@b", SyntaxDomainInvalid},
		{"local too long", strings.Repeat("a", 65) + "@example.com", SyntaxLocalTooLong},
		{"quoted local", `"a b"@example.com`, SyntaxQuotedLocal},
		{"empty", "", SyntaxEmpty},
		{"spaces only", "   ", SyntaxEmpty},
		{"address too long", strings.Repeat("a", 64) + "@" + strings.Repeat("b", 200) + ".com", SyntaxAddressTooLong},
		{"double dot", "two..dots@example.com", SyntaxInvalid},
		{"leading dot", ".leading@example.com", SyntaxInvalid},
		{"trailing dot", "trailing.@example.com", SyntaxInvalid},
		{"two at signs", "a@b@example.com", SyntaxInvalid},
		{"no at sign", "no-at-sign.com", SyntaxInvalid},
		{"ip literal", "user@[1.2.3.4]", SyntaxDomainInvalid},
		{"inner space", "a b@example.com", SyntaxInvalid},
		{"one char tld", "a@example.c", SyntaxDomainInvalid},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			result := CheckSyntax(tc.input)
			if result.Valid {
				t.Fatalf("expected invalid for %q", tc.input)
			}
			if result.Error != string(tc.want) {
				t.Fatalf("got %s, want %s", result.Error, tc.want)
			}
		})
	}
}

func TestCheckSyntaxBoundaries(t *testing.T) {
	if !CheckSyntax(strings.Repeat("a", 64) + "@example.com").Valid {
		t.Fatal("64 char local part must be accepted")
	}
	if !CheckSyntax("a.b+tag!#$%&'*/=?^_`{|}~-@example.com").Valid {
		t.Fatal("dot-atom specials must be accepted")
	}
}

func TestNormalization(t *testing.T) {
	result := CheckSyntax("  Abu.Zahed@Example.COM  ")
	if result.Normalized == nil || *result.Normalized != "Abu.Zahed@example.com" {
		t.Fatalf("unexpected normalized: %v", result.Normalized)
	}
	if result.Local == nil || *result.Local != "Abu.Zahed" {
		t.Fatalf("local part must keep its case: %v", result.Local)
	}
}

func TestPunycodeDomain(t *testing.T) {
	result := CheckSyntax("user@München.DE")
	if !result.Valid {
		t.Fatalf("expected valid, got %s", result.Error)
	}
	if result.Normalized == nil || *result.Normalized != "user@xn--mnchen-3ya.de" {
		t.Fatalf("unexpected normalized: %v", result.Normalized)
	}
}

func TestPunycodeKnownVectors(t *testing.T) {
	cases := map[string]string{
		"münchen": "mnchen-3ya",
		"bücher":  "bcher-kva",
	}
	for input, want := range cases {
		got, ok := punycodeEncode(input)
		if !ok {
			t.Fatalf("encoding %q failed", input)
		}
		if got != want {
			t.Fatalf("encode(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestPunycodeTLD(t *testing.T) {
	result := CheckSyntax("user@пример.рф")
	if !result.Valid {
		t.Fatalf("expected valid, got %s", result.Error)
	}
	if result.Normalized == nil || *result.Normalized != "user@xn--e1afmkfd.xn--p1ai" {
		t.Fatalf("unexpected normalized: %v", result.Normalized)
	}
}

func TestNumericTLDRejected(t *testing.T) {
	if CheckSyntax("a@example.123").Valid {
		t.Fatal("a numeric TLD is not a TLD")
	}
}
