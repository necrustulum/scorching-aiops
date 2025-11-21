import { NextRequest, NextResponse } from 'next/server';

const BACKEND_URL =
  process.env.BACKEND_API_URL ||
  'http://webui-backend.platform-webui.svc:8000';

export const dynamic = 'force-dynamic';

export async function POST(_req: NextRequest) {
  try {
    const res = await fetch(`${BACKEND_URL}/api/admin/ollama/install`, {
      method: 'POST',
    });

    const text = await res.text();
    return new NextResponse(text, {
      status: res.status,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('Error calling backend /api/admin/ollama/install', e);
    return NextResponse.json(
      { detail: 'Internal error while installing Ollama' },
      { status: 500 },
    );
  }
}
