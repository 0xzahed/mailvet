package api

import (
	"encoding/json"
	"log"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"verimail/server/internal/verify"
)

// Config controls the HTTP layer.
type Config struct {
	Version string
	// Resolver overrides DNS (tests only).
	Resolver verify.Resolver
	// RegistrationLookup overrides RDAP (tests only).
	RegistrationLookup verify.RegistrationLookup
	// CheckDomainAge is the default when a request does not say.
	CheckDomainAge bool
	Timeout        time.Duration
	MaxEmails      int
	MaxCSVRows     int
	RatePerMinute  int
	AllowedOrigin  string
	// Deadline caps one verification batch.
	Deadline time.Duration
	// ProbeDomain is the batch health-probe name.
	ProbeDomain string
	// TrustProxy makes X-Real-IP authoritative; set it only when every request
	// arrives through the Next.js proxy. Otherwise clients could pick their
	// own rate-limit bucket.
	TrustProxy bool
	// DisableRateLimit is handy in tests.
	DisableRateLimit bool
}

// ConfigFromEnv reads the small set of knobs the deployment needs.
func ConfigFromEnv() Config {
	probe := strings.TrimSpace(envString("HEALTH_PROBE_DOMAIN", verify.HealthProbeDomain))
	if probe == "" {
		probe = verify.HealthProbeDomain
	}
	return Config{
		Version:       envString("VERIMAIL_VERSION", "0.1.0"),
		Timeout:       time.Duration(envInt("DNS_TIMEOUT_MS", 5000)) * time.Millisecond,
		MaxEmails:     envInt("MAX_EMAILS", 100),
		MaxCSVRows:    envInt("MAX_CSV_ROWS", 500),
		RatePerMinute: envInt("RATE_LIMIT_PER_MIN", 60),
		AllowedOrigin: strings.TrimSpace(envString("ALLOWED_ORIGIN", "")),
		Deadline:      time.Duration(envInt("VERIFY_DEADLINE_MS", 60000)) * time.Millisecond,
		ProbeDomain:   probe,
		TrustProxy:    envBool("TRUST_PROXY", false),
		// Off by default: it sends the domain to rdap.org over HTTPS.
		CheckDomainAge: envBool("CHECK_DOMAIN_AGE", false),
	}
}

func (c Config) withDefaults() Config {
	if c.Version == "" {
		c.Version = "0.1.0"
	}
	if c.Timeout <= 0 {
		c.Timeout = 5 * time.Second
	}
	if c.MaxEmails <= 0 {
		c.MaxEmails = 100
	}
	if c.MaxCSVRows <= 0 {
		c.MaxCSVRows = 500
	}
	if c.Deadline <= 0 {
		c.Deadline = 60 * time.Second
	}
	if c.ProbeDomain == "" {
		c.ProbeDomain = verify.HealthProbeDomain
	}
	return c
}

func envString(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}

func envInt(key string, fallback int) int {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		if parsed, err := strconv.Atoi(value); err == nil && parsed > 0 {
			return parsed
		}
	}
	return fallback
}

func envBool(key string, fallback bool) bool {
	value := strings.TrimSpace(os.Getenv(key))
	if value == "" {
		return fallback
	}
	switch strings.ToLower(value) {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	default:
		return fallback
	}
}

// NewHandler wires the routes and middlewares.
func NewHandler(cfg Config) http.Handler {
	cfg = cfg.withDefaults()
	api := &server{cfg: cfg}
	if !cfg.DisableRateLimit && cfg.RatePerMinute > 0 {
		api.limiter = newLimiter(float64(cfg.RatePerMinute)/60.0, float64(cfg.RatePerMinute))
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", api.handleHealth)
	mux.HandleFunc("GET /api/meta", api.handleMeta)
	mux.HandleFunc("POST /api/verify", api.handleVerify)
	mux.HandleFunc("POST /api/verify/csv", api.handleVerifyCSV)
	mux.HandleFunc("/", api.handleNotFound)

	var handler http.Handler = mux
	handler = api.recoverer(handler)
	handler = api.limits(handler)
	handler = api.cors(handler)
	handler = api.logger(handler)
	return handler
}

type server struct {
	cfg     Config
	limiter *limiter
}

func (s *server) options(checkDNS bool, checkAge *bool) verify.Options {
	opts := verify.Options{
		CheckDNS:           checkDNS,
		Timeout:            s.cfg.Timeout,
		Concurrency:        verify.DefaultConcurrency,
		Resolver:           s.cfg.Resolver,
		Deadline:           s.cfg.Deadline,
		ProbeDomain:        s.cfg.ProbeDomain,
		CheckDomainAge:     s.cfg.CheckDomainAge,
		RegistrationLookup: s.cfg.RegistrationLookup,
	}
	if checkAge != nil {
		opts.CheckDomainAge = *checkAge
	}
	return opts
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	body, err := json.Marshal(payload)
	if err != nil {
		http.Error(w, `{"error":"encoding failed"}`, http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

// --- middlewares ---

type statusRecorder struct {
	http.ResponseWriter
	status int
	bytes  int
}

func (r *statusRecorder) WriteHeader(status int) {
	r.status = status
	r.ResponseWriter.WriteHeader(status)
}

func (r *statusRecorder) Write(b []byte) (int, error) {
	if r.status == 0 {
		r.status = http.StatusOK
	}
	n, err := r.ResponseWriter.Write(b)
	r.bytes += n
	return n, err
}

// logger reports no addresses and no IPs — only method, path, status, timing.
func (s *server) logger(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		recorder := &statusRecorder{ResponseWriter: w}
		next.ServeHTTP(recorder, r)
		status := recorder.status
		if status == 0 {
			status = http.StatusOK
		}
		log.Printf("%s %s %d %dB %s", r.Method, r.URL.Path, status, recorder.bytes, time.Since(started).Round(time.Millisecond))
	})
}

func (s *server) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if recovered := recover(); recovered != nil {
				log.Printf("panic on %s %s", r.Method, r.URL.Path)
				writeError(w, http.StatusInternalServerError, "internal error")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func (s *server) cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.cfg.AllowedOrigin != "" && r.Header.Get("Origin") == s.cfg.AllowedOrigin {
			w.Header().Set("Access-Control-Allow-Origin", s.cfg.AllowedOrigin)
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Set("Vary", "Origin")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *server) limits(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && s.limiter != nil {
			if !s.limiter.allow(clientKey(r, s.cfg.TrustProxy)) {
				w.Header().Set("Retry-After", "60")
				writeError(w, http.StatusTooManyRequests, "rate limit exceeded, try again shortly")
				return
			}
		}
		r.Body = http.MaxBytesReader(w, r.Body, 2<<20)
		next.ServeHTTP(w, r)
	})
}

// clientKey identifies the caller for rate limiting.
//
// Behind the Next.js proxy every request shares one peer address, so the proxy
// forwards the visitor as X-Real-IP. That header is only believed when
// TRUST_PROXY is set; otherwise any client could rotate its own bucket.
func clientKey(r *http.Request, trustProxy bool) string {
	if trustProxy {
		if candidate := strings.TrimSpace(r.Header.Get("X-Real-IP")); net.ParseIP(candidate) != nil {
			return candidate
		}
	}
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil && host != "" {
		return host
	}
	return r.RemoteAddr
}

// --- token bucket ---

type bucket struct {
	tokens float64
	last   time.Time
}

type limiter struct {
	mu      sync.Mutex
	buckets map[string]*bucket
	rate    float64
	burst   float64
	calls   int
}

func newLimiter(rate, burst float64) *limiter {
	return &limiter{buckets: make(map[string]*bucket), rate: rate, burst: burst}
}

func (l *limiter) allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := time.Now()
	entry, ok := l.buckets[key]
	if !ok {
		entry = &bucket{tokens: l.burst, last: now}
		l.buckets[key] = entry
	}
	entry.tokens = minFloat(l.burst, entry.tokens+now.Sub(entry.last).Seconds()*l.rate)
	entry.last = now

	l.calls++
	if l.calls%512 == 0 {
		for candidate, other := range l.buckets {
			if now.Sub(other.last) > 10*time.Minute {
				delete(l.buckets, candidate)
			}
		}
	}

	if entry.tokens < 1 {
		return false
	}
	entry.tokens--
	return true
}

func minFloat(a, b float64) float64 {
	if a < b {
		return a
	}
	return b
}
