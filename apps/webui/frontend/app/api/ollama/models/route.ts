// apps/webui/frontend/app/api/ollama/models/route.ts
import { NextRequest, NextResponse } from "next/server";

const OLLAMA_URL =
  process.env.OLLAMA_BASE_URL ||
  "http://ollama.platform-ollama.svc.cluster.local:11434";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { cache: "no-store" });
    if (!res.ok) {
      const text = await res.text();
      return new NextResponse(text || "Failed to list models", {
        status: res.status,
        headers: { "Content-Type": "application/json" },
      });
    }
    const data = await res.json();
    return NextResponse.json(data);
  } catch (e) {
    console.error("Error calling Ollama /api/tags:", e);
    return NextResponse.json(
      { detail: "Failed to load models from Ollama" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const model = body?.model as string | undefined;
    if (!model) {
      return NextResponse.json(
        { detail: "Field 'model' is required" },
        { status: 400 },
      );
    }

    const res = await fetch(`${OLLAMA_URL}/api/pull`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model }),
    });

    const text = await res.text();
    return new NextResponse(text || "{}", {
      status: res.status,
      headers: { "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("Error calling Ollama /api/pull:", e);
    return NextResponse.json(
      { detail: "Failed to pull model" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const model = url.searchParams.get("model");
    if (!model) {
      return NextResponse.json(
        { detail: "Query parameter 'model' is required" },
        { status: 400 },
      );
    }

    const res = await fetch(`${OLLAMA_URL}/api/delete`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model }),
    });

    const text = await res.text();
    return new NextResponse(text || "{}", {
      status: res.status,
      headers: { "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("Error calling Ollama /api/delete:", e);
    return NextResponse.json(
      { detail: "Failed to delete model" },
      { status: 500 },
    );
  }
}
