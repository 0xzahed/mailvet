# verimail web

A small Next.js 16.5 interface for the verimail API: paste addresses or drop a
CSV, get the four-step verdict with reasons, mail host and typo suggestions.

The browser never talks to the Go service directly — route handlers under
`app/api/*` proxy to it, so the API stays on a private address.

## Run

```bash
cd server && go run ./cmd/server        # terminal 1 — :8080
cd web && npm install && npm run dev    # terminal 2 — :3000
```

`GO_API_URL` overrides the upstream (default `http://127.0.0.1:8080`).

```bash
npm run build && npm start   # production
npm run typecheck
```

## What it does not do

No accounts, no history, no database. The page holds results in memory only;
reloading forgets them. Nothing is sent and no SMTP port is opened.

`likely_valid` is repeated in the UI on purpose: every check passed, the
mailbox is still unproven.
