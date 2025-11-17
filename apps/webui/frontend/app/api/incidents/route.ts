import { NextRequest, NextResponse } from "next/server";

const BACKEND_BASE =
  process.env.BACKEND_BASE_URL ||
  "http://webui-backend.platform-webui.svc:8000";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);

  // прокидываем query-параметры (status, tenant, limit и т.п.)
  const target = `${BACKEND_BASE}/api/incidents${url.search}`;

  const res = await fetch(target, {
    // можно прокинуть заголовки авторизации, если появятся
    headers: {
      accept: "application/json",
    },
  });

  const text = await res.text();

  return new NextResponse(text, {
    status: res.status,
    headers: {
      "content-type": res.headers.get("content-type") || "application/json",
    },
  });
}
