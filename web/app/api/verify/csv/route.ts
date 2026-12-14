import { GO_API_URL, jsonResponse, upstreamError } from '@/lib/upstream';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await request.text();
    const upstream = await fetch(`${GO_API_URL}/api/verify/csv`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      cache: 'no-store',
    });
    return jsonResponse(await upstream.text(), upstream.status);
  } catch (error) {
    return upstreamError(error);
  }
}
