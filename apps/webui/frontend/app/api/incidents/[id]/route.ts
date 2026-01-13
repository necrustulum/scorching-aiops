import { NextRequest, NextResponse } from "next/server";

const BACKEND_BASE =
  process.env.BACKEND_BASE_URL ||
  "http://webui-backend.platform-webui.svc:8000";

export const dynamic = "force-dynamic";

// ✅ ИСПРАВЛЕНО: params теперь Promise [web:500]
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  // ✅ Await params
  const { id } = await params;
  const url = new URL(req.url);

  const target = `${BACKEND_BASE}/api/incidents/${encodeURIComponent(id)}${url.search}`;

  try {
    const res = await fetch(target, {
      headers: { accept: "application/json" },
      cache: "no-store",
    });

    const text = await res.text();

    return new NextResponse(text, {
      status: res.status,
      headers: {
        "content-type": res.headers.get("content-type") || "application/json",
      },
    });
  } catch (error) {
    console.error("Error fetching incident:", error);
    return NextResponse.json(
      { detail: "Failed to fetch incident" },
      { status: 500 },
    );
  }
}
