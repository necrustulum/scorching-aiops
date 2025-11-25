import { NextRequest, NextResponse } from 'next/server';

const BACKEND_URL =
  process.env.BACKEND_API_URL ||
  process.env.BACKENDAPIURL ||
  'http://webui-backend.platform-webui.svc:8000';

export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest) {
  const url = `${BACKEND_URL}/api/evaluation/summary`;

  try {
    const res = await fetch(url, { method: 'GET', cache: 'no-store' });
    const text = await res.text();

    return new NextResponse(text, {
      status: res.status,
      headers: {
        'Content-Type': res.headers.get('content-type') || 'application/json',
      },
    });
  } catch (e) {
    console.error('Error calling backend /api/evaluation/summary', e);
    return NextResponse.json(
      { detail: 'Failed to load evaluation summary' },
      { status: 500 },
    );
  }
}
