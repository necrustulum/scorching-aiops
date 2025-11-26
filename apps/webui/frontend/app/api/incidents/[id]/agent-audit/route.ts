import { NextRequest, NextResponse } from "next/server";

const BACKEND_BASE =
  process.env.BACKEND_BASE_URL ||
  "http://webui-backend.platform-webui.svc:8000";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } },
) {
  const target = `${BACKEND_BASE}/api/incidents/${encodeURIComponent(
    params.id,
  )}/agent-audit`;

  const res = await fetch(target, { cache: "no-store" });
  const text = await res.text();

  return new NextResponse(text, {
    status: res.status,
    headers: {
      "content-type": res.headers.get("content-type") || "application/json",
    },
  });
}
