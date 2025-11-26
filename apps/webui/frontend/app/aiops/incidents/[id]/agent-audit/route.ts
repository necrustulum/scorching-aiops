import { NextRequest, NextResponse } from "next/server";

const BACKEND_URL =
  process.env.AIOPS_BACKEND_URL ?? "http://localhost:8000";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } },
) {
  const url = `${BACKEND_URL}/api/incidents/${encodeURIComponent(
    params.id,
  )}/agent-audit`;

  const resp = await fetch(url, { cache: "no-store" });
  const text = await resp.text();

  return new NextResponse(text, {
    status: resp.status,
    headers: {
      "content-type":
        resp.headers.get("content-type") ?? "application/json",
    },
  });
}
