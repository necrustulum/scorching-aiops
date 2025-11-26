// apps/webui/frontend/components/AgentActions.tsx
"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AgentTimeline, AgentAuditEntry } from "./AgentTimeline";

type OrchestratorState = {
  status?: string; // planned / applied / failed / ...
  error?: string | null;
  [key: string]: any;
};

type Props = {
  incidentId: string;
};

type ExplainResponse = {
  explanation: string;
  docs_urls?: string[];
};

export const AgentActions: React.FC<Props> = ({ incidentId }) => {
  const [running, setRunning] = useState(false);
  const [orchestratorState, setOrchestratorState] =
      useState<OrchestratorState | null>(null);
  const [audit, setAudit] = useState<AgentAuditEntry[]>([]);
  const [explain, setExplain] = useState<ExplainResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAudit = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/incidents/${encodeURIComponent(incidentId)}/agent-audit`
      );
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      setAudit(data || []);
    } catch (e: any) {
      console.error("Failed to load agent audit", e);
    }
  }, [incidentId]);

  const loadExplain = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/incidents/${encodeURIComponent(incidentId)}/explain`
      );
      if (!res.ok) return;
      const data = (await res.json()) as ExplainResponse;
      setExplain(data);
    } catch (e) {
      console.error("Failed to load explanation", e);
    }
  }, [incidentId]);

  useEffect(() => {
    loadAudit();
    loadExplain();
  }, [loadAudit, loadExplain]);

  const handleRun = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await fetch("/api/aiops/incidents/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          incident_id: incidentId,
          max_attempts: 2,
          auto_apply: false, // в проде держим только dry-run
        }),
      });
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(txt || `HTTP ${res.status}`);
      }
      const data = await res.json();
      setOrchestratorState(data.state || {});
      // сразу перегружаем таймлайн
      await loadAudit();
    } catch (e: any) {
      console.error("Agent run error", e);
      setError(e.message || "Agent run failed");
    } finally {
      setRunning(false);
    }
  };

  const status = orchestratorState?.status;
  const statusColor =
    status === "applied"
      ? "text-green-700"
      : status === "planned"
      ? "text-blue-700"
      : status === "failed"
      ? "text-red-700"
      : "text-gray-700";

  const docsUrls =
    explain?.docs_urls && explain.docs_urls.length > 0
      ? explain.docs_urls
      : [];

  return (
    <div className="mt-4 border rounded p-4 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="font-semibold text-sm">AIOps Orchestrator</h2>
          <p className="text-xs text-gray-500">
            Запуск агентского цикла Observe → Analyze → Plan → Apply → Verify.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {status && (
            <span className={`text-xs font-medium ${statusColor}`}>
              state.status: {status}
            </span>
          )}
          <button
            type="button"
            onClick={handleRun}
            disabled={running}
            className={`px-3 py-1 text-sm rounded ${
              running
                ? "bg-gray-300 text-gray-700 cursor-wait"
                : "bg-blue-600 text-white hover:bg-blue-700"
            }`}
          >
            {running ? "Running..." : "Run Agentic Remediation"}
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-2 text-xs text-red-600">
          Ошибка запуска агента: {error}
        </div>
      )}

      {/* Agent Timeline */}
      <AgentTimeline items={audit} />

      {/* Docs consulted */}
      <div className="mt-4">
        <h3 className="text-sm font-semibold mb-1">Docs consulted</h3>
        {docsUrls.length === 0 ? (
          <p className="text-xs text-gray-500">
            Агент пока не запрашивал внешнюю документацию.
          </p>
        ) : (
          <ul className="list-disc list-inside text-xs">
            {docsUrls.map((u) => (
              <li key={u}>
                <a
                  href={u}
                  target="_blank"
                  rel="noreferrer"
                  className="text-blue-600 hover:underline"
                >
                  {u}
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
