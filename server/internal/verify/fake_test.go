package verify

import (
	"context"
	"net"
	"sync"
	"time"
)

// zone describes one fake domain.
type zone struct {
	mx    []MXRecord
	mxSet bool
	hosts []string
	// txt: nil -> not found (NODATA); records otherwise.
	txt []string
	// err, when set, is returned as a *net.DNSError for every query.
	err string
}

// fakeResolver is the Go twin of test/helpers.ts.
type fakeResolver struct {
	zones map[string]zone

	mu       sync.Mutex
	txtCalls []string
	calls    []string
	inFlight int
	peak     int
}

func newFakeResolver(zones map[string]zone) *fakeResolver {
	return &fakeResolver{zones: zones}
}

func (f *fakeResolver) snapshotCalls() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.calls...)
}

func (f *fakeResolver) peakInFlight() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.peak
}

func (f *fakeResolver) track(ctx context.Context, kind, domain string) (time.Duration, error) {
	f.mu.Lock()
	f.calls = append(f.calls, kind+" "+domain)
	f.inFlight++
	if f.inFlight > f.peak {
		f.peak = f.inFlight
	}
	f.mu.Unlock()

	select {
	case <-ctx.Done():
	case <-time.After(time.Millisecond):
	}

	f.mu.Lock()
	f.inFlight--
	f.mu.Unlock()

	if err := ctx.Err(); err != nil {
		return 0, err
	}
	return time.Millisecond, nil
}

func notFound() error {
	return &net.DNSError{Err: "no such host", Name: "fake", IsNotFound: true}
}

func dnsFailure(code string) error {
	failure := &net.DNSError{Err: code, Name: "fake"}
	if code == "ETIMEOUT" {
		failure.IsTimeout = true
	}
	return failure
}

func (f *fakeResolver) LookupMX(ctx context.Context, domain string) ([]MXRecord, error) {
	if _, err := f.track(ctx, "MX", domain); err != nil {
		return nil, err
	}
	entry, ok := f.zones[domain]
	if !ok {
		return nil, notFound()
	}
	if entry.err != "" {
		return nil, dnsFailure(entry.err)
	}
	if !entry.mxSet {
		return nil, notFound()
	}
	return entry.mx, nil
}

func (f *fakeResolver) LookupHost(ctx context.Context, domain string) ([]string, error) {
	if _, err := f.track(ctx, "A", domain); err != nil {
		return nil, err
	}
	entry, ok := f.zones[domain]
	if !ok {
		return nil, notFound()
	}
	if entry.err != "" {
		return nil, dnsFailure(entry.err)
	}
	return entry.hosts, nil
}

// LookupTXT is logged apart from calls so MX/A count assertions stay exact.
func (f *fakeResolver) LookupTXT(_ context.Context, domain string) ([]string, error) {
	f.mu.Lock()
	f.txtCalls = append(f.txtCalls, domain)
	f.mu.Unlock()
	entry, ok := f.zones[domain]
	if !ok {
		return nil, notFound()
	}
	if entry.err != "" {
		return nil, dnsFailure(entry.err)
	}
	if entry.txt == nil {
		return nil, notFound()
	}
	return entry.txt, nil
}

// deadResolver fails every query, like a sandboxed network.
type deadResolver struct {
	mu    sync.Mutex
	calls []string
}

func (d *deadResolver) record(domain string) {
	d.mu.Lock()
	d.calls = append(d.calls, domain)
	d.mu.Unlock()
}

func (d *deadResolver) LookupMX(_ context.Context, domain string) ([]MXRecord, error) {
	d.record(domain)
	return nil, dnsFailure("ESERVFAIL")
}

func (d *deadResolver) LookupHost(_ context.Context, domain string) ([]string, error) {
	d.record(domain)
	return nil, dnsFailure("ESERVFAIL")
}

// hangingResolver never answers, for timeout tests.
type hangingResolver struct{}

func (hangingResolver) LookupMX(ctx context.Context, _ string) ([]MXRecord, error) {
	<-ctx.Done()
	return nil, ctx.Err()
}

func (hangingResolver) LookupHost(ctx context.Context, _ string) ([]string, error) {
	<-ctx.Done()
	return nil, ctx.Err()
}

// helper constructors
func mxZone(exchanges ...string) zone {
	records := make([]MXRecord, 0, len(exchanges))
	for i, exchange := range exchanges {
		records = append(records, MXRecord{Priority: uint16(10 + i*10), Exchange: exchange})
	}
	return zone{mx: records, mxSet: true}
}

func hostZone(hosts ...string) zone { return zone{hosts: hosts} }
