/**
 * lib/api.ts — Shared API client for AIOps Platform
 * 
 * Uses RELATIVE URLs so all requests go through Ingress (port 80).
 * This avoids CORS issues from direct backend calls (port 8000).
 */

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError
}

interface FetchOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
  timeout?: number
}

export async function fetchAPI<T = unknown>(
  path: string,
  options: FetchOptions = {},
): Promise<T> {
  const { method = 'GET', body, headers = {}, timeout = 30000 } = options

  // Use relative URL — goes through Ingress, no CORS issues
  const url = path.startsWith('http') ? path : path

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeout)

  try {
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      cache: 'no-store',
    })

    clearTimeout(timeoutId)

    if (!res.ok) {
      let detail = `HTTP ${res.status}`
      try {
        const errBody = await res.json()
        detail = errBody.detail || errBody.message || detail
      } catch {
        // ignore parse error
      }
      throw new ApiError(detail, res.status)
    }

    return (await res.json()) as T
  } catch (e) {
    clearTimeout(timeoutId)

    if (e instanceof ApiError) throw e

    if (e instanceof DOMException && e.name === 'AbortError') {
      throw new ApiError('Request timeout', 408)
    }

    // Network error (CORS, DNS, etc.)
    throw new ApiError(
      e instanceof Error ? e.message : 'Network error',
      0,
    )
  }
}
