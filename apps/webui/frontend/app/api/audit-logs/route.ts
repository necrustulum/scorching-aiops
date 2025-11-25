import { NextResponse } from 'next/server';

const BACKEND_URL =
  process.env.BACKEND_API_URL ||
  'http://aiops-webui-backend.platform-webui.svc:8000';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const search = url.searchParams.toString();
  const backendUrl = `${BACKEND_URL}/api/audit-logs${
    search ? `?${search}` : ''
  }`;

  try {
    const res = await fetch(backendUrl, {
      cache: 'no-store',
    });

    if (!res.ok) {
      const text = await res.text();
      console.error('Backend /api/audit-logs failed', res.status, text);
      return NextResponse.json([], { status: res.status });
    }

    const data = await res.json();
    return NextResponse.json(data);
  } catch (e) {
    console.error('Error calling backend /api/audit-logs', e);
    return NextResponse.json([], { status: 500 });
  }
}
