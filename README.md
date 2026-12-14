<div align="center">

# mailvet

**Verify email addresses without sending a single email.**

Syntax, mail servers, SPF/DMARC, disposable domains, role accounts, typos and domain age.
DNS only: no SMTP, no port 25. Library, CLI, MCP server, Go API and web app.

[![License: MIT](https://img.shields.io/badge/license-MIT-dc2626.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%E2%89%A518.18-dc2626.svg)
![Go](https://img.shields.io/badge/go-1.23-dc2626.svg)
![No SMTP](https://img.shields.io/badge/SMTP-never-dc2626.svg)
![Status](https://img.shields.io/badge/status-0.1.0%20early-555.svg)

![mailvet web app](https://raw.githubusercontent.com/0xzahed/mailvet/main/docs/images/hero.png)

</div>

---

## Contents

- [Why mailvet](#why-mailvet)
- [What it checks](#what-it-checks)
- [The four results](#the-four-results)
- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [Node.js library](#nodejs-library)
- [Command line](#command-line)
- [MCP server for AI assistants](#mcp-server-for-ai-assistants)
- [HTTP API](#http-api)
- [Run in production](#run-in-production)
- [Configuration](#configuration)
- [Project structure](#project-structure)
- [Development](#development)
- [Limits, honestly](#limits-honestly)
- [Data and license](#data-and-license)

---

## Why mailvet

Bad addresses cost you: bounced welcome emails, fake sign-ups, burned sender reputation.
Most checkers open an SMTP connection to "ask" the mail server, which is blocked on most
cloud hosts and unreliable anyway (Gmail, Outlook and catch-all domains say "yes" to
everything).

mailvet takes the honest route: it checks everything that **can** be known without
sending mail, and tells you exactly why it reached each verdict.

- **Never sends mail.** No SMTP client anywhere in the code. Works on any host.
- **Never lies about outages.** A DNS failure reads as `unknown`, never `invalid`.
- **Private.** Only the domain is looked up. Addresses are never logged or stored.
- **Fast.** Each domain is resolved once per batch; 10,000 addresses check offline in under a second.

## What it checks

| Check | Example | Effect |
| --- | --- | --- |
| Syntax (RFC 5321 lengths, dot-atom, punycode) | `two..dots@x.com` | `invalid` |
| Mail server (MX, else A/AAAA fallback) | `a@no-such-domain.tld` | `invalid` |
| Null MX (RFC 7505) | domain says "no mail here" | `invalid` |
| Disposable domain (11,098, CC0 list) | `x@mailinator.com` | `risky` |
| Role account (44 names) | `info@`, `support@` | `risky` |
| Likely typo | `abu@yahooo.com` → `abu@yahoo.com` | suggestion, when the domain cannot get mail |
| Domain age over RDAP *(opt-in)* | registered 3 days ago | `risky` (`new_domain`) under 30 days |
| SPF / DMARC published | `v=spf1 …`, `_dmarc` → `v=DMARC1` | information only |
| Free provider, mail host | Gmail, Google Workspace, Microsoft 365 | information only |

![How it works](https://raw.githubusercontent.com/0xzahed/mailvet/main/docs/images/how-it-works.png)

## The four results

The worst result wins: `invalid` > `risky` > `unknown` > `likely_valid`.
Every reason that applies is reported, not just the first one.

| Status | Meaning | Reasons |
| --- | --- | --- |
| `invalid` | Mail cannot be delivered | `invalid_syntax`, `no_mail_server`, `null_mx` |
| `risky` | Deliverable, but sending is a risk | `disposable`, `role_account`, `possible_typo`, `new_domain` |
| `unknown` | DNS did not answer, nothing is claimed | `dns_error` |
| `likely_valid` | Every check passed | none |

> **`likely_valid` is not proof that the mailbox exists.** Only an SMTP conversation can
> test that, and even SMTP is unreliable for Gmail, Outlook and catch-all domains. For 100%
> proof, send a confirmation link (double opt-in).

## Screenshots

<table>
  <tr>
    <td width="62%"><img src="https://raw.githubusercontent.com/0xzahed/mailvet/main/docs/images/results.png" alt="Bulk results with summary and per-check details"></td>
    <td width="38%"><img src="https://raw.githubusercontent.com/0xzahed/mailvet/main/docs/images/mobile.png" alt="mailvet on a phone"></td>
  </tr>
  <tr>
    <td>Bulk results: summary cards that filter the list, per-check details</td>
    <td>Works on mobile</td>
  </tr>
</table>

**Typo detection**: `abu@yahooo.com` refuses mail (null MX), so mailvet suggests `abu@yahoo.com`:

![Typo suggestion](https://raw.githubusercontent.com/0xzahed/mailvet/main/docs/images/typo.png)

**Features at a glance**

![Features](https://raw.githubusercontent.com/0xzahed/mailvet/main/docs/images/features.png)

## Quick start

Requirements: **Node.js 20.9+** (the web app; the library alone needs 18.18+) and **Go 1.23+**.

```bash
git clone https://github.com/0xzahed/mailvet.git
cd mailvet/web
npm install
npm run dev:all          # Go API on :8080 + web app on :3000
```

Open <http://localhost:3000>. Paste addresses, upload a CSV, or check one at a time.

## Node.js library

```bash
npm install mailvet
```

```ts
import { verifyEmail, verifyEmails } from 'mailvet';

const r = await verifyEmail('sales@mailinator.com');
// { status: 'risky', reasons: ['disposable', 'role_account'], checks: {...} }

const typo = await verifyEmail('abu@yahooo.com');
// { status: 'invalid', reasons: ['null_mx', 'possible_typo'], suggestion: 'abu@yahoo.com' }

const many = await verifyEmails(['a@acme.io', 'b@acme.io'], {
  concurrency: 10,          // parallel DNS lookups (max 100)
  deadlineMs: 60_000,       // whole batch; late lookups read as `unknown`
  checkDomainAge: true,     // RDAP registration date (sends the domain to rdap.org)
});

await verifyEmail('a@acme.io', { checkDns: false }); // offline: syntax, lists, typos
```

| Option | Default | Meaning |
| --- | --- | --- |
| `checkDns` | `true` | MX, null MX, A/AAAA, SPF, DMARC. `false` = no network at all |
| `checkDomainAge` | `false` | RDAP lookup; under 30 days adds `new_domain` |
| `timeoutMs` | `5000` | per DNS query, retried once |
| `deadlineMs` | none | cap for the whole call |
| `concurrency` | `10` | batch only, 1 to 100 |
| `healthProbeDomain` | `gmail.com` | resolved first, so a dead resolver gives `unknown` |
| `resolver` | system | inject your own DNS (tests, custom servers) |

`verifyEmail` and `verifyEmails` never throw. Also exported: `verifyCsv`, `checkSyntax`,
`isDisposable`, `isRoleAccount`, `suggestDomain`, `lookupDomain` and the TypeScript types.

## Command line

```bash
npx mailvet abu@example.com info@example.com      # JSON array to stdout
npx mailvet --no-dns abu@example.com              # offline checks only
npx mailvet --domain-age abu@example.com          # add the RDAP age check
npx mailvet --csv leads.csv --out checked.csv     # CSV in, CSV out
```

The email column is detected automatically, and `mailvet_status`, `mailvet_reasons`,
`mailvet_normalized` and `mailvet_suggestion` are appended.

| Exit code | Meaning |
| --- | --- |
| `0` | no address is invalid |
| `1` | usage error or unreadable file |
| `2` | at least one address is invalid |

## MCP server for AI assistants

Let Claude Desktop, Claude Code, Cursor or any MCP client check addresses for you:

```json
{
  "mcpServers": {
    "mailvet": { "command": "npx", "args": ["-y", "-p", "mailvet", "mailvet-mcp"] }
  }
}
```

Tools: `verify_email` (one address) and `verify_emails` (up to 100, or CSV text, with a
summary). Both are read-only and accept `checkDns` and `checkDomainAge`.

## HTTP API

The Go service (standard library only) powers the web app and can be used on its own.

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| `GET` | `/api/health` | | status, version, list size |
| `GET` | `/api/meta` | | providers, reasons, limits |
| `POST` | `/api/verify` | `{ "emails": [...], "checkDns"?, "checkDomainAge"? }` | results + summary |
| `POST` | `/api/verify/csv` | raw `text/csv`, or `{ "csv", "checkDns"?, "checkDomainAge"?, "column"? }` | results + annotated CSV |

```bash
curl -s localhost:8080/api/verify \
  -H 'content-type: application/json' \
  -d '{"emails":["abu@gmail.com","info@mailinator.com"]}'
```

```json
{
  "summary": { "total": 2, "invalid": 0, "risky": 1, "unknown": 0, "likely_valid": 1 },
  "results": [ { "email": "abu@gmail.com", "status": "likely_valid", "reasons": [], "checks": { "...": "..." } } ],
  "durationMs": 58
}
```

Safety rails: 2 MB body cap, unknown JSON fields rejected, per-visitor rate limit,
whole-batch deadline, panic recovery. Full details in [server/README.md](server/README.md).

## Run in production

```bash
# 1. API: one static binary
cd server
go build -trimpath -ldflags="-s -w" -o bin/mailvet-api ./cmd/server
PORT=8080 TRUST_PROXY=true ./bin/mailvet-api

# 2. Web app: Next.js standalone build
cd ../web
npm ci && npm run build
cp -r .next/static .next/standalone/.next/
PORT=3000 GO_API_URL=http://127.0.0.1:8080 node .next/standalone/server.js
```

The browser only talks to the web app; its route handlers proxy to the API, so keep the
API port private. No firewall rule for port 25 is needed: the code never uses it.

## Configuration

**API** (`server/`)

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | listen port |
| `DNS_TIMEOUT_MS` | `5000` | per query, retried once |
| `VERIFY_DEADLINE_MS` | `60000` | whole-batch ceiling |
| `MAX_EMAILS` | `100` | addresses per `/api/verify` |
| `MAX_CSV_ROWS` | `500` | rows per CSV upload |
| `RATE_LIMIT_PER_MIN` | `60` | POSTs per visitor per minute |
| `TRUST_PROXY` | `false` | trust `X-Real-IP` (only behind the web app) |
| `CHECK_DOMAIN_AGE` | `false` | default for `checkDomainAge` |
| `HEALTH_PROBE_DOMAIN` | `gmail.com` | resolved before each batch |
| `ALLOWED_ORIGIN` | empty | only if a browser calls the API directly |

**Web app** (`web/`)

| Variable | Default | Meaning |
| --- | --- | --- |
| `GO_API_URL` | `http://127.0.0.1:8080` | where the API runs |
| `UPSTREAM_TIMEOUT_MS` | `90000` | cap for one proxied request |

## Project structure

```
mailvet/
├── src/                  npm package: library, CLI (mailvet), MCP server (mailvet-mcp)
├── test/                 vitest suite, DNS faked, 138 tests
├── server/               Go API, standard library only
│   ├── cmd/server/       entry point
│   └── internal/
│       ├── verify/       engine: syntax, punycode, DNS, lists, typos, RDAP
│       └── api/          routes, CSV, rate limit
├── web/                  Next.js 16 web app (proxies to the API)
│   ├── app/              landing page, verifier, route handlers
│   └── lib/              shared types and helpers
├── scripts/              build helpers, disposable-list updater, MCP smoke test
└── docs/                 report and screenshots
```

The TypeScript package is the reference implementation. The Go engine mirrors it with the
same verdicts and reason codes, and a Go test fails if the two disposable lists drift apart.

![Developers](https://raw.githubusercontent.com/0xzahed/mailvet/main/docs/images/developers.png)

## Development

```bash
npm install && npm test                  # 138 TypeScript tests, no network needed
npm run typecheck && npm run build

cd server && go test -race ./...         # Go engine + API tests
cd web && npm run typecheck && npm run build

npm run update:disposable                # refresh the CC0 disposable list
```

## Limits, honestly

- It cannot prove a mailbox exists. Nothing can without sending mail.
- Catch-all domains, greylisting and full mailboxes cannot be detected without SMTP.
- Domain age depends on public RDAP; when a registry gives no date, nothing changes.
- Punycode is encode-only (no full IDNA2008 mapping); unusual emoji domains may be rejected.
- The web app keeps no history: reload and the results are gone.

## Data and license

- Disposable domains: [disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains), CC0 1.0.
- Role and provider lists: written for this project, MIT.

MIT © 2026 Abu Zahed
