import { NextRequest, NextResponse } from "next/server";

const BACKEND_BASE =
  process.env.BACKEND_BASE_URL ||
  "http://webui-backend.platform-webui.svc:8000";

export const dynamic = "force-dynamic";

// ✅ ИСПРАВЛЕНО: params теперь Promise [web:500]
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  // ✅ Await params перед использованием
  const { id } = await params;

  const target = `${BACKEND_BASE}/api/incidents/${encodeURIComponent(
    id,
  )}/agent-audit`;

  try {
    const res = await fetch(target, { cache: "no-store" });
    const text = await res.text();

    return new NextResponse(text, {
      status: res.status,
      headers: {
        "content-type": res.headers.get("content-type") || "application/json",
      },
    });
  } catch (error) {
    console.error("Error fetching agent audit:", error);
    return NextResponse.json(
      { detail: "Failed to fetch agent audit" },
      { status: 500 },
    );
  }
}
