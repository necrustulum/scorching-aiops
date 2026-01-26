/**
 * API utilities with proper TypeScript error handling
 * ✅ Custom ApiError class (extends Error)
 * ✅ Type-safe fetch wrapper
 * ✅ Proper timeout handling
 */

// ✅ Custom error class for API errors
export class ApiError extends Error {
  status: number
  statusText: string
  data?: unknown

  constructor(message: string, status: number, statusText: string, data?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.statusText = statusText
    this.data = data

    // Restore prototype chain (for instanceof checks)
    Object.setPrototypeOf(this, ApiError.prototype)
  }
}

interface FetchOptions extends RequestInit {
  timeout?: number
  baseURL?: string
}

export async function fetchAPI<T = unknown>(
  endpoint: string,
  options: FetchOptions = {}
): Promise<T> {
  const {
    timeout = 30000,
    baseURL = process.env.NEXT_PUBLIC_API_URL || '',
    ...fetchOptions
  } = options
  const url = endpoint.startsWith('http') ? endpoint : `${baseURL}${endpoint}`

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeout)

  try {
    const response = await fetch(url, {
      ...fetchOptions,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...fetchOptions.headers,
      },
    })

    clearTimeout(timeoutId)

    if (!response.ok) {
      let errorData: unknown
      try {
        errorData = await response.json()
      } catch {
        errorData = await response.text()
      }

      throw new ApiError(
        `API Error: ${response.statusText}`,
        response.status,
        response.statusText,
        errorData
      )
    }

    const contentType = response.headers.get('content-type')
    if (contentType?.includes('application/json')) {
      return (await response.json()) as T
    }
    return (await response.text()) as T
  } catch (error) {
    clearTimeout(timeoutId)

    if (error instanceof Error && error.name === 'AbortError') {
      throw new ApiError('Request timeout', 408, 'Request Timeout')
    }
    if (error instanceof TypeError) {
      throw new ApiError('Network error', 0, 'Network Error')
    }
    if (error instanceof ApiError) {
      throw error
    }
    throw new ApiError(
      error instanceof Error ? error.message : 'Unknown error',
      500,
      'Internal Error'
    )
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}
