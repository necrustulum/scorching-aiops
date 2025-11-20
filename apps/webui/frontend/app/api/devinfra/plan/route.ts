// apps/webui/frontend/app/api/devinfra/plan/route.ts
import { NextRequest, NextResponse } from 'next/server';

const BACKEND_URL =
  process.env.BACKEND_API_URL ||
  'http://aiops-webui-backend.platform-webui.svc:8000';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    const res = await fetch(`${BACKEND_URL}/api/devinfra/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      console.error('Backend /api/devinfra/plan failed', res.status, text);
      return NextResponse.json(
        { detail: 'Failed to generate plan' },
        { status: res.status },
      );
    }

    const data = await res.json();
    return NextResponse.json(data);
  } catch (e) {
    console.error('Error calling backend /api/devinfra/plan', e);
    return NextResponse.json(
      { detail: 'Internal error while generating plan' },
      { status: 500 },
    );
  }
}
