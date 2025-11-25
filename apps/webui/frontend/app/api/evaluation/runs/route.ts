import { NextResponse } from 'next/server';

const BACKEND_URL =
  process.env.BACKEND_API_URL ||
  'http://aiops-webui-backend.platform-webui.svc:8000';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const search = url.searchParams.toString();
  const backendUrl = `${BACKEND_URL}/api/evaluation/runs${
    search ? `?${search}` : ''
  }`;

  try {
    const res = await fetch(backendUrl, {
      // чтобы не кешировать список
      cache: 'no-store',
    });

    if (!res.ok) {
      const text = await res.text();
      console.error('Backend /api/evaluation/runs failed', res.status, text);
      // фронту важнее не падать, чем знать точную ошибку
      return NextResponse.json([], { status: res.status });
    }

    const data = await res.json();
    return NextResponse.json(data);
  } catch (e) {
    console.error('Error calling backend /api/evaluation/runs', e);
    return NextResponse.json([], { status: 500 });
  }
}
