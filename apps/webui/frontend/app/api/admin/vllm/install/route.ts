// apps/webui/frontend/app/api/admin/vllm/install/route.ts
import { NextResponse } from 'next/server';

const BACKEND_URL =
  process.env.BACKEND_API_URL ||
  'http://webui-backend.platform-webui.svc:8000';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    const res = await fetch(`${BACKEND_URL}/api/admin/vllm/install`, {
      method: 'POST',
      cache: 'no-store',
    });

    const text = await res.text();
    return new NextResponse(text, {
      status: res.status,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('Error calling backend /api/admin/vllm/install', e);
    return NextResponse.json(
      { detail: 'Failed to install vLLM' },
      { status: 500 },
    );
  }
}
