import { NextRequest, NextResponse } from "next/server";

const BACKEND_URL =
  process.env.BACKEND_API_URL ||
  process.env.BACKENDAPIURL ||
  "http://webui-backend.platform-webui.svc:8000";

export const dynamic = "force-dynamic";

// ✅ ИСПРАВЛЕНО: params теперь Promise [web:500]
export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  // ✅ Await params
  const { id } = await context.params;
  const url = `${BACKEND_URL}/api/incidents/${id}/rca`;

  try {
    const res = await fetch(url, { method: "GET", cache: "no-store" });
    const text = await res.text();

    return new NextResponse(text, {
      status: res.status,
      headers: { "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("Error calling backend /api/incidents/{id}/rca", e);
    return NextResponse.json(
      { detail: "Failed to load RCA graph" },
      { status: 500 },
    );
  }
}
