// apps/webui/frontend/app/api/metrics/timeseries/route.ts
import { NextRequest, NextResponse } from 'next/server';

const BACKEND_URL =
  process.env.BACKEND_API_URL || process.env.BACKENDAPIURL || 'http://webui-backend.platform-webui.svc:8000';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const search = req.nextUrl.searchParams.toString();
  const url = `${BACKEND_URL}/api/metrics/timeseries${search ? `?${search}` : ''}`;

  try {
    const res = await fetch(url, { method: 'GET', cache: 'no-store' });
    const text = await res.text();
    return new NextResponse(text, {
      status: res.status,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('Error calling backend /api/metrics/timeseries', e);
    return NextResponse.json({ detail: 'Failed to load metrics timeseries' }, { status: 500 });
  }
}
