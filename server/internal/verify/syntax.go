package verify

import (
	"strings"
)

const (
	maxAddressLength = 254
	maxLocalLength   = 64
	maxDomainLength  = 255
	maxLabelLength   = 63
)

func syntaxFail(code SyntaxError) SyntaxResult {
	return SyntaxResult{Valid: false, Error: string(code)}
}

func isLocalAtomChar(c byte) bool {
	switch {
	case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9':
		return true
	}
	switch c {
	case '!', '#', '$', '%', '&', '\'', '*', '+', '-', '/', '=', '?', '^', '_', '`', '{', '|', '}', '~':
		return true
	}
	return false
}

func allAtomsValid(local string) bool {
	if local == "" {
		return false
	}
	for i := 0; i < len(local); i++ {
		if local[i] == '.' {
			continue
		}
		if !isLocalAtomChar(local[i]) {
			return false
		}
	}
	return true
}

func validLabel(label string) bool {
	if label == "" || len(label) > maxLabelLength {
		return false
	}
	if label[0] == '-' || label[len(label)-1] == '-' {
		return false
	}
	for i := 0; i < len(label); i++ {
		c := label[i]
		if c >= 'a' && c <= 'z' {
			continue
		}
		if c >= '0' && c <= '9' {
			continue
		}
		if c == '-' {
			continue
		}
		return false
	}
	return true
}

func validTLD(label string) bool {
	if len(label) < 2 {
		return false
	}
	// A punycode TLD (`.рф` → `xn--p1ai`) carries digits and hyphens; the
	// label charset was already checked by validLabel.
	if strings.HasPrefix(label, "xn--") {
		return len(label) >= 6
	}
	for i := 0; i < len(label); i++ {
		if label[i] < 'a' || label[i] > 'z' {
			return false
		}
	}
	return true
}

// CheckSyntax validates an address and produces local@ascii-domain.
//
// Local-part case is preserved; the domain is lower-cased and punycoded.
// Quoted local parts and IP literals are rejected (out of scope).
func CheckSyntax(input string) SyntaxResult {
	address := strings.TrimSpace(input)
	if address == "" {
		return syntaxFail(SyntaxEmpty)
	}
	if len(address) > maxAddressLength {
		return syntaxFail(SyntaxAddressTooLong)
	}
	// Checked before whitespace: the space lives inside the quotes.
	if strings.HasPrefix(address, `"`) {
		return syntaxFail(SyntaxQuotedLocal)
	}
	if strings.ContainsAny(address, " \t\r\n\v\f") {
		return syntaxFail(SyntaxInvalid)
	}

	at := strings.LastIndex(address, "@")
	if at <= 0 || at == len(address)-1 {
		return syntaxFail(SyntaxInvalid)
	}

	local := address[:at]
	rawDomain := address[at+1:]

	if strings.Contains(local, "@") {
		return syntaxFail(SyntaxInvalid)
	}
	if strings.Contains(local, `"`) {
		return syntaxFail(SyntaxQuotedLocal)
	}
	if len(local) > maxLocalLength {
		return syntaxFail(SyntaxLocalTooLong)
	}
	if strings.HasPrefix(local, ".") || strings.HasSuffix(local, ".") || strings.Contains(local, "..") {
		return syntaxFail(SyntaxInvalid)
	}
	if !allAtomsValid(local) {
		return syntaxFail(SyntaxInvalid)
	}

	if strings.HasPrefix(rawDomain, "[") || strings.HasSuffix(rawDomain, "]") {
		return syntaxFail(SyntaxDomainInvalid)
	}
	if len(rawDomain) > maxDomainLength {
		return syntaxFail(SyntaxDomainInvalid)
	}

	asciiDomain, ok := domainToASCII(rawDomain)
	if !ok {
		return syntaxFail(SyntaxDomainInvalid)
	}

	labels := strings.Split(asciiDomain, ".")
	if len(labels) < 2 {
		return syntaxFail(SyntaxDomainInvalid)
	}
	for _, label := range labels {
		if !validLabel(label) {
			return syntaxFail(SyntaxDomainInvalid)
		}
	}
	if !validTLD(labels[len(labels)-1]) {
		return syntaxFail(SyntaxDomainInvalid)
	}

	normalized := local + "@" + asciiDomain
	return SyntaxResult{
		Valid:      true,
		Normalized: &normalized,
		Local:      &local,
		Domain:     &asciiDomain,
	}
}
