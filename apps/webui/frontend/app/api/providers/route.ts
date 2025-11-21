// apps/webui/frontend/app/api/providers/route.ts
import { NextRequest, NextResponse } from "next/server";

const BACKEND_URL =
  process.env.BACKENDAPIURL ||
  "http://webui-backend.platform-webui.svc.cluster.local:8000";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest) {
  try {
    const res = await fetch(`${BACKEND_URL}/api/providers`, {
      method: "GET",
      cache: "no-store",
    });

    const text = await res.text();
    return new NextResponse(text, {
      status: res.status,
      headers: { "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("Error calling backend /api/providers (GET):", e);
    return NextResponse.json(
      { detail: "Failed to load providers" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    const res = await fetch(`${BACKEND_URL}/api/providers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    const text = await res.text();
    return new NextResponse(text, {
      status: res.status,
      headers: { "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("Error calling backend /api/providers (POST):", e);
    return NextResponse.json(
      { detail: "Failed to save provider configuration" },
      { status: 500 },
    );
  }
}
