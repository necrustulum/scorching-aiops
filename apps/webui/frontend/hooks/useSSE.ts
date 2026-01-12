/**
 * Custom React Hook для Server-Sent Events
 * Современный подход 2026 с автоматическим reconnect [web:261]
 */

import { useEffect, useState, useCallback, useRef } from "react";

interface UseSSEOptions {
  url: string;
  enabled?: boolean;
  eventName?: string;
  onMessage?: (data: any) => void;
  onError?: (error: Event) => void;
  reconnectInterval?: number;
}

interface UseSSEReturn<T> {
  data: T | null;
  error: Event | null;
  isConnected: boolean;
  reconnect: () => void;
}

export function useSSE<T = any>({
  url,
  enabled = true,
  eventName = "message",
  onMessage,
  onError,
  reconnectInterval = 5000,
}: UseSSEOptions): UseSSEReturn<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Event | null>(null);
  const [isConnected, setIsConnected] = useState(false);

  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const connect = useCallback(() => {
    if (!enabled || !url) return;

    // Close existing connection
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    const eventSource = new EventSource(url);
    eventSourceRef.current = eventSource;

    eventSource.onopen = () => {
      setIsConnected(true);
      setError(null);
      console.log(`[SSE] Connected to ${url}`);
    };

    // Handle custom event
    eventSource.addEventListener(eventName, (event: MessageEvent) => {
      try {
        const parsedData = JSON.parse(event.data);
        setData(parsedData);

        if (onMessage) {
          onMessage(parsedData);
        }
      } catch (err) {
        console.error("[SSE] Failed to parse message:", err);
      }
    });

    // Handle error
    eventSource.onerror = (err) => {
      console.error("[SSE] Connection error:", err);
      setIsConnected(false);
      setError(err);

      if (onError) {
        onError(err);
      }

      // Auto-reconnect
      reconnectTimeoutRef.current = setTimeout(() => {
        console.log(`[SSE] Reconnecting in ${reconnectInterval}ms...`);
        connect();
      }, reconnectInterval);
    };

    return () => {
      eventSource.close();
    };
  }, [url, enabled, eventName, onMessage, onError, reconnectInterval]);

  const reconnect = useCallback(() => {
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
    }
    connect();
  }, [connect]);

  useEffect(() => {
    const cleanup = connect();

    return () => {
      if (cleanup) cleanup();
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
    };
  }, [connect]);

  return {
    data,
    error,
    isConnected,
    reconnect,
  };
}

// Alternative: Simple hook for basic usage
export function useEventSource(url: string, options?: { enabled?: boolean }) {
  const [lastMessage, setLastMessage] = useState<any>(null);
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    if (!options?.enabled && options?.enabled !== undefined) return;

    const eventSource = new EventSource(url);

    eventSource.onopen = () => setIsConnected(true);
    eventSource.onmessage = (e) => setLastMessage(JSON.parse(e.data));
    eventSource.onerror = () => setIsConnected(false);

    return () => eventSource.close();
  }, [url, options?.enabled]);

  return { lastMessage, isConnected };
}
