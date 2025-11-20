// apps/webui/frontend/app/api/approvals/route.ts
import { NextResponse } from 'next/server';

const BACKEND_URL =
  process.env.BACKEND_API_URL ||
  'http://aiops-webui-backend.platform-webui.svc:8000';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const res = await fetch(`${BACKEND_URL}/api/approvals`, {
      // чтобы не кешировать список
      cache: 'no-store',
    });

    if (!res.ok) {
      const text = await res.text();
      console.error('Backend /api/approvals failed', res.status, text);
      // фронту важнее не падать, чем знать точную ошибку
      return NextResponse.json([], { status: res.status });
    }

    const data = await res.json();
    return NextResponse.json(data);
  } catch (e) {
    console.error('Error calling backend /api/approvals', e);
    return NextResponse.json([], { status: 500 });
  }
}
