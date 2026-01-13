/**
 * Client-side environment loader
 * Fetches runtime env from /api/env
 */

let cachedEnv: Record<string, string> | null = null;

export async function getClientEnv() {
  if (cachedEnv) return cachedEnv;

  try {
    const response = await fetch("/api/env", {
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error("Failed to fetch env");
    }

    cachedEnv = await response.json();
    return cachedEnv;
  } catch (error) {
    console.error("Failed to load runtime env:", error);
    // Fallback to build-time values
    return {
      NEXT_PUBLIC_API_URL: "/api",
      NEXT_PUBLIC_BACKEND_URL: "http://localhost:8000",
      NODE_ENV: "production",
    };
  }
}

// React hook
import { useEffect, useState } from "react";

export function useEnv() {
  const [env, setEnv] = useState<Record<string, string> | null>(null);

  useEffect(() => {
    getClientEnv().then(setEnv);
  }, []);

  return env;
}
