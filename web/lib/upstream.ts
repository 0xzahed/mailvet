/** Shared upstream config for both route handlers. */
export const GO_API_URL = (process.env.GO_API_URL ?? 'http://127.0.0.1:8080').replace(/\/$/, '');

export function upstreamError(error: unknown): Response {
  const detail = error instanceof Error ? error.message : 'unknown error';
  return Response.json(
    { error: `verification service unreachable (${detail})` },
    { status: 503 },
  );
}

export function jsonResponse(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}
