# verimail web

A small Next.js 16.5 interface for the verimail API: paste addresses or drop a
CSV, get the four-step verdict with reasons, mail host and typo suggestions.

The browser never talks to the Go service directly — route handlers under
`app/api/*` proxy to it, so the API stays on a private address.

## Run

```bash
npm install
npm run dev:all      # starts the Go API (:8080) and Next (:3000) together
```

Or one at a time:

```bash
cd ../server && go run ./cmd/server     # terminal 1 — :8080
cd web && npm run dev                   # terminal 2 — :3000
```

`GO_API_URL` overrides the upstream (default `http://127.0.0.1:8080`).
`UPSTREAM_TIMEOUT_MS` caps one proxied batch (default `90000`).

The route handlers forward the visitor as `X-Real-IP`; run the API with
`TRUST_PROXY=true` so the rate limiter keys on the visitor instead of on the
Next process. Keep the Go port private.

```bash
npm run build && npm start   # production
npm run typecheck
```

## What it does not do

No accounts, no history, no database. The page holds results in memory only;
reloading forgets them. Nothing is sent and no SMTP port is opened.

`likely_valid` is repeated in the UI on purpose: every check passed, the
mailbox is still unproven.

If the API is down, the page shows a banner with the exact command to start
it, plus a retry button — the browser never talks to the Go service directly.
