/** Shared upstream config for the route handlers. */
export const GO_API_URL = (process.env.GO_API_URL ?? 'http://127.0.0.1:8080').replace(/\/$/, '');

/** A batch is capped in Go too; this is the hard stop for the proxy. */
export const UPSTREAM_TIMEOUT_MS = Number(process.env.UPSTREAM_TIMEOUT_MS ?? 90_000);

const UNREACHABLE = /ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH|fetch failed|socket hang up/i;
const TIMED_OUT = /timeout|timed out|aborted/i;

/**
 * The visitor's address, as seen by the platform in front of Next.
 * Forwarded to Go as X-Real-IP so the rate limiter keys on the visitor
 * instead of on this proxy process.
 */
export function clientIp(request: Request): string {
  const real = request.headers.get('x-real-ip')?.trim();
  if (real) return real;

  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return '';
}

/** Proxies one request to the Go service with a timeout and the visitor IP. */
export async function upstreamFetch(
  path: string,
  init: RequestInit,
  request?: Request,
): Promise<Response> {
  const headers = new Headers(init.headers);

  if (request) {
    const ip = clientIp(request);
    if (ip) headers.set('x-real-ip', ip);
  }

  return fetch(`${GO_API_URL}${path}`, {
    ...init,
    headers,
    cache: 'no-store',
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
}

/** Turns a failed upstream call into a message a human can act on. */
export function upstreamError(error: unknown): Response {
  const detail = error instanceof Error ? error.message : String(error);

  if (TIMED_OUT.test(detail)) {
    return Response.json(
      {
        error: `The verification API did not answer within ${Math.round(UPSTREAM_TIMEOUT_MS / 1000)}s. Try a smaller batch.`,
        code: 'api_timeout',
        upstream: GO_API_URL,
      },
      { status: 504 },
    );
  }

  if (UNREACHABLE.test(detail)) {
    return Response.json(
      {
        error: `The verification API is not running at ${GO_API_URL}. Start it with "cd server && go run ./cmd/server", or run "npm run dev:all" from web/ to start both.`,
        code: 'api_unreachable',
        upstream: GO_API_URL,
      },
      { status: 503 },
    );
  }

  return Response.json(
    { error: `The verification API failed: ${detail}`, code: 'api_error', upstream: GO_API_URL },
    { status: 502 },
  );
}

export function jsonResponse(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}
