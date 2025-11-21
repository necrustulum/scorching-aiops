// apps/webui/frontend/app/api/providers/route.ts
import { NextRequest, NextResponse } from 'next/server';

const BACKEND_URL =
  process.env.BACKEND_API_URL ||
  'http://webui-backend.platform-webui.svc:8000';

export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest) {
  try {
    const res = await fetch(`${BACKEND_URL}/api/providers`, {
      method: 'GET',
    });

    const text = await res.text();

    return new NextResponse(text, {
      status: res.status,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('Error calling backend /api/providers', e);
    return NextResponse.json(
      { detail: 'Failed to load providers' },
      { status: 500 },
    );
  }
}
