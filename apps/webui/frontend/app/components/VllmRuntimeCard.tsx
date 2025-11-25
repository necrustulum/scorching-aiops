'use client';

import React, { useEffect, useState } from 'react';
import { Download, Cpu, Trash2, RefreshCw, Server } from 'lucide-react';
import { toast } from 'react-hot-toast';

interface VllmStatus {
  namespace: string;
  deployment: string;
  service: string;
  pods: { name: string; phase: string }[];
  models: string[];
}

interface VllmModelInfo {
  name: string;
  raw?: any;
}

function statusPillColor(ready: boolean) {
  return ready
    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
    : 'bg-amber-500/15 text-amber-200 border border-amber-500/40';
}

export default function VllmRuntimeCard() {
  const [status, setStatus] = useState<VllmStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [installing, setInstalling] = useState(false);

  const [models, setModels] = useState<VllmModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);

  const [pullInput, setPullInput] = useState('');
  const [pulling, setPulling] = useState(false);

  // --- helpers ---

  const fetchStatus = async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/admin/vllm/status', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.detail || 'Failed to load status');
      setStatus({
        namespace: data.namespace ?? 'absent',
        deployment: data.deployment ?? 'absent',
        service: data.service ?? 'absent',
        pods: Array.isArray(data.pods) ? data.pods : [],
        models: Array.isArray(data.models) ? data.models : [],
      });
    } catch (e: any) {
      console.error(e);
      toast.error(e?.message || 'Failed to load vLLM status');
    } finally {
      setLoadingStatus(false);
    }
  };

  const fetchModels = async () => {
    setLoadingModels(true);
    try {
      const res = await fetch('/api/vllm/models', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.detail || 'Failed to load models');

      const list: VllmModelInfo[] = Array.isArray(data.models)
        ? data.models.map((m: any) =>
            typeof m === 'string' ? { name: m } : { name: m.name ?? m.id, raw: m },
          )
        : [];
      setModels(list);
    } catch (e: any) {
      console.error(e);
      toast.error(e?.message || 'Failed to load vLLM models');
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    void fetchStatus();
    void fetchModels();
  }, []);

  const handleInstall = async () => {
    setInstalling(true);
    const id = toast.loading('Installing / repairing vLLM runtime...');
    try {
      const res = await fetch('/api/admin/vllm/install', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.detail || 'Install failed');

      toast.success('vLLM runtime installed / repaired', { id });
      await fetchStatus();
    } catch (e: any) {
      console.error(e);
      toast.error(e?.message || 'Failed to install vLLM', { id });
    } finally {
      setInstalling(false);
    }
  };

  const handleUninstall = async () => {
    const id = toast.loading('Deleting vLLM runtime from cluster...');
    try {
      const res = await fetch('/api/admin/vllm/uninstall', {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.detail || 'Uninstall failed');

      toast.success('vLLM runtime deleted (PVC with models preserved)', {
        id,
      });
      await fetchStatus();
    } catch (e: any) {
      console.error(e);
      toast.error(e?.message || 'Failed to delete vLLM runtime', { id });
    }
  };

  const handlePull = async () => {
    if (!pullInput.trim()) return;
    setPulling(true);
    const id = toast.loading('Starting model download job...');
    try {
      const res = await fetch('/api/vllm/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: pullInput.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.detail || 'Pull failed');

      toast.success('Pull job submitted. vLLM will load model when ready.', {
        id,
      });
      setPullInput('');
      await fetchModels();
      await fetchStatus();
    } catch (e: any) {
      console.error(e);
      toast.error(e?.message || 'Failed to pull model', { id });
    } finally {
      setPulling(false);
    }
  };

  const handleDeleteModel = async (name: string) => {
    const id = toast.loading(`Deleting model ${name}...`);
    try {
      const res = await fetch(
        `/api/vllm/models?model=${encodeURIComponent(name)}`,
        { method: 'DELETE' },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.detail || 'Delete failed');

      toast.success('Delete job submitted', { id });
      await fetchModels();
      await fetchStatus();
    } catch (e: any) {
      console.error(e);
      toast.error(e?.message || 'Failed to delete model', { id });
    }
  };

  const ready =
    status &&
    status.namespace === 'present' &&
    status.service === 'present' &&
    typeof status.deployment === 'string' &&
    status.deployment.toLowerCase().includes('ready');

  return (
    <div className="glass-card rounded-28px">
      {/* Header row */}
      <div
        className="flex items-center justify-between gap-4 border-b border-white/10"
        style={{ padding: '1.75rem 2rem 1.25rem 2rem' }}
      >
        <div className="flex items-center gap-3">
          <div
            className="rounded-2xl bg-gradient-to-br from-cyan-400 via-emerald-500 to-indigo-500 flex items-center justify-center shadow-lg shadow-emerald-500/40"
            style={{ width: '40px', height: '40px' }}
          >
            <Server className="text-white" size={22} />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-white">
              vLLM Runtime (GPU)
            </h2>
            <p className="text-xs text-slate-300 mt-1">
              Production‑grade LLM serving via vLLM Helm deployment
              (OpenAI‑compatible API).
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span
            className={`text-[11px] font-mono px-3 py-1.5 rounded-full ${
              ready
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                : 'bg-amber-500/15 text-amber-200 border border-amber-500/40'
            }`}
          >
            {ready ? 'READY' : 'NOT READY'}
          </span>

          <button
            onClick={handleInstall}
            disabled={installing}
            className={`rounded-2xl px-5 py-2 text-sm font-semibold flex items-center gap-2 transition-colors ${
              installing
                ? 'bg-slate-700 text-slate-400 cursor-not-allowed'
                : 'bg-emerald-500 text-black hover:bg-emerald-400 shadow-lg shadow-emerald-900/40'
            }`}
          >
            {installing ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Installing...</span>
              </>
            ) : (
              <>
                <RefreshCw className="w-4 h-4" />
                <span>Install / Repair</span>
              </>
            )}
          </button>

          <button
            onClick={handleUninstall}
            className="rounded-2xl px-4 py-2 text-xs font-semibold text-red-300 bg-red-500/10 border border-red-500/40 hover:bg-red-500/20 transition-colors"
          >
            Delete Runtime
          </button>

          <button
            onClick={() => {
              void fetchStatus();
              void fetchModels();
            }}
            className="w-9 h-9 rounded-2xl bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors"
            aria-label="Refresh vLLM status"
          >
            <RefreshCw className="w-4 h-4 text-slate-100" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div
        className="grid grid-cols-1 xl:grid-cols-2 gap-8"
        style={{ padding: '1.75rem 2rem 2rem 2rem' }}
      >
        {/* Left: status + pull */}
        <div className="space-y-6 max-w-[560px]">
          {/* Status grid */}
          <div className="rounded-2xl bg-white/[0.03] border border-white/10 px-4 py-3 text-xs text-slate-200">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">
                  Namespace
                </div>
                <div className="font-mono">
                  {status?.namespace ?? 'unknown'}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">
                  Deployment
                </div>
                <div className="font-mono">
                  {status?.deployment ?? 'absent'}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">
                  Service
                </div>
                <div className="font-mono">
                  {status?.service ?? 'absent'}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">
                  Pods
                </div>
                <div className="font-mono">
                  {status?.pods?.length ?? 0}{' '}
                  {status?.pods?.length
                    ? `(${status?.pods
                        .map((p) => p.phase)
                        .join(', ')})`
                    : ''}
                </div>
              </div>
            </div>
          </div>

          {/* Pull new model */}
          <div className="space-y-4">
            <h3 className="flex items-center gap-3 text-sm font-semibold text-white">
              <Download className="w-5 h-5 text-indigo-300" />
              Pull New Model to vLLM
            </h3>
            <input
              type="text"
              value={pullInput}
              onChange={(e) => setPullInput(e.target.value)}
              placeholder="e.g. meta-llama/Meta-Llama-3-8B-Instruct"
              className="w-full bg-black/40 border border-white/12 rounded-2xl px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400/60 focus:ring-1 focus:ring-indigo-400/40"
            />
            <button
              onClick={handlePull}
              disabled={!pullInput.trim() || pulling}
              className={`w-full rounded-2xl py-3 text-sm font-semibold transition-all ${
                !pullInput.trim() || pulling
                  ? 'bg-white/5 text-slate-500 cursor-not-allowed'
                  : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-900/40'
              }`}
            >
              {pulling ? 'Submitting pull job...' : 'Pull Model'}
            </button>
            <p className="text-[11px] text-slate-500 text-center pt-1">
              Models are stored on a dedicated PVC and loaded by vLLM on demand
              (Helm‑style production setup).
            </p>
          </div>
        </div>

        {/* Right: installed models */}
        <div className="max-w-[560px] flex flex-col gap-5">
          <h3 className="flex items-center gap-3 text-sm font-semibold text-white">
            <Cpu className="w-5 h-5 text-pink-300" />
            Installed Models for vLLM
          </h3>

          {loadingModels ? (
            <div className="py-8 text-center text-sm text-slate-400 flex items-center justify-center gap-3">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Loading models…</span>
            </div>
          ) : models.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500 rounded-2xl bg-white/[0.04] border border-white/8">
              No models registered yet. Use pull form on the left to download
              one.
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {models.map((m) => (
                <div
                  key={m.name}
                  className="flex items-center gap-4 rounded-2xl bg-white/[0.06] border border-white/10 px-4 py-3 hover:bg-white/[0.10] transition-colors min-h-[52px]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-white">
                      {m.name}
                    </div>
                    <div className="truncate text-[11px] text-slate-400">
                      vLLM will serve this model via OpenAI‑compatible
                      /v1/chat/completions endpoint.
                    </div>
                  </div>
                  <button
                    onClick={() => handleDeleteModel(m.name)}
                    className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-red-400 hover:bg-red-500/15 transition-colors shrink-0"
                    title="Delete model from PVC (keep runtime)"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
