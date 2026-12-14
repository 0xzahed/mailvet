package verify

import (
	"strings"
	"unicode/utf8"
)

// RFC 3492 constants.
const (
	pcBase        = 36
	pcTMin        = 1
	pcTMax        = 26
	pcSkew        = 38
	pcDamp        = 700
	pcInitialBias = 72
	pcInitialN    = 128
)

func punycodeDigit(d int) (byte, bool) {
	switch {
	case d < 26:
		return byte('a' + d), true
	case d < 36:
		return byte('0' + d - 26), true
	default:
		return 0, false
	}
}

func punycodeAdapt(delta, numPoints int, first bool) int {
	if first {
		delta /= pcDamp
	} else {
		delta /= 2
	}
	delta += delta / numPoints
	k := 0
	for delta > ((pcBase-pcTMin)*pcTMax)/2 {
		delta /= pcBase - pcTMin
		k += pcBase
	}
	return k + (pcBase-pcTMin+1)*delta/(delta+pcSkew)
}

// punycodeEncode implements RFC 3492 encoding for a single label.
// "münchen" -> "mnchen-3ya".
func punycodeEncode(label string) (string, bool) {
	if !utf8.ValidString(label) {
		return "", false
	}
	runes := []rune(label)

	out := make([]byte, 0, len(label)+8)
	basic := 0
	for _, r := range runes {
		if r < 0x80 {
			out = append(out, byte(r))
			basic++
		}
	}
	if basic > 0 {
		out = append(out, '-')
	}

	n := rune(pcInitialN)
	delta := 0
	bias := pcInitialBias

	for h := basic; h < len(runes); {
		m := rune(0x7fffffff)
		for _, r := range runes {
			if r >= n && r < m {
				m = r
			}
		}
		if m == 0x7fffffff {
			return "", false
		}
		delta += int(m-n) * (h + 1)
		n = m

		for _, r := range runes {
			if r < n {
				delta++
			}
			if r != n {
				continue
			}
			q := delta
			for k := pcBase; ; k += pcBase {
				t := k - bias
				if t < pcTMin {
					t = pcTMin
				} else if t > pcTMax {
					t = pcTMax
				}
				if q < t {
					break
				}
				digit, ok := punycodeDigit(t + (q-t)%(pcBase-t))
				if !ok {
					return "", false
				}
				out = append(out, digit)
				q = (q - t) / (pcBase - t)
			}
			digit, ok := punycodeDigit(q)
			if !ok {
				return "", false
			}
			out = append(out, digit)
			bias = punycodeAdapt(delta, h+1, h == basic)
			delta = 0
			h++
		}
		delta++
		n++
	}

	return string(out), true
}

// domainToASCII lower-cases a domain and punycodes every non-ASCII label.
// It does not validate — checkSyntax does that on the result.
func domainToASCII(domain string) (string, bool) {
	labels := strings.Split(strings.ToLower(domain), ".")
	for i, label := range labels {
		if isASCII(label) {
			continue
		}
		encoded, ok := punycodeEncode(label)
		if !ok {
			return "", false
		}
		labels[i] = "xn--" + encoded
	}
	return strings.Join(labels, "."), true
}

func isASCII(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] >= 0x80 {
			return false
		}
	}
	return true
}
