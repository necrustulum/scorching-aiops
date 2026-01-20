import { NextResponse } from 'next/server';

const BACKEND_URL =
  process.env.BACKEND_URL ||
  'http://aiops-backend-dev:8000';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const res = await fetch(`${BACKEND_URL}/api/evaluation/summary`, {
      cache: 'no-store',
    });

    if (!res.ok) {
      const text = await res.text();
      console.error('Backend /api/evaluation/summary failed', res.status, text);
      return NextResponse.json([], { status: res.status });
    }

    const data = await res.json();
    return NextResponse.json(data);
  } catch (e) {
    console.error('Error calling backend /api/evaluation/summary', e);
    return NextResponse.json([], { status: 500 });
  }
}
