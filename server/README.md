# verimail API (Go)

HTTP wrapper around the same verification model as the npm package. Standard
library only — no third-party modules, no SMTP client, no database.

```
DNS in, JSON out. No port 25, ever.
```

## Run

```bash
cd server
go test ./...
go run ./cmd/server        # listens on :8080
```

Production build:

```bash
go build -o bin/verimail-api ./cmd/server
PORT=8080 ./bin/verimail-api
```

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | listen port |
| `VERIMAIL_VERSION` | `0.1.0` | reported by `/api/health` |
| `DNS_TIMEOUT_MS` | `5000` | per-query timeout, retried once |
| `MAX_EMAILS` | `100` | addresses per `/api/verify` call |
| `MAX_CSV_ROWS` | `500` | data rows per CSV upload |
| `RATE_LIMIT_PER_MIN` | `60` | POSTs per visitor per minute (token bucket) |
| `TRUST_PROXY` | `false` | believe `X-Real-IP` (set only behind the Next proxy) |
| `VERIFY_DEADLINE_MS` | `60000` | whole-batch ceiling; late lookups read `unknown` |
| `HEALTH_PROBE_DOMAIN` | `gmail.com` | name resolved before a batch |
| `CHECK_DOMAIN_AGE` | `false` | default for `checkDomainAge` (RDAP, sends the domain to rdap.org) |
| `ALLOWED_ORIGIN` | *(empty)* | set only if a browser calls the API directly |

## Endpoints

`GET /api/health` — liveness plus the bundled list size.

```json
{"ok":true,"version":"0.1.0","smtp":false,"disposableDomains":11098,"limits":{"maxEmails":100,"maxCsvRows":500}}
```

`GET /api/meta` — providers, counts, limits and the accuracy caveat.

`POST /api/verify`

```bash
curl -s localhost:8080/api/verify \
  -H 'content-type: application/json' \
  -d '{"emails":["abu@gmail.com","info@acme.io"],"checkDns":true,"checkDomainAge":false}'
```

```json
{
  "summary": {"total": 2, "invalid": 0, "risky": 1, "unknown": 0, "likely_valid": 1},
  "results": [ ... ],
  "durationMs": 41
}
```

`POST /api/verify/csv` — either `content-type: text/csv` with the raw file, or
JSON `{"csv": "...", "checkDns": true, "checkDomainAge": false, "column": "email"}`
(unknown fields are rejected). Returns the same
file with `verimail_status`, `verimail_reasons`, `verimail_normalized`,
`verimail_suggestion` appended.

## Behaviour that matters

- **Never throws at the caller.** Resolver failures become `status: "unknown"`
  with reason `dns_error`.
- **Batch health probe.** Before a batch the service resolves
  `HEALTH_PROBE_DOMAIN` (default `gmail.com`); if that fails, every result is
  `unknown` instead of a false `invalid`. Exclude the probe when the network
  blocks that name.
- **Batch deadline.** `VERIFY_DEADLINE_MS` caps the whole request, so a large
  upload cannot outlive the HTTP connection. Unfinished lookups become
  `unknown` with `dns_error: deadline_exceeded`.
- **One lookup per domain** per request, at most 10 in flight.
- **Typo suggestions only when useful.** A domain that can receive mail is
  never second-guessed; a suggestion is made only for null MX / no mail server,
  and never when DNS failed.
- **SPF / DMARC.** For a domain that can receive mail, two TXT lookups report
  `checks.spf` / `checks.dmarc`. Information only: they never change a status.
- **Domain age (opt-in).** RDAP registration date; under 30 days adds
  `new_domain` (`risky`). Free-mail domains are skipped; failures change nothing.
- **Privacy.** Only the domain reaches DNS (and RDAP, when on). Addresses are never logged, never
  stored; the log line has method, path, status, bytes and duration only.
- **Rate limit.** Token bucket keyed on `X-Real-IP` when `TRUST_PROXY=true`
  (the Next.js route handlers set it), otherwise on the peer address. The Go
  port should stay private; otherwise a client can pick its own bucket.

## Data

`internal/verify/data/disposable-domains.txt` is a copy of the CC0 blocklist the
npm package ships. `npm run update:disposable` refreshes both copies;
`TestDisposableListMatchesTypeScriptPackage` fails if they drift.
