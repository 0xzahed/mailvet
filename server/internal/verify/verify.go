package verify

import (
	"context"
	"sync"
	"time"
)

const (
	// DefaultConcurrency is the number of parallel DNS lookups.
	DefaultConcurrency = 10
	// MaxConcurrency is the hard ceiling.
	MaxConcurrency = 100
	// HealthProbeDomain is resolved once per batch so a dead resolver reads
	// as `unknown` instead of `invalid`.
	HealthProbeDomain = "gmail.com"
)

// Options control verification.
//
// The zero value skips DNS; use DefaultOptions() for the library defaults.
type Options struct {
	CheckDNS    bool
	Timeout     time.Duration
	Concurrency int
	Resolver    Resolver
	// HealthCheck defaults to true for the system resolver and false when a
	// custom Resolver is injected.
	HealthCheck *bool
	// Deadline caps the whole batch. Lookups still pending when it passes
	// read as `unknown` (dns_error: deadline_exceeded). Zero means no deadline.
	Deadline time.Duration
	// ProbeDomain overrides HealthProbeDomain for the batch health probe.
	ProbeDomain string

	// customResolver records whether the caller supplied a Resolver.
	customResolver bool
}

// DefaultOptions returns DNS on, 5s timeout, 10 parallel lookups.
func DefaultOptions() Options {
	return Options{CheckDNS: true, Timeout: 5 * time.Second, Concurrency: DefaultConcurrency}
}

func (o Options) normalized() Options {
	if o.Timeout <= 0 {
		o.Timeout = 5 * time.Second
	}
	if o.Concurrency <= 0 {
		o.Concurrency = DefaultConcurrency
	}
	if o.Concurrency > MaxConcurrency {
		o.Concurrency = MaxConcurrency
	}
	if o.Resolver == nil {
		o.Resolver = NewSystemResolver(o.Timeout)
	} else {
		o.customResolver = true
	}
	if o.ProbeDomain == "" {
		o.ProbeDomain = HealthProbeDomain
	}
	return o
}

func (o Options) healthCheckEnabled() bool {
	if o.HealthCheck != nil {
		return *o.HealthCheck
	}
	return !o.customResolver
}

// buildResult assembles the verdict from syntax plus an optional DNS outcome.
func buildResult(email string, syntax SyntaxResult, outcome *Outcome) Result {
	checks := Checks{Syntax: syntax}

	if !syntax.Valid || syntax.Domain == nil || syntax.Local == nil {
		return Result{
			Email:      email,
			Normalized: nil,
			Status:     StatusInvalid,
			Reasons:    []Reason{ReasonInvalidSyntax},
			Checks:     checks,
		}
	}

	local := *syntax.Local
	domain := *syntax.Domain
	reasons := make([]Reason, 0, 3)
	status := StatusLikelyValid

	checks.Disposable = IsDisposable(domain)
	checks.Role = IsRoleAccount(local)
	checks.FreeProvider = IsFreeProvider(domain)

	suggestion := ""
	if suggested := SuggestDomain(domain); suggested != "" {
		suggestion = local + "@" + suggested
	}

	if outcome != nil {
		mx := mxCheckFor(*outcome)
		checks.MX = &mx
		if outcome.Provider != "" {
			checks.Provider = outcome.Provider
		}
		switch outcome.Kind {
		case KindDNSError:
			reasons = append(reasons, ReasonDNSError)
			status = worse(status, StatusUnknown)
			// We do not know whether the address works: no typo claim.
			suggestion = ""
		case KindNoMailServer:
			reasons = append(reasons, ReasonNoMailServer)
			status = worse(status, StatusInvalid)
		case KindNullMX:
			reasons = append(reasons, ReasonNullMX)
			status = worse(status, StatusInvalid)
		case KindMX, KindImplicit:
			// A working mail host means the domain is real. Never second-guess
			// a domain that can actually receive mail.
			suggestion = ""
		}
	}

	if checks.Disposable {
		reasons = append(reasons, ReasonDisposable)
		status = worse(status, StatusRisky)
	}
	if checks.Role {
		reasons = append(reasons, ReasonRoleAccount)
		status = worse(status, StatusRisky)
	}
	if suggestion != "" {
		reasons = append(reasons, ReasonPossibleTypo)
		status = worse(status, StatusRisky)
	}

	result := Result{
		Email:      email,
		Normalized: syntax.Normalized,
		Status:     status,
		Reasons:    reasons,
		Checks:     checks,
	}
	if suggestion != "" {
		result.Suggestion = suggestion
	}
	return result
}

// VerifyOne checks a single address. Missing DNS answers read as `unknown`.
func VerifyOne(ctx context.Context, email string, opts Options) Result {
	opts = opts.normalized()
	syntax := CheckSyntax(email)
	if !opts.CheckDNS || !syntax.Valid || syntax.Domain == nil {
		return buildResult(email, syntax, nil)
	}
	outcome := LookupDomain(ctx, *syntax.Domain, opts.Resolver, opts.Timeout)
	return buildResult(email, syntax, &outcome)
}

// Verify checks a batch:
//   - results keep input order
//   - each domain is resolved once
//   - at most Concurrency lookups run at a time
//   - a broken resolver yields `unknown`, never `invalid`
//   - Deadline (when set) caps the whole batch
func Verify(ctx context.Context, emails []string, opts Options) []Result {
	results := make([]Result, len(emails))
	if len(emails) == 0 {
		return results
	}
	opts = opts.normalized()

	if opts.Deadline > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, opts.Deadline)
		defer cancel()
	}

	syntaxes := make([]SyntaxResult, len(emails))
	domains := make([]string, 0, len(emails))
	seen := make(map[string]struct{}, len(emails))
	for i, email := range emails {
		syntax := CheckSyntax(email)
		syntaxes[i] = syntax
		if syntax.Valid && syntax.Domain != nil {
			if _, ok := seen[*syntax.Domain]; !ok {
				seen[*syntax.Domain] = struct{}{}
				domains = append(domains, *syntax.Domain)
			}
		}
	}

	outcomes := make(map[string]Outcome, len(domains))
	healthy := true

	if opts.CheckDNS && len(domains) > 0 {
		if opts.healthCheckEnabled() {
			probe := LookupDomain(ctx, opts.ProbeDomain, opts.Resolver, opts.Timeout)
			if probe.Kind == KindDNSError {
				healthy = false
			} else if _, ok := seen[opts.ProbeDomain]; ok {
				outcomes[opts.ProbeDomain] = probe
			}
		}
		if healthy {
			pending := make([]string, 0, len(domains))
			for _, domain := range domains {
				if _, ok := outcomes[domain]; !ok {
					pending = append(pending, domain)
				}
			}
			lookupAll(ctx, pending, opts, outcomes)
		}
	}

	for i, email := range emails {
		if !opts.CheckDNS {
			results[i] = buildResult(email, syntaxes[i], nil)
			continue
		}
		if syntaxes[i].Domain == nil {
			results[i] = buildResult(email, syntaxes[i], nil)
			continue
		}
		domain := *syntaxes[i].Domain
		outcome, ok := outcomes[domain]
		if !healthy {
			outcome = Outcome{Kind: KindDNSError, Error: "dns_unhealthy"}
			ok = true
		}
		if !ok {
			// Domain appeared after the prefetch (should not happen) — look it up.
			outcome = LookupDomain(ctx, domain, opts.Resolver, opts.Timeout)
		}
		results[i] = buildResult(email, syntaxes[i], &outcome)
	}
	return results
}

func lookupAll(ctx context.Context, domains []string, opts Options, outcomes map[string]Outcome) {
	sem := make(chan struct{}, opts.Concurrency)
	var mu sync.Mutex
	var wg sync.WaitGroup

	for _, domain := range domains {
		domain := domain
		wg.Add(1)
		go func() {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
			case <-ctx.Done():
				mu.Lock()
				outcomes[domain] = Outcome{Kind: KindDNSError, Error: "deadline_exceeded"}
				mu.Unlock()
				return
			}
			defer func() { <-sem }()

			outcome := LookupDomain(ctx, domain, opts.Resolver, opts.Timeout)
			if outcome.Kind == KindDNSError && ctx.Err() != nil {
				outcome = Outcome{Kind: KindDNSError, Error: "deadline_exceeded"}
			}

			mu.Lock()
			outcomes[domain] = outcome
			mu.Unlock()
		}()
	}
	wg.Wait()
}
