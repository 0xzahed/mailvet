package verify

import (
	_ "embed"
	"strings"
	"sync"
)

// Disposable domains come from the same CC0 blocklist the npm package ships.
// Regenerate with `npm run update:disposable` and copy the file here — a test
// fails when the two copies drift.
//
//go:embed data/disposable-domains.txt
var disposableData string

var (
	disposableOnce sync.Once
	disposableSet  map[string]struct{}
	disposableLen  int
)

func loadDisposable() map[string]struct{} {
	disposableOnce.Do(func() {
		set := make(map[string]struct{}, 12000)
		for _, line := range strings.Split(disposableData, "\n") {
			domain := strings.ToLower(strings.TrimSpace(line))
			if domain == "" || strings.HasPrefix(domain, "#") {
				continue
			}
			set[domain] = struct{}{}
		}
		disposableSet = set
		disposableLen = len(set)
	})
	return disposableSet
}

// DisposableDomainCount is the size of the bundled list.
func DisposableDomainCount() int {
	loadDisposable()
	return disposableLen
}

// IsDisposable matches a listed domain or any of its subdomains.
func IsDisposable(domain string) bool {
	labels := strings.Split(strings.ToLower(strings.TrimSuffix(strings.TrimSpace(domain), ".")), ".")
	if len(labels) < 2 {
		return false
	}
	set := loadDisposable()
	for i := 0; i < len(labels)-1; i++ {
		if _, ok := set[strings.Join(labels[i:], ".")]; ok {
			return true
		}
	}
	return false
}

// RoleAccounts — 44 functional mailboxes, matched case-insensitively and
// ignoring a +tag suffix.
var RoleAccounts = map[string]struct{}{}

var roleAccountList = []string{
	"abuse", "accounts", "admin", "administrator", "billing", "careers",
	"contact", "devnull", "dns", "feedback", "ftp", "hello", "help",
	"hostmaster", "hr", "info", "inoc", "invalid", "jobs", "legal",
	"mailer-daemon", "marketing", "media", "nobody", "no-reply", "noreply",
	"office", "orders", "postmaster", "press", "privacy", "returns", "root",
	"sales", "security", "spam", "support", "sysadmin", "team", "test",
	"uucp", "usenet", "webmaster", "www",
}

// FreeProviders — 28 consumer mailbox providers.
var freeProviderList = []string{
	"163.com", "aol.com", "fastmail.com", "gmail.com", "gmx.com", "gmx.de",
	"gmx.net", "googlemail.com", "hotmail.com", "hushmail.com", "icloud.com",
	"live.com", "mac.com", "mail.com", "mail.ru", "me.com", "msn.com",
	"outlook.com", "proton.me", "protonmail.com", "qq.com", "tutanota.com",
	"web.de", "yahoo.co.uk", "yahoo.com", "yandex.com", "yandex.ru", "zoho.com",
}

// MailProviders — 9 MX fingerprints.
var MailProviders = []struct {
	Name  string
	Hosts []string
}{
	{"google", []string{"google.com", "googlemail.com"}},
	{"microsoft", []string{"outlook.com", "protection.outlook.com", "hotmail.com", "office365.com"}},
	{"zoho", []string{"zoho.com", "zohomail.com"}},
	{"yahoo", []string{"yahoodns.net"}},
	{"apple", []string{"icloud.com", "apple.com"}},
	{"proton", []string{"protonmail.ch", "proton.me", "proton.ch"}},
	{"yandex", []string{"yandex.net", "yandex.ru"}},
	{"mailru", []string{"mail.ru"}},
	{"tencent", []string{"qq.com", "tencent.com"}},
}

// TypoTargets — popular domains people mistype.
var TypoTargets = []string{
	"aol.com", "gmail.com", "gmx.com", "googlemail.com", "hotmail.com",
	"icloud.com", "live.com", "msn.com", "outlook.com", "protonmail.com",
	"yahoo.com", "zoho.com",
}

// tldTypos only ever appear as a typo of .com.
var tldTypos = map[string]string{"con": "com", "cmo": "com", "comm": "com"}

var freeProviders = func() map[string]struct{} {
	set := make(map[string]struct{}, len(freeProviderList))
	for _, domain := range freeProviderList {
		set[domain] = struct{}{}
	}
	return set
}()

func init() {
	for _, name := range roleAccountList {
		RoleAccounts[name] = struct{}{}
	}
}

// IsRoleAccount ignores case and the +tag suffix.
func IsRoleAccount(local string) bool {
	if plus := strings.IndexByte(local, '+'); plus >= 0 {
		local = local[:plus]
	}
	_, ok := RoleAccounts[strings.ToLower(strings.TrimSpace(local))]
	return ok
}

// IsFreeProvider is an exact-match lookup.
func IsFreeProvider(domain string) bool {
	_, ok := freeProviders[strings.ToLower(domain)]
	return ok
}

// DetectProvider maps MX hostnames to a provider name.
func DetectProvider(exchanges []string) string {
	for _, raw := range exchanges {
		host := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(raw), "."))
		if host == "" {
			continue
		}
		for _, provider := range MailProviders {
			for _, pattern := range provider.Hosts {
				if host == pattern || strings.HasSuffix(host, "."+pattern) {
					return provider.Name
				}
			}
		}
	}
	return ""
}

// oneEditApart reports whether a and b differ by one insert, delete,
// substitute or adjacent swap (optimal string alignment distance <= 1).
func oneEditApart(a, b string) bool {
	if a == b {
		return false
	}
	la, lb := len(a), len(b)
	if la-lb > 1 || lb-la > 1 {
		return false
	}

	if la == lb {
		first, second := -1, -1
		for i := 0; i < la; i++ {
			if a[i] != b[i] {
				if first == -1 {
					first = i
				} else if second == -1 {
					second = i
				} else {
					return false
				}
			}
		}
		if first == -1 {
			return false
		}
		if second == -1 {
			return true
		}
		return second == first+1 && a[first] == b[second] && a[second] == b[first]
	}

	longer, shorter := a, b
	if lb > la {
		longer, shorter = b, a
	}
	i, j := 0, 0
	skipped := false
	for i < len(longer) && j < len(shorter) {
		if longer[i] == shorter[j] {
			i++
			j++
			continue
		}
		if skipped {
			return false
		}
		skipped = true
		i++
	}
	return true
}

func isKnownGood(domain string) bool {
	if _, ok := freeProviders[domain]; ok {
		return true
	}
	for _, target := range TypoTargets {
		if domain == target {
			return true
		}
	}
	return false
}

// SuggestDomain returns a corrected domain, or "" when nothing is obvious.
func SuggestDomain(domain string) string {
	candidate := strings.ToLower(strings.TrimSpace(domain))
	if candidate == "" || isKnownGood(candidate) {
		return ""
	}

	best := ""
	for _, target := range TypoTargets {
		if oneEditApart(candidate, target) {
			if best == "" || len(target) < len(best) {
				best = target
			}
		}
	}
	if best != "" {
		return best
	}

	if dot := strings.LastIndex(candidate, "."); dot > 0 {
		if fixed, ok := tldTypos[candidate[dot+1:]]; ok {
			return candidate[:dot] + "." + fixed
		}
	}
	return ""
}

// FreeProviderCount is the size of the bundled list.
func FreeProviderCount() int { return len(freeProviders) }
