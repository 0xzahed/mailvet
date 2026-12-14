import { upstreamError, upstreamFetch } from '@/lib/upstream';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await request.text();
    const upstream = await upstreamFetch(
      '/api/verify/csv',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      },
      request,
    );
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  } catch (error) {
    return upstreamError(error);
  }
}
