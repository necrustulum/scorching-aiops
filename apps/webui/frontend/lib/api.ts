/**
 * Modern Fetch Wrapper with Runtime Env Support
 * Supports Next.js 15 standalone + Docker runtime env
 */

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface FetchOptions extends RequestInit {
  timeout?: number;
}

// ============================================
// Runtime ENV Loader (client-side only)
// ============================================
let cachedApiBase: string | null = null;
let envLoadPromise: Promise<string> | null = null;

async function getApiBaseUrl(): Promise<string> {
  // Server-side: use build-time value
  if (typeof window === "undefined") {
    return process.env.NEXT_PUBLIC_API_URL || "/api";
  }

  // Client-side: load from /api/env (runtime)
  if (cachedApiBase) {
    return cachedApiBase;
  }

  // ✅ ИСПРАВЛЕНО: гарантируем return string, не null
  if (!envLoadPromise) {
    envLoadPromise = fetch("/api/env", {
      cache: "no-store",
    })
      .then((res) => res.json())
      .then((env) => {
        const url = env.NEXT_PUBLIC_API_URL || "/api";
        cachedApiBase = url;
        return url; // ← return string
      })
      .catch((error) => {
        console.error("Failed to load runtime env:", error);
        const fallback = "/api";
        cachedApiBase = fallback;
        return fallback; // ← return string
      });
  }

  return envLoadPromise;
}

/**
 * Robust fetch wrapper with:
 * - Runtime env support (Docker)
 * - Automatic error handling
 * - Timeout support
 * - Type safety
 */
export async function fetchAPI<T = unknown>(
  endpoint: string,
  options: FetchOptions = {},
): Promise<T> {
  const { timeout = 10000, ...fetchOptions } = options;

  // Get runtime API base URL
  const apiBase = await getApiBaseUrl();

  // Build full URL
  const url = endpoint.startsWith("http") ? endpoint : `${apiBase}${endpoint}`;

  // Create AbortController for timeout
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(url, {
      ...fetchOptions,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...fetchOptions.headers,
      },
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      let errorData: any = null;

      try {
        errorData = await response.json();
      } catch {
        throw new ApiError(
          response.statusText || "Request failed",
          response.status,
        );
      }

      throw new ApiError(
        errorData?.detail || errorData?.message || "Request failed",
        response.status,
        errorData?.code,
        errorData,
      );
    }

    const contentType = response.headers.get("content-type");

    if (contentType?.includes("application/json")) {
      return await response.json();
    }

    if (response.status === 204) {
      return {} as T;
    }

    const text = await response.text();
    return text as unknown as T;
  } catch (error) {
    clearTimeout(timeoutId);

    if (error instanceof Error && error.name === "AbortError") {
      throw new ApiError("Request timeout", 408, "TIMEOUT");
    }

    if (error instanceof TypeError) {
      throw new ApiError(
        "Network error. Please check your connection.",
        0,
        "NETWORK_ERROR",
      );
    }

    if (error instanceof ApiError) {
      throw error;
    }

    throw new ApiError(
      error instanceof Error ? error.message : "Unknown error",
      500,
      "UNKNOWN_ERROR",
    );
  }
}

/**
 * Helper для GET запросов
 */
export async function get<T>(
  endpoint: string,
  options?: FetchOptions,
): Promise<T> {
  return fetchAPI<T>(endpoint, { ...options, method: "GET" });
}

/**
 * Helper для POST запросов
 */
export async function post<T>(
  endpoint: string,
  data?: unknown,
  options?: FetchOptions,
): Promise<T> {
  return fetchAPI<T>(endpoint, {
    ...options,
    method: "POST",
    body: data ? JSON.stringify(data) : undefined,
  });
}

/**
 * Helper для PUT запросов
 */
export async function put<T>(
  endpoint: string,
  data?: unknown,
  options?: FetchOptions,
): Promise<T> {
  return fetchAPI<T>(endpoint, {
    ...options,
    method: "PUT",
    body: data ? JSON.stringify(data) : undefined,
  });
}

/**
 * Helper для DELETE запросов
 */
export async function del<T>(
  endpoint: string,
  options?: FetchOptions,
): Promise<T> {
  return fetchAPI<T>(endpoint, { ...options, method: "DELETE" });
}
