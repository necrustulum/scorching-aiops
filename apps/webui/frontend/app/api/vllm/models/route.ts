// apps/webui/frontend/app/api/vllm/models/route.ts
import { NextRequest, NextResponse } from 'next/server';

const BACKEND_URL =
  process.env.BACKEND_API_URL ||
  'http://webui-backend.platform-webui.svc:8000';

export const dynamic = 'force-dynamic';

// GET: список моделей (проксируем /api/vllm/models)
export async function GET() {
  try {
    const res = await fetch(`${BACKEND_URL}/api/vllm/models`, {
      method: 'GET',
      cache: 'no-store',
    });

    const text = await res.text();
    return new NextResponse(text, {
      status: res.status,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('Error calling backend /api/vllm/models (GET)', e);
    return NextResponse.json(
      { detail: 'Failed to list vLLM models' },
      { status: 500 },
    );
  }
}

// POST: pull модели (тело просто пробрасываем)
export async function POST(req: NextRequest) {
  try {
    const body = await req.text();

    const res = await fetch(`${BACKEND_URL}/api/vllm/models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });

    const text = await res.text();
    return new NextResponse(text, {
      status: res.status,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('Error calling backend /api/vllm/models (POST)', e);
    return NextResponse.json(
      { detail: 'Failed to pull vLLM model' },
      { status: 500 },
    );
  }
}

// DELETE: удаление модели (?model=...)
export async function DELETE(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const model = url.searchParams.get('model');
    if (!model) {
      return NextResponse.json(
        { detail: "Query parameter 'model' is required" },
        { status: 400 },
      );
    }

    const res = await fetch(
      `${BACKEND_URL}/api/vllm/models?model=${encodeURIComponent(model)}`,
      {
        method: 'DELETE',
        cache: 'no-store',
      },
    );

    const text = await res.text();
    return new NextResponse(text || 'OK', {
      status: res.status,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('Error calling backend /api/vllm/models (DELETE)', e);
    return NextResponse.json(
      { detail: 'Failed to delete vLLM model' },
      { status: 500 },
    );
  }
}
