package verify

// Status is the four-step verdict. Worst wins:
// invalid > risky > unknown > likely_valid.
type Status string

const (
	StatusInvalid     Status = "invalid"
	StatusRisky       Status = "risky"
	StatusUnknown     Status = "unknown"
	StatusLikelyValid Status = "likely_valid"
)

// Reason codes. Every applicable reason is reported.
type Reason string

const (
	ReasonInvalidSyntax Reason = "invalid_syntax"
	ReasonNoMailServer  Reason = "no_mail_server"
	ReasonNullMX        Reason = "null_mx"
	ReasonDNSError      Reason = "dns_error"
	ReasonDisposable    Reason = "disposable"
	ReasonRoleAccount   Reason = "role_account"
	ReasonPossibleTypo  Reason = "possible_typo"
	ReasonNewDomain     Reason = "new_domain"
)

// SyntaxError codes, mirroring the TypeScript library.
type SyntaxError string

const (
	SyntaxEmpty          SyntaxError = "empty"
	SyntaxAddressTooLong SyntaxError = "address_too_long"
	SyntaxLocalTooLong   SyntaxError = "local_too_long"
	SyntaxDomainInvalid  SyntaxError = "domain_invalid"
	SyntaxQuotedLocal    SyntaxError = "quoted_local_unsupported"
	SyntaxInvalid        SyntaxError = "invalid_syntax"
)

// SyntaxResult mirrors verimail's SyntaxResult JSON.
type SyntaxResult struct {
	Valid      bool    `json:"valid"`
	Normalized *string `json:"normalized"`
	Local      *string `json:"local"`
	Domain     *string `json:"domain"`
	Error      string  `json:"error,omitempty"`
}

// MXRecord is one MX entry.
type MXRecord struct {
	Priority uint16 `json:"priority"`
	Exchange string `json:"exchange"`
}

// MXCheck explains what DNS said about the domain.
type MXCheck struct {
	Found    bool       `json:"found"`
	Implicit bool       `json:"implicit,omitempty"`
	NullMX   bool       `json:"nullMx,omitempty"`
	Records  []MXRecord `json:"records,omitempty"`
	Error    string     `json:"error,omitempty"`
}

// Checks is the evidence behind a status.
type Checks struct {
	Syntax       SyntaxResult `json:"syntax"`
	MX           *MXCheck     `json:"mx,omitempty"`
	Disposable   bool         `json:"disposable"`
	Role         bool         `json:"role"`
	FreeProvider bool         `json:"freeProvider"`
	Provider     string       `json:"provider,omitempty"`
	// SPF and DMARC are nil when DNS was skipped or the TXT lookup failed.
	SPF   *bool `json:"spf,omitempty"`
	DMARC *bool `json:"dmarc,omitempty"`
	// Registered (RFC 3339) and DomainAgeDays come from RDAP when
	// CheckDomainAge is on and the registry answered.
	Registered    string `json:"registered,omitempty"`
	DomainAgeDays *int   `json:"domainAgeDays,omitempty"`
}

// Result is one verified address.
type Result struct {
	Email      string   `json:"email"`
	Normalized *string  `json:"normalized"`
	Status     Status   `json:"status"`
	Reasons    []Reason `json:"reasons"`
	Suggestion string   `json:"suggestion,omitempty"`
	Checks     Checks   `json:"checks"`
}

// Summary counts statuses in a batch.
type Summary struct {
	Total       int `json:"total"`
	Invalid     int `json:"invalid"`
	Risky       int `json:"risky"`
	Unknown     int `json:"unknown"`
	LikelyValid int `json:"likely_valid"`
}

func summarize(results []Result) Summary {
	summary := Summary{Total: len(results)}
	for _, result := range results {
		switch result.Status {
		case StatusInvalid:
			summary.Invalid++
		case StatusRisky:
			summary.Risky++
		case StatusUnknown:
			summary.Unknown++
		case StatusLikelyValid:
			summary.LikelyValid++
		}
	}
	return summary
}

// Summarize is the exported form used by the HTTP layer.
func Summarize(results []Result) Summary { return summarize(results) }

func rank(status Status) int {
	switch status {
	case StatusInvalid:
		return 3
	case StatusRisky:
		return 2
	case StatusUnknown:
		return 1
	default:
		return 0
	}
}

// worse returns the more severe of two statuses.
func worse(a, b Status) Status {
	if rank(b) > rank(a) {
		return b
	}
	return a
}
