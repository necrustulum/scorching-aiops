'use client';

import { useState, useEffect } from 'react';
import axios from 'axios';

type OllamaStatus = {
  namespace: string;
  deployment: string;
  service: string;
  pods: { name: string; phase: string }[];
  model_pull_job: string;
  model_ready: boolean;
};

export default function SettingsPage() {
  const [installing, setInstalling] = useState(false);
  const [status, setStatus] = useState<OllamaStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchStatus = async () => {
    try {
      const res = await axios.get<OllamaStatus>('/api/admin/ollama/status');
      setStatus(res.data);
    } catch (e: any) {
      console.error(e);
      setError(e.message || 'Failed to fetch status');
    }
  };

  useEffect(() => {
    fetchStatus().catch(console.error);
  }, []);

  const handleInstall = async () => {
    setInstalling(true);
    setError(null);
    try {
      await axios.post('/api/admin/ollama/install');
      await fetchStatus();
    } catch (e: any) {
      console.error(e);
      setError(e.message || 'Install failed');
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="p-6 flex flex-col gap-4">
      <h1 className="text-xl font-semibold text-slate-100">Platform Settings</h1>

      <section className="glass-card p-4 flex flex-col gap-3">
        <h2 className="text-lg text-slate-100">Ollama / Local LLM</h2>
        <p className="text-sm text-slate-400">
          Install and manage local Ollama runtime for DevInfra and RCA agents.
        </p>

        <button
          className="px-4 py-2 rounded bg-emerald-600 text-white disabled:bg-slate-600"
          onClick={handleInstall}
          disabled={installing}
        >
          {installing ? 'Installing…' : 'Install Ollama'}
        </button>

        {error && (
          <p className="text-sm text-red-400">
            {error}
          </p>
        )}

        {status && (
          <div className="mt-2 text-sm text-slate-300 space-y-1">
            <div>Namespace: {status.namespace}</div>
            <div>Deployment: {status.deployment}</div>
            <div>Service: {status.service}</div>
            <div>Model pull job: {status.model_pull_job}</div>
            <div>Model ready: {status.model_ready ? 'yes' : 'no'}</div>
            <div>Pods:</div>
            <ul className="ml-4 list-disc">
              {status.pods.map((p) => (
                <li key={p.name}>
                  {p.name} — {p.phase}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
