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
    if (!res.ok) {
      // Backend жив, но вернул ошибку → в UI лучше показать "пусто", чем падать
      console.error('Backend /api/evaluation/summary error', res.status);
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
    console.error('Error calling backend /api/evaluation/summary', e);
    // Backend совсем не доступен → тоже отдаём пустой список
    return NextResponse.json([], { status: 200 });
  }
}
