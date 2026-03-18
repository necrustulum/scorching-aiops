/**
 * Scorching AIOps — Frontend API helper
 * All API calls go through relative URLs (no localhost hardcodes)
 */

const getBackendUrl = (): string => {
  if (typeof window !== "undefined") return ""; // browser: relative
  return process.env.BACKEND_URL || process.env.BACKEND_API_URL || "http://webui-backend.platform-webui.svc.cluster.local:8000";
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "ApiError";
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export async function fetchAPI<T = any>(
  path: string,
  options?: RequestInit & { timeout?: number }
): Promise<T> {
  const { timeout = 30000, ...fetchOpts } = options || {};
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const base = getBackendUrl();
    const res = await fetch(`${base}${path}`, {
      ...fetchOpts,
      signal: controller.signal,
    });
    if (!res.ok) throw new ApiError(res.status, `API ${res.status}: ${res.statusText}`);
    return res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function postAPI<T = any>(path: string, body: any, options?: RequestInit): Promise<T> {
  return fetchAPI<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...options?.headers },
    body: JSON.stringify(body),
    ...options,
  });
}
