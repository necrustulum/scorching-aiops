import { useEffect, useState, useCallback, useRef } from 'react'

interface UseSSEOptions<T> {
  url: string
  enabled?: boolean
  eventName?: string
  onMessage?: (data: T) => void
  onError?: (error: Event) => void
  onConnect?: () => void
  onDisconnect?: () => void
  maxRetries?: number
  heartbeatTimeout?: number
}

interface UseSSEReturn<T> {
  data: T | null
  error: Event | null
  isConnected: boolean
  lastMessageTime: number
  reconnect: () => void
  retryCount: number
}

export function useSSE<T>({
  url,
  enabled = true,
  eventName = 'message',
  onMessage,
  onError,
  onConnect,
  onDisconnect,
  maxRetries = 5,
  heartbeatTimeout = 45000,
}: UseSSEOptions<T>): UseSSEReturn<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<Event | null>(null)
  const [isConnected, setIsConnected] = useState(false)
  const [lastMessageTime, setLastMessageTime] = useState(0)
  const [retryCount, setRetryCount] = useState(0)

  const eventSourceRef = useRef<EventSource | null>(null)
  const reconnectTimeoutRef = useRef<number | null>(null)
  const heartbeatTimeoutRef = useRef<number | null>(null)
  const retryCountRef = useRef(0)

  const calculateBackoffDelay = useCallback((attempt: number): number => {
    const baseDelay = 1000
    const maxDelay = 30000
    const exponentialDelay = Math.min(baseDelay * Math.pow(2, attempt), maxDelay)
    return Math.round(exponentialDelay * (0.8 + Math.random() * 0.4))
  }, [])

  const resetHeartbeat = useCallback(() => {
    if (heartbeatTimeoutRef.current) {
      clearTimeout(heartbeatTimeoutRef.current)
    }
    heartbeatTimeoutRef.current = setTimeout(() => {
      console.warn('[SSE] Heartbeat timeout')
      eventSourceRef.current?.close()
    }, heartbeatTimeout) as unknown as number
  }, [heartbeatTimeout])

  // ✅ FIX: Initialize with null
  const connectRef = useRef<((attempt: number) => void) | null>(null)

  useEffect(() => {
    connectRef.current = (_reconnectAttempts: number) => {
      if (!enabled || !url) return
      eventSourceRef.current?.close()

      const eventSource = new EventSource(url)
      eventSourceRef.current = eventSource

      eventSource.onopen = () => {
        setIsConnected(true)
        setError(null)
        setRetryCount(0)
        retryCountRef.current = 0
        setLastMessageTime(Date.now())
        resetHeartbeat()
        onConnect?.()
      }

      eventSource.addEventListener(eventName, (event: MessageEvent) => {
        try {
          const parsedData = JSON.parse(event.data) as T
          setData(parsedData)
          setLastMessageTime(Date.now())
          resetHeartbeat()
          onMessage?.(parsedData)
        } catch (err) {
          console.error('[SSE] Parse error:', err)
        }
      })

      eventSource.addEventListener('heartbeat', () => {
        setLastMessageTime(Date.now())
        resetHeartbeat()
      })

      eventSource.onerror = err => {
        setIsConnected(false)
        setError(err)
        onError?.(err)
        onDisconnect?.()

        const nextRetry = retryCountRef.current + 1
        retryCountRef.current = nextRetry
        setRetryCount(nextRetry)

        if (nextRetry <= maxRetries) {
          const delay = calculateBackoffDelay(nextRetry - 1)
          reconnectTimeoutRef.current = setTimeout(() => {
            if (enabled && eventSourceRef.current?.readyState !== EventSource.OPEN) {
              connectRef.current?.(nextRetry)
            }
          }, delay) as unknown as number
        }
      }
    }

    connectRef.current(0)

    return () => {
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current)
      if (heartbeatTimeoutRef.current) clearTimeout(heartbeatTimeoutRef.current)
      eventSourceRef.current?.close()
      setIsConnected(false)
      onDisconnect?.()
    }
  }, [
    url,
    enabled,
    eventName,
    onMessage,
    onError,
    onConnect,
    onDisconnect,
    maxRetries,
    calculateBackoffDelay,
    resetHeartbeat,
  ])

  const reconnect = useCallback(() => {
    setRetryCount(0)
    retryCountRef.current = 0
    if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current)
    connectRef.current?.(0)
  }, [])

  return { data, error, isConnected, lastMessageTime, reconnect, retryCount }
}
