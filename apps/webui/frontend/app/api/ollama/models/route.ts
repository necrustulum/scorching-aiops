// apps/webui/frontend/app/api/ollama/models/route.ts
import { NextRequest, NextResponse } from "next/server";

const OLLAMA_URL =
  process.env.OLLAMA_BASE_URL ||
  "http://ollama.platform-ollama.svc.cluster.local:11434";

export const dynamic = "force-dynamic";

// Список моделей: проксируем /api/tags
export async function GET() {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { cache: "no-store" });
    if (!res.ok) {
      const text = await res.text();
      return new NextResponse(text || "Failed to list models", {
        status: res.status,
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

// Pull модели: стримим NDJSON из /api/pull дальше на фронт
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

    const upstream = await fetch(`${OLLAMA_URL}/api/pull`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Ollama по умолчанию шлёт stream JSON‑объектов статуса [status,total,completed] [web:154][web:116]
      body: JSON.stringify({ model, stream: true }),
    });

    if (!upstream.body) {
      return new NextResponse("No response body from Ollama", {
        status: 502,
      });
    }

    const stream = new ReadableStream({
      async start(controller) {
        const reader = upstream.body!.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            controller.enqueue(value);
          }
        } catch (err) {
          controller.error(err);
        } finally {
          controller.close();
        }
      },
    });

    return new NextResponse(stream, {
      status: upstream.status,
      headers: {
        // NDJSON‑стрим: по одному JSON в строке [web:129][web:116]
        "Content-Type": "application/x-ndjson",
      },
    });
  } catch (e) {
    console.error("Error calling Ollama /api/pull:", e);
    return NextResponse.json(
      { detail: "Failed to pull model" },
      { status: 500 },
    );
  }
}

// Удаление модели: /api/delete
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

    if (!res.ok) {
      const text = await res.text();
      return new NextResponse(text || "Failed to delete model", {
        status: res.status,
      });
    }

    return new NextResponse("Model deleted", { status: 200 });
  } catch (e) {
    console.error("Error calling Ollama /api/delete:", e);
    return NextResponse.json(
      { detail: "Failed to delete model" },
      { status: 500 },
    );
  }
}
