# verimail

Lightweight email verification for Node.js, without SMTP. Works anywhere, including cloud hosts that block port 25. Ships with an MCP server so AI assistants can use it too.

**Status: 0.1.0, early.** The API may change before 1.0.

## What it checks

| Check | Example | Effect |
| --- | --- | --- |
| Syntax (RFC 5321 lengths, dot-atom) | `two..dots@x.com` | `invalid` |
| Domain has a mail server (MX, else A/AAAA) | `a@no-such-domain.tld` | `invalid` |
| Null MX (RFC 7505) | domain says "no mail here" | `invalid` |
| Disposable domain (~11k, CC0 list) | `x@mailinator.com` | `risky` |
| Role account | `info@`, `support@` | `risky` |
| Likely typo | `abu@gmial.com` → `abu@gmail.com` | suggestion (only when the domain cannot receive mail) |
| Free provider, mail host from MX | gmail, Google Workspace, Microsoft 365 | info only |
| SPF / DMARC published | `v=spf1 …`, `_dmarc` → `v=DMARC1` | info only (`checks.spf`, `checks.dmarc`) |
| Domain age over RDAP *(opt-in)* | registered 3 days ago | `risky` (`new_domain`) when under 30 days |

`likely_valid` means every check passed. It does **not** prove the mailbox exists: only an SMTP conversation can tell, and even that is unreliable for Gmail, Outlook and catch-all domains. DNS timeouts give `unknown`, never a crash.

## Install

```bash
npm install verimail
```

## Use

```ts
import { verifyEmail, verifyEmails } from 'verimail';

const r = await verifyEmail('sales@mailinator.com');
// { status: 'risky', reasons: ['disposable'], checks: {...} }

const typo = await verifyEmail('abu@gmial.com', { checkDns: false });
// { status: 'risky', reasons: ['possible_typo'], suggestion: 'abu@gmail.com', ... }

const many = await verifyEmails(['a@acme.io', 'b@acme.io'], {
  concurrency: 10,
  deadlineMs: 60_000,      // whole batch; late lookups read as `unknown`
  healthProbeDomain: 'gmail.com',
});
// each domain is looked up once

await verifyEmail('a@acme.io', { checkDns: false }); // offline: syntax, disposable, role, typo

await verifyEmail('a@acme.io', { checkDomainAge: true }); // + RDAP registration date
```

`checkDomainAge` is off by default because it sends the domain (never the
address) to `rdap.org` over HTTPS. Free-mail domains are never looked up, and
a failed or rate-limited lookup changes no verdict.

A typo suggestion is only made when the domain as written cannot receive
mail (null MX or no MX/A record). A domain with a working mail host is never
second-guessed, and nothing is suggested when DNS failed.

## CLI

```bash
npx verimail abu@example.com info@example.com
npx verimail --no-dns abu@example.com
npx verimail --domain-age abu@example.com
```

Exit code is `2` when any address is invalid.

```bash
npx verimail --csv leads.csv --out checked.csv
```

The email column is detected automatically and `verimail_status`, `verimail_reasons`, `verimail_normalized`, `verimail_suggestion` are appended.

## MCP server

Add to your MCP client config (Claude Desktop, Claude Code, Cursor):

```json
{
  "mcpServers": {
    "verimail": { "command": "npx", "args": ["-y", "-p", "verimail", "verimail-mcp"] }
  }
}
```

Tools: `verify_email` (one address) and `verify_emails` (up to 100, with a summary). Both are read-only and accept `checkDomainAge`.

## Development

```bash
npm install
npm test               # vitest, no network needed (DNS is faked)
npm run build
npm run update:disposable
```

## Repository layout

The npm package is the reference implementation. The same engine is also
reimplemented in Go, with a Next.js interface on top — same verdicts, same
reason codes, no SMTP anywhere.

```
src/                  the npm package (library, CLI, MCP server)
test/                 vitest suite, DNS faked
server/               Go API — standard library only
  internal/verify/    engine: syntax, punycode, MX, disposable, role, typo
  internal/api/       HTTP routes, CSV, rate limit
web/                  Next.js 16.5 App Router UI, proxies to the Go API
```

```bash
# API
cd server && go test ./... && go run ./cmd/server     # :8080

# UI
cd web && npm install && npm run dev                  # :3000

# or both at once
cd web && npm run dev:all
```

The Go service reads the same CC0 disposable list; a Go test fails if the two
copies drift. Neither service opens port 25.

## Data and licenses

- Disposable domains: [disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains), CC0 1.0.
- Role and provider lists: written for this package, MIT.

MIT © Abu Zahed 2026
