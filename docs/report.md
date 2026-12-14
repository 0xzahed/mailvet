# verimail — সম্পূর্ণ রিপোর্ট

> কী, কীভাবে কাজ করে, কীভাবে বানানো হয়েছে, আর কীভাবে চালাবেন।
> শেষ আপডেট: 2026-12-14 · সংস্করণ 0.1.0

## সূচি

1. [এক নজরে](#১-এক-নজরে)
2. [এন্ড-টু-এন্ড flow](#২-এন্ড-টু-এন্ড-flow)
3. [Verification pipeline](#৩-verification-pipeline--ধাপে-ধাপে)
4. [Status ঠিক হয় কীভাবে](#৪-status-ঠিক-হয়-কীভাবে)
5. [Batch behaviour](#৫-batch-behaviour-go)
6. [HTTP API](#৬-http-api)
7. [UI কীভাবে ব্যবহার করবেন](#৭-ui-কীভাবে-ব্যবহার-করবেন)
8. [চালানো](#৮-চালানো)
9. [কীভাবে বানানো হয়েছে](#৯-কীভাবে-বানানো-হয়েছে-build-order)
10. [কেন এভাবে ডিজাইন](#১০-কেন-এভাবে-ডিজাইন)
11. [সীমাবদ্ধতা](#১১-সীমাবদ্ধতা)
12. [পরের ধাপ](#১২-পরের-ধাপ)

---

## ১. এক নজরে

তিনটা অংশ, একই engine-এর দুইটা বাস্তবায়ন:

```
verimail/
├── src/  test/  scripts/     → npm package (library + CLI + MCP)   TypeScript
├── server/                   → HTTP API                        Go (stdlib only)
└── web/                      → UI                    Next.js 16.5 App Router
```

| অংশ | ভাষা | কাজ | টেস্ট |
|---|---|---|---|
| `src/` | TypeScript | library, `verimail` CLI, `verimail-mcp` | 121 (vitest) |
| `server/` | Go 1.23 | HTTP API, CSV, rate limit | 70 (`go test`) |
| `web/` | Next 16.5 + React 19 | paste / CSV UI | build + typecheck |

কোড: `src` 1,501 লাইন • `test` 1,154 • Go 2,768 • web 611 — মোট 52 ফাইল।

কোথাও SMTP client নেই, কোথাও port 25 খোলা হয় না। শুধু DNS (53) আর HTTP।

---

## ২. এন্ড-টু-এন্ড flow

```
ব্রাউজার
   │  POST /api/verify  { emails: [...], checkDns: true }
   ▼
Next.js route handler            web/app/api/verify/route.ts
   │  একই JSON, server-to-server (cache: no-store)
   ▼
Go API                           server/internal/api/handlers.go
   │  validate → limit → verify.Verify(ctx, emails, opts)
   ▼
Engine                           server/internal/verify/
   ├── syntax.go     → local@ascii-domain, error code
   ├── punycode.go   → münchen.de → xn--mnchen-3ya.de
   ├── data.go       → disposable / role / free / provider / typo
   └── dns.go        → MX → null MX → A/AAAA
   ▼
DNS resolver (system, 5s per query, 1 retry)
   ▼
[]Result + summary + durationMs  →  ব্রাউজার
```

ব্রাউজার কখনো Go service-এ সরাসরি কথা বলে না — Next route handler proxy করে, তাই API private address-এ থাকতে পারে।

---

## ৩. Verification pipeline — ধাপে ধাপে

প্রতিটা ঠিকানার উপর এই ক্রমে চেক চলে। প্রতিটা ফেইলিও **reason** হিসেবে জমা হয়, আগেরটা মুছে দেয় না।

### ৩.১ Syntax (`src/syntax.ts` ↔ `syntax.go`)

- trim → খালি হলে `empty`
- 254 অক্ষরের বেশি → `address_too_long`
- quote দিয়ে শুরু → `quoted_local_unsupported` (out of scope)
- whitespace → `invalid_syntax`
- শেষ `@` দিয়ে ভাগ; local > 64 → `local_too_long`; `..` / শুরু-শেষে `.` → `invalid_syntax`
- domain: `[`/`]` (IP literal) reject, 255+ → `domain_invalid`; তারপর punycode, প্রতি label ≤ 63, TLD ≥ 2 অক্ষর ও শুধু a–z
- `a@b` (dot নেই) → `domain_invalid`

Local-part-এর case **রাখা হয়**, domain lowercase + punycode হয়।
`Abu.X@Example.COM` → `Abu.X@example.com`

### ৩.২ MX + null MX + A/AAAA fallback (`dns.ts` ↔ `dns.go`)

```
MX query
 ├─ records আছে, সবগুলো "." বা ""        → null_mx        → invalid
 ├─ আসল record আছে                       → MX found
 ├─ NXDOMAIN (domain-ই নেই)              → no_mail_server → invalid
 ├─ NODATA (domain আছে, MX নেই)
 │    └─ A/AAAA query
 │         ├─ IP আছে                     → implicit MX (RFC 5321 §5.1)
 │         └─ কিছু নেই                   → no_mail_server → invalid
 └─ resolver ভেঙেছে / timeout            → dns_error      → unknown
```

দুটো absence আলাদা:

- **NXDOMAIN** — নামটাই নেই, তাই A/AAAA খোঁজার মানে নেই; সরাসরি `invalid`।
- **NODATA** — নাম আছে কিন্তু MX record নেই; তখনই A/AAAA fallback চলে।

Node-এ `ENOTFOUND` = NXDOMAIN, `ENODATA` = NODATA। `ETIMEOUT`/`ESERVFAIL` = "জানি না" (আমাদের দোষ), তাই `unknown`। Go-র stdlib এই দুই absence এক করে ফেলে (`IsNotFound`), তাই Go সর্বদা fallback চালায় — ফল একই, শুধু একটা বাড়তি query।

### ৩.৩ Offline signal (`data.go`)

- **Disposable** — 11,098 domain (CC0), subdomain-ও মেলে: `x.mailinator.com` ✓
- **Role account** — 44 টা (`info@`, `sales@`, `postmaster@`…), case-insensitive, `+tag` বাদ দিয়ে
- **Free provider** — 28 টা; শুধু তথ্য, status বদলায় না
- **Provider** — MX host দেখে 9টা fingerprint: `google`, `microsoft`, `zoho`, `yahoo`, `apple`, `proton`, `yandex`, `mailru`, `tencent`
- **Typo** — এক-edit দূরত্ব (insert / delete / substitute / adjacent swap) 12টা জনপ্রিয় domain-এর সঙ্গে; TLD typo `.con/.cmo/.comm → .com`
  - suggestion **শুধু** তখন, যখন domain-টা সত্যিই মেইল নিতে পারে না (null MX বা কোনো MX/A নেই)। যেকোনো কাজ করা mail host থাকলে domain-কে সন্দেহ করা হয় না, আর DNS fail করলে কিছু দাবি করা হয় না।

---

## ৪. Status ঠিক হয় কীভাবে

চারটা status, **সবচেয়ে খারাপটা জেতে**:

```
invalid  >  risky  >  unknown  >  likely_valid
```

| অবস্থা | status | reasons |
|---|---|---|
| syntax ভাঙা | `invalid` | `invalid_syntax` |
| null MX | `invalid` | `null_mx` |
| কোনো mail server নেই | `invalid` | `no_mail_server` |
| DNS উত্তর দেয়নি | `unknown` | `dns_error` |
| disposable / role (DNS off বা mail আছে) | `risky` | `disposable`, `role_account`, `possible_typo` |
| mail নেই + typo | `invalid` | `no_mail_server`/`null_mx` + `possible_typo` + suggestion |
| সব পাস | `likely_valid` | `[]` |

দুটো ইচ্ছাকৃত সিদ্ধান্ত:

- `unknown` কখনো `invalid`-এ নামে না — resolver ভাঙলে ব্যবহারকারীকে মিথ্যা "bad address" দেখানো হয় না।
- `risky` `unknown`-এর চেয়ে বেশি গুরুত্ব পায় (FR-10), তাই disposable + DNS down = `risky`, `unknown` নয়।

Typo ধরা পড়লে `suggestion` পুরো ঠিকানা হিসেবে আসে: `info@gmial.com` → `info@gmail.com`।

---

## ৫. Batch behaviour (Go)

```
১. প্রতিটা email-এর syntax → valid domain গুলো unique করা
২. health probe: gmail.com resolve
     └─ probe fail → সবাই unknown (dns_error), আর কোনো query নয়
৩. বাকি domain গুলো semaphore-এ, concurrency 10 (cap 100)
৪. প্রতি domain একবারই lookup, ফলাফল map-এ
৫. input order-এ result সাজানো
৬. deadline (API-তে 60s) শেষ হলে বাকি lookup `unknown` (dns_error: deadline_exceeded)
```

একই domain-এর ৩টা ঠিকানা = **১টা DNS query**। probe-টা এইজন্য যে CI/sandbox-এ DNS বন্ধ থাকলে 100টা address `invalid` না দেখিয়ে `unknown` দেখায়।

---

## ৬. HTTP API

Base: `http://127.0.0.1:8080`

| Method | Path | কাজ |
|---|---|---|
| GET | `/api/health` | liveness, list size, `smtp: false` |
| GET | `/api/meta` | providers, limits, accuracy caveat |
| POST | `/api/verify` | `{ emails, checkDns? }` → results + summary |
| POST | `/api/verify/csv` | raw `text/csv` **অথবা** `{ csv, checkDns?, column? }` |

### ৬.১ অনুরোধ

```bash
curl -s localhost:8080/api/verify -H 'content-type: application/json' \
  -d '{"emails":["abu@gmail.com","info@mailinator.com"]}'
```

### ৬.২ উত্তর

```json
{
  "summary": {"total":2,"invalid":0,"risky":1,"unknown":0,"likely_valid":1},
  "results": [
    {"email":"abu@gmail.com","normalized":"abu@gmail.com","status":"likely_valid",
     "reasons":[],
     "checks":{"syntax":{"valid":true,"normalized":"abu@gmail.com","local":"abu","domain":"gmail.com"},
               "mx":{"found":true,"records":[{"priority":5,"exchange":"gmail-smtp-in.l.google.com"}]},
               "disposable":false,"role":false,"freeProvider":true,"provider":"google"}}
  ],
  "durationMs": 58
}
```

### ৬.৩ CSV

মূল ফাইলের সঙ্গে ৪টা কলাম যোগ হয়:

```
name,email,verimail_status,verimail_reasons,verimail_normalized,verimail_suggestion
Abu,abu@yahooo.com,invalid,null_mx|possible_typo,abu@yahooo.com,abu@yahoo.com
Bot,info@acme.io,risky,role_account,info@acme.io,
```

### ৬.৪ Environment knobs

| Variable | Default | মানে |
|---|---|---|
| `PORT` | 8080 | listen port |
| `DNS_TIMEOUT_MS` | 5000 | প্রতি query, ১বার retry |
| `MAX_EMAILS` | 100 | প্রতি `/api/verify` |
| `MAX_CSV_ROWS` | 500 | প্রতি upload |
| `RATE_LIMIT_PER_MIN` | 60 | per-visitor token bucket |
| `TRUST_PROXY` | false | `X-Real-IP` বিশ্বাস করা (শুধু Next proxy-র পেছনে) |
| `VERIFY_DEADLINE_MS` | 60000 | পুরো batch-এর সিলিং |
| `HEALTH_PROBE_DOMAIN` | gmail.com | batch-এর আগে resolve করা নাম |
| `ALLOWED_ORIGIN` | *(খালি)* | শুধু direct browser call হলে |
| `GO_API_URL` | `http://127.0.0.1:8080` | web side-এ upstream |
| `UPSTREAM_TIMEOUT_MS` | 90000 | Next → Go এক request-এর সিলিং |

### ৬.৫ Safety rails

- body 2 MB cap
- panic recovery
- `Retry-After: 60` on 429
- unknown JSON field reject (`DisallowUnknownFields`)
- status 413 on limit overrun
- whole-batch deadline; বাকি lookup `unknown`, কখনো `invalid` নয়
- rate limit visitor-ভিত্তিক: Next `X-Real-IP` পাঠায়, Go শুধু `TRUST_PROXY=true` হলে সেটা বিশ্বাস করে

### ৬.৬ Privacy

লগে শুধু method, path, status, bytes, duration। কোনো ঠিকানা বা IP লেখা হয় না। DNS-এ শুধু **domain** যায়। IP শুধু in-memory rate-limit bucket-এর key হিসেবে থাকে।

---

## ৭. UI কীভাবে ব্যবহার করবেন

`http://localhost:3000`

1. **Paste addresses** — প্রতি লাইনে একটা, বা comma/semicolon দিয়ে। ডুপ্লিকেট নিজে বাদ যায়। `Ctrl/Cmd+Enter` = Verify।
2. **CSV file** — drag-drop বা click; email কলাম auto-detect হয় (header নাম দেখে, না পেলে cell-এর ৬০%+ email-এর মতো হলে সেই কলাম)।
3. **Check DNS** toggle — off করলে শুধু offline চেক (syntax, disposable, role, typo), নেটওয়ার্ক ছোঁয় না।
4. ফলাফল: ৪টা counter, প্রতি সারিতে status badge, reason chip, mail host, click-করা যায় এমন suggestion (কপি হয়), CSV mode-এ **Download CSV**।
5. উপরে pill: `DNS only · no SMTP`, service online/offline (health probe), `never sends mail`।
6. API বন্ধ থাকলে উপরে সতর্কবার্তা + **Retry** বাটন — চালানোর নির্দিষ্ট command সহ।

UI-তে লেখা সতর্কতা ইচ্ছাকৃত: `likely_valid` = সব চেক পাস, মেইলবক্স আছে এর প্রমাণ নয়।

---

## ৮. চালানো

### ডেভেলপমেন্ট

```bash
# একসাথে দুটোই
cd ~/verimail/web
npm install
npm run dev:all                     # API :8080 + UI :3000

# অথবা আলাদা:
cd ~/verimail/server && go run ./cmd/server     # terminal 1
cd ~/verimail/web && npm run dev                # terminal 2
```

### Production

```bash
cd ~/verimail/server
go build -o bin/verimail-api ./cmd/server
PORT=8080 ./bin/verimail-api

cd ~/verimail/web
npm run build
npm start
```

### npm package

```ts
import { verifyEmail, verifyEmails } from 'verimail';

await verifyEmail('sales@mailinator.com');
// { status: 'risky', reasons: ['disposable'], ... }

await verifyEmail('abu@gmial.com', { checkDns: false });
// { status: 'risky', reasons: ['possible_typo'], suggestion: 'abu@gmail.com', ... }

await verifyEmails(list, {
  concurrency: 10,
  deadlineMs: 60_000,
  healthProbeDomain: 'gmail.com',
});
await verifyEmail('a@acme.io', { checkDns: false });
```

### CLI

```bash
verimail abu@gmail.com
verimail --no-dns a@b.co
verimail --csv leads.csv > checked.csv
verimail --csv - --out checked.csv
```

### MCP (Claude / Cursor config)

```json
{"mcpServers":{"verimail":{"command":"npx","args":["-y","-p","verimail","verimail-mcp"]}}}
```

Tools: `verify_email`, `verify_emails` (100 cap, summary সহ), দুটোই read-only।

---

## ৯. কীভাবে বানানো হয়েছে (build order)

1. **TypeScript engine আগে** — syntax → punycode → DNS → data lists → status aggregation। DNS fake করে 121 টেস্ট, নেটওয়ার্ক ছাড়াই।
2. **Parity fixture** — `test/helpers.ts`-এর fake resolver/zone semantics Go-তে `fake_test.go` হিসেবে পোর্ট করা হয়েছে, যাতে দুই engine একই ইনপুটে একই output দেয়।
3. **Go engine** — হুবহু একই status/reason/model, শুধু stdlib (`net`, `embed`, `encoding/csv`)। punycode RFC 3492 হাতে লেখা, known vector দিয়ে টেস্ট (`mnchen-3ya`, `bcher-kva`)।
4. **Go API** — routes + middleware (log → CORS → limits → recover)।
5. **Data sync guard** — Go-তে embedded disposable list বনাম `src/data/...` byte-compare টেস্ট; drift হলে টেস্ট fail।
6. **Next.js** — route handler proxy → client page। `tsc --noEmit` + production build দুটোই clean।
7. **End-to-end যাচাই** — আসল DNS (`abu@gmail.com` → `likely_valid`/`google`), CSV upload, `npm pack` + install in temp dir, MCP over real stdio, headless Chrome screenshot।

### Quality gates (সর্বশেষ রানে)

- TS: 121/121 ✓
- Go: 70/70, `-race` clean, `go vet` clean ✓
- web: typecheck ও build ✓
- `npm audit`: 0 vulnerabilities
- packed size: 82.3 kB / 36 files (NFR-10: ≤100 kB)

---

## ১০. কেন এভাবে ডিজাইন

| সিদ্ধান্ত | কারণ |
|---|---|
| **SMTP নেই** | port 25 বেশিরভাগ cloud-এ blocked; আর SMTP probe-ও Gmail/Outlook/catch-all-এ মিথ্যা বলে। তাই দাবিটাই ছোট রাখা: "যোগাযোগযোগ্য domain, ব্যবহারযোগ্য syntax" |
| **`unknown` আলাদা** | resolver ব্যর্থতা ঠিকানার দোষ নয়। নাহলে outage-এ পুরো lead list "invalid" হয়ে যায় |
| **gmail.com health probe** | একই কারণে, batch-level fail-fast |
| **প্রতি domain এক lookup** | 10k lead-এ 10k নয়, ~2k query |
| **শুধু domain DNS-এ যায়** | privacy; local-part কোথাও leak হয় না |
| **দুই implementation** | npm ব্যবহারকারী Node-এ পায়, deployment পায় single Go binary; একই contract |
| **list embed (Go)** | runtime-এ ফাইল খোঁজার ঝামেলা নেই, Docker-এ একটা binary-ই যথেষ্ট |
| **typo শুধু ভাঙা ঠিকানায়** | কাজ করা বিদেশি `.co` domain-কে ভুলভাবে `risky` বলা বন্ধ |
| **NXDOMAIN vs NODATA** | যে নাম নেই তার জন্য A/AAAA query অপচয় নয়; ফলাফল একই |
| **deadline** | 500-row upload ব্রাউজার/Next timeout-এর আগেই উত্তর দেয় |
| **visitor-ভিত্তিক rate limit** | proxy-র পেছনে সবাই এক bucket-এ পড়ে না |

---

## ১১. সীমাবদ্ধতা

- Mailbox-এর অস্তিত্ব প্রমাণ করে না — শুধু SMTP পারে, তাও নির্ভরযোগ্যভাবে না।
- Catch-all, greylisting, temporary DNS failure ধরা যায় না।
- `yahooo.com`-এর আসলে **null MX আছে** — তাই DNS on থাকলে `invalid` + suggestion আসে, `risky` নয় (offline মোডে `risky`)। এটা bug নয়, বাস্তব DNS।
- Punycode শুধু encode করে (IDNA2008 mapping/validation সম্পূর্ণ নয়); emoji/ZWJ domain reject হতে পারে। punycode TLD (`xn--…`) সমর্থিত।
- Go stdlib NXDOMAIN আর NODATA আলাদা করে না, তাই Go-তে missing name-এর জন্যও একটা বাড়তি A/AAAA query যায় (ফলাফল অভিন্ন)।
- `TRUST_PROXY=true` না দিলে Next-এর পাঠানো `X-Real-IP` উপেক্ষিত হয়; আর Next সরাসরি internet-এ খোলা থাকলে client নিজের IP header বানিয়ে rate limit bypass করতে পারে — তাই Go port private রাখুন।
- Web-এ account/history/database নেই; reload-এ result মুছে যায়।
- SRS §7-এ "Web UI out of scope" ছিল — সেটা সচেতনভাবে override করা হয়েছে; SRS revise করলে এই লাইনটা বদলাতে হবে।

---

## ১২. পরের ধাপ

```bash
cd ~/verimail
git log --oneline          # a7bb887 npm package, ba8b27f Go + web

# publish (npm auth দরকার)
npm publish

# GitHub repo (gh auth দরকার)
gh repo create verimail --public --source=. --push
```

Deploy করলে সাধারণত: Go binary এক জায়গায় (`ALLOWED_ORIGIN` খালি রেখে), Next আলাদা জায়গায় `GO_API_URL` দিয়ে — অথবা একই host-এ Next-এর reverse proxy-র পেছনে। কোনো firewall rule-এ port 25 খোলার দরকার নেই, কারণ কোডে সেটা নেই।
