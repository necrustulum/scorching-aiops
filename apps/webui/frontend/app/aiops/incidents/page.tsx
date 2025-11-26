"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

interface IncidentSummary {
  id: string;
  type: string;
  severity: string;
  status: string;
}

export default function IncidentsIndexPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      try {
        // Берём первый активный critical‑инцидент
        const res = await fetch(
          "/api/incidents?status=active&severity=critical&limit=1",
        );
        const data = await res.json() as {
          incidents: IncidentSummary[];
        };

        const first = data.incidents?.[0];

        if (first?.id) {
          router.replace(`/aiops/incidents/${encodeURIComponent(first.id)}`);
        } else {
          setError("No incidents found");
        }
      } catch (e) {
        console.error("Failed to load incidents", e);
        setError("Failed to load incidents");
      }
    }

    load();
  }, [router]);

  if (error) {
    return (
      <div className="min-h-screen gradient-bg flex items-center justify-center">
        <div className="glass-card p-8 rounded-3xl text-white text-center">
          <p className="text-xl font-semibold mb-2">{error}</p>
          <p className="text-white/70 text-sm">
            Try creating a test incident in Neo4j and refresh this page.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen gradient-bg flex items-center justify-center">
      <div className="glass-card p-8 rounded-3xl text-white text-center">
        <div className="animate-spin w-12 h-12 border-4 border-white/30 border-t-white rounded-full mx-auto mb-4" />
        <p className="text-lg">Loading incident analysis...</p>
      </div>
    </div>
  );
}
