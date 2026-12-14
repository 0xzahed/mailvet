import { upstreamError, upstreamFetch } from '@/lib/upstream';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  try {
    const upstream = await upstreamFetch('/api/health', { method: 'GET' });
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  } catch (error) {
    return upstreamError(error);
  }
}
