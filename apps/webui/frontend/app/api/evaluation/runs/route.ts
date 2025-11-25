import { NextRequest, NextResponse } from 'next/server';

const BACKEND_URL =
  process.env.BACKEND_API_URL ||
  process.env.BACKENDAPIURL ||
  'http://webui-backend.platform-webui.svc:8000';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const search = req.nextUrl.searchParams.toString();
  const url = `${BACKEND_URL}/api/evaluation/runs${search ? `?${search}` : ''}`;

  try {
    const res = await fetch(url, { method: 'GET', cache: 'no-store' });
    if (!res.ok) {
      console.error('Backend /api/evaluation/runs error', res.status);
      return NextResponse.json([], { status: 200 });
    }
    const text = await res.text();

    return new NextResponse(text, {
      status: 200,
      headers: {
        'Content-Type': res.headers.get('content-type') || 'application/json',
      },
    });
  } catch (e) {
    console.error('Error calling backend /api/evaluation/runs', e);
    return NextResponse.json([], { status: 200 });
  }
}
