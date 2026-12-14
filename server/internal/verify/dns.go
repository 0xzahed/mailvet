package verify

import (
	"context"
	"errors"
	"net"
	"sort"
	"strings"
	"time"
)

// Resolver is the minimal DNS surface the verifier needs. Tests inject fakes.
type Resolver interface {
	LookupMX(ctx context.Context, domain string) ([]MXRecord, error)
	LookupHost(ctx context.Context, domain string) ([]string, error)
}

// Kind describes what DNS said about a domain.
type Kind int

const (
	KindMX Kind = iota
	KindImplicit
	KindNoMailServer
	KindNullMX
	KindDNSError
)

// Outcome is a resolved domain.
type Outcome struct {
	Kind     Kind
	Records  []MXRecord
	Provider string
	Error    string
}

// SystemResolver uses the host resolver with the SRS retry budget.
type SystemResolver struct {
	timeout  time.Duration
	resolver *net.Resolver
}

// NewSystemResolver returns a resolver with a per-query timeout.
func NewSystemResolver(timeout time.Duration) *SystemResolver {
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	return &SystemResolver{timeout: timeout, resolver: net.DefaultResolver}
}

func (r *SystemResolver) LookupMX(ctx context.Context, domain string) ([]MXRecord, error) {
	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		attemptCtx, cancel := context.WithTimeout(ctx, r.timeout)
		records, err := r.resolver.LookupMX(attemptCtx, domain)
		cancel()
		if err == nil {
			out := make([]MXRecord, 0, len(records))
			for _, record := range records {
				out = append(out, MXRecord{
					Priority: record.Pref,
					Exchange: strings.TrimSuffix(record.Host, "."),
				})
			}
			sort.SliceStable(out, func(i, j int) bool { return out[i].Priority < out[j].Priority })
			return out, nil
		}
		lastErr = err
		if isAbsent(err) || ctx.Err() != nil {
			return nil, err
		}
	}
	return nil, lastErr
}

func (r *SystemResolver) LookupHost(ctx context.Context, domain string) ([]string, error) {
	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		attemptCtx, cancel := context.WithTimeout(ctx, r.timeout)
		hosts, err := r.resolver.LookupHost(attemptCtx, domain)
		cancel()
		if err == nil {
			return hosts, nil
		}
		lastErr = err
		if isAbsent(err) || ctx.Err() != nil {
			return nil, err
		}
	}
	return nil, lastErr
}

// isAbsent means "this record does not exist", not "the resolver broke".
func isAbsent(err error) bool {
	var dnsErr *net.DNSError
	return errors.As(err, &dnsErr) && dnsErr.IsNotFound
}

func errorCode(err error) string {
	var dnsErr *net.DNSError
	if errors.As(err, &dnsErr) {
		switch {
		case dnsErr.IsTimeout:
			return "ETIMEOUT"
		case dnsErr.IsNotFound:
			return "ENOTFOUND"
		case dnsErr.Err != "":
			return dnsErr.Err
		}
	}
	return "EUNKNOWN"
}

func isNullRecord(record MXRecord) bool {
	exchange := strings.TrimSpace(record.Exchange)
	return exchange == "" || exchange == "."
}

// LookupDomain resolves "can this domain receive mail?".
//
// Order: MX -> null MX -> A/AAAA fallback (RFC 5321 §5.1) -> no mail server.
// Resolver failures return KindDNSError so callers answer `unknown`.
//
// net.Resolver collapses NXDOMAIN and NODATA into IsNotFound, so unlike the
// TypeScript build this always runs the A/AAAA fallback for a missing name.
// The verdict is identical (`no_mail_server`); the cost is one extra query.
func LookupDomain(ctx context.Context, domain string, resolver Resolver, timeout time.Duration) Outcome {
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	// Outer bound: MX tries twice, then A/AAAA tries twice.
	lookupCtx, cancel := context.WithTimeout(ctx, timeout*4)
	defer cancel()

	records, err := resolver.LookupMX(lookupCtx, domain)
	if err != nil {
		if !isAbsent(err) {
			return Outcome{Kind: KindDNSError, Error: errorCode(err)}
		}
		records = nil
	}

	usable := make([]MXRecord, 0, len(records))
	for _, record := range records {
		if !isNullRecord(record) {
			usable = append(usable, record)
		}
	}

	if len(usable) == 0 && len(records) > 0 {
		return Outcome{Kind: KindNullMX}
	}

	if len(usable) > 0 {
		exchanges := make([]string, 0, len(usable))
		for _, record := range usable {
			exchanges = append(exchanges, record.Exchange)
		}
		return Outcome{Kind: KindMX, Records: usable, Provider: DetectProvider(exchanges)}
	}

	hosts, hostErr := resolver.LookupHost(lookupCtx, domain)
	if hostErr != nil {
		if !isAbsent(hostErr) {
			return Outcome{Kind: KindDNSError, Error: errorCode(hostErr)}
		}
	} else if len(hosts) > 0 {
		return Outcome{Kind: KindImplicit}
	}

	return Outcome{Kind: KindNoMailServer}
}

func mxCheckFor(outcome Outcome) MXCheck {
	switch outcome.Kind {
	case KindMX:
		return MXCheck{Found: true, Records: outcome.Records}
	case KindImplicit:
		return MXCheck{Found: true, Implicit: true}
	case KindNullMX:
		return MXCheck{Found: false, NullMX: true}
	case KindDNSError:
		return MXCheck{Found: false, Error: outcome.Error}
	default:
		return MXCheck{Found: false}
	}
}
