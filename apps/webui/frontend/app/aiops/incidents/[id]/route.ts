import { NextRequest, NextResponse } from "next/server";

const BACKEND_URL =
  process.env.AIOPS_BACKEND_URL ?? "http://localhost:8000";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const { id } = params;

  // Пробрасываем query string (на будущее)
  const backendUrl = new URL(
    `/api/incidents/${encodeURIComponent(id)}`,
    BACKEND_URL,
  );
  backendUrl.search = req.nextUrl.search;

  const resp = await fetch(backendUrl.toString(), {
    headers: { accept: "application/json" },
    cache: "no-store",
  });

  const text = await resp.text();

  return new NextResponse(text, {
    status: resp.status,
    headers: {
      "content-type":
        resp.headers.get("content-type") ?? "application/json",
    },
  });
}
