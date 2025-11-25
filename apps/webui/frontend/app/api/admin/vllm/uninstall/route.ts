// apps/webui/frontend/app/api/admin/vllm/uninstall/route.ts
import { NextResponse } from 'next/server';

const BACKEND_URL =
  process.env.BACKEND_API_URL ||
  'http://webui-backend.platform-webui.svc:8000';

export const dynamic = 'force-dynamic';

export async function DELETE() {
  try {
    const res = await fetch(`${BACKEND_URL}/api/admin/vllm/uninstall`, {
      method: 'DELETE',
      cache: 'no-store',
    });

    const text = await res.text();
    return new NextResponse(text, {
      status: res.status,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('Error calling backend /api/admin/vllm/uninstall', e);
    return NextResponse.json(
      { detail: 'Failed to uninstall vLLM' },
      { status: 500 },
    );
  }
}
