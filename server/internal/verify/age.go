package verify

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"
)

// NewDomainDays: domains younger than this are reported as new_domain.
const NewDomainDays = 30

// RegistrationLookup returns a domain's registration date. ok is false when
// the date is unknown; that never changes a verdict.
type RegistrationLookup func(ctx context.Context, domain string) (registered time.Time, ok bool)

const rdapBase = "https://rdap.org/domain/"

// rdapMaxAttempts: mail.acme.co.uk -> acme.co.uk -> co.uk, then stop.
const rdapMaxAttempts = 3

// ParseRegistrationDate reads the "registration" event of an RDAP domain object.
func ParseRegistrationDate(body []byte) (time.Time, bool) {
	var payload struct {
		Events []struct {
			Action string `json:"eventAction"`
			Date   string `json:"eventDate"`
		} `json:"events"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return time.Time{}, false
	}
	for _, event := range payload.Events {
		if event.Action != "registration" {
			continue
		}
		if parsed, err := time.Parse(time.RFC3339, event.Date); err == nil {
			return parsed, true
		}
	}
	return time.Time{}, false
}

// DomainAgeDays is whole days since registration, never negative.
func DomainAgeDays(registered, now time.Time) int {
	days := int(now.Sub(registered).Hours() / 24)
	if days < 0 {
		return 0
	}
	return days
}

// NewRDAPLookup queries the public RDAP bootstrap over HTTPS. Only the domain
// is sent. Failures, rate limits and unknown TLDs return ok=false.
func NewRDAPLookup(timeout time.Duration) RegistrationLookup {
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	client := &http.Client{Timeout: timeout}
	return func(ctx context.Context, domain string) (time.Time, bool) {
		labels := strings.Split(strings.ToLower(strings.TrimSuffix(domain, ".")), ".")
		for attempt := 0; attempt < rdapMaxAttempts && len(labels) >= 2; attempt++ {
			request, err := http.NewRequestWithContext(ctx, http.MethodGet, rdapBase+strings.Join(labels, "."), nil)
			if err != nil {
				return time.Time{}, false
			}
			request.Header.Set("Accept", "application/rdap+json, application/json")
			// rdap.org's CDN refuses some default client identities (HTTP 403).
			request.Header.Set("User-Agent", "verimail")
			response, err := client.Do(request)
			if err != nil {
				return time.Time{}, false
			}
			body, readErr := io.ReadAll(io.LimitReader(response.Body, 1<<20))
			response.Body.Close()
			if response.StatusCode == http.StatusNotFound {
				// Probably a subdomain: ask for the parent.
				labels = labels[1:]
				continue
			}
			if readErr != nil || response.StatusCode != http.StatusOK {
				return time.Time{}, false
			}
			return ParseRegistrationDate(body)
		}
		return time.Time{}, false
	}
}

// safeRegistration never panics and returns ok=false on a cancelled context.
func safeRegistration(ctx context.Context, lookup RegistrationLookup, domain string) (registered time.Time, ok bool) {
	defer func() {
		if recover() != nil {
			registered, ok = time.Time{}, false
		}
	}()
	registered, ok = lookup(ctx, domain)
	if ctx.Err() != nil || registered.IsZero() {
		return time.Time{}, false
	}
	return registered, ok
}
