import { GO_API_URL, jsonResponse, upstreamError } from '@/lib/upstream';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  try {
    const upstream = await fetch(`${GO_API_URL}/api/health`, { cache: 'no-store' });
    return jsonResponse(await upstream.text(), upstream.status);
  } catch (error) {
    return upstreamError(error);
  }
}
