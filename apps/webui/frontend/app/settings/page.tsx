"use client";

import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Cpu,
  Key,
  Download,
  Trash2,
  Loader2,
  Server,
  RefreshCw,
} from "lucide-react";
import VllmRuntimeCard from '../components/VllmRuntimeCard';
import axios from "axios";

type Provider = "vllm" | "ollama" | "openai" | "anthropic" | "local";

interface OllamaPodInfo {
  name: string;
  phase: string;
}

interface OllamaStatus {
  namespace: string | null;
  deployment: string | null;
  service: string | null;
  pods: OllamaPodInfo[];
  model_pull_job: string | null;
  model_ready: boolean;
}

interface OllamaState {
  status: OllamaStatus | null;
  loading: boolean;
  installing: boolean;
  error: string | null;
}

interface OllamaModel {
  name: string;
  size?: string;
  modified_at?: string;
}

interface PullProgress {
  status: string;
  percentage: number | null;
  error?: string;
}

// ожидаемый формат /api/providers из backend
interface ProviderInfo {
  name: Provider;
  base_url?: string;
  has_api_key?: boolean;
}

interface ProvidersResponse {
  active: Provider;
  providers: ProviderInfo[];
}

// Карточка в стиле Approvals
const GlassCard = ({
  children,
  className = "",
  style,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) => (
  <section
    className={`glass-card rounded-[28px] bg-[rgba(14,16,20,0.94)] border border-white/12 shadow-2xl ${className}`}
    style={{ padding: "2.5rem 2.5rem", ...style }}
  >
    {children}
  </section>
);

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<"models" | "api" | "system">(
    "models",
  );

  // Ollama
  const [ollama, setOllama] = useState<OllamaState>({
    status: null,
    loading: true,
    installing: false,
    error: null,
  });
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [pullModelInput, setPullModelInput] = useState("");
  const [pulling, setPulling] = useState(false);
  const [pullProgress, setPullProgress] = useState<PullProgress>({
    status: "",
    percentage: null,
  });

  // Providers
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [activeProvider, setActiveProvider] = useState<Provider>("vllm");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [savingProvider, setSavingProvider] = useState(false);
  const [providersError, setProvidersError] = useState<string | null>(null);

  const isOllamaReady = !!ollama.status?.model_ready;

  // --- Ollama status ---
  const fetchOllamaStatus = async () => {
    setOllama((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const res = await axios.get<OllamaStatus>("/api/admin/ollama/status");
      setOllama({
        status: res.data,
        loading: false,
        installing: false,
        error: null,
      });
    } catch (e: any) {
      const msg =
        e?.response?.data?.detail ||
        e?.message ||
        "Failed to fetch Ollama status from backend";
      setOllama({ status: null, loading: false, installing: false, error: msg });
    }
  };

  useEffect(() => {
    void fetchOllamaStatus();
  }, []);

  const handleInstallOllama = async () => {
    setOllama((prev) => ({ ...prev, installing: true, error: null }));
    try {
      await axios.post("/api/admin/ollama/install");
      await fetchOllamaStatus();
    } catch (e: any) {
      const msg =
        e?.response?.data?.detail ||
        e?.message ||
        "Install failed. Check DevInfra logs or Kubernetes events.";
      setOllama((prev) => ({ ...prev, installing: false, error: msg }));
    }
  };

  // --- Ollama models ---
  const fetchModels = async () => {
    try {
      const res = await fetch("/api/ollama/models", { cache: "no-store" });
      if (!res.ok) {
        console.error("Failed to load models", await res.text());
        return;
      }
      const data = await res.json();
      const mapped: OllamaModel[] = (data.models || []).map((m: any) => ({
        name: m.name ?? m.model ?? "",
        size: m.size ?? "",
        modified_at: m.modified_at
          ? new Date(m.modified_at).toISOString().split("T")[0]
          : "",
      }));
      setModels(mapped);
    } catch (e) {
      console.error("Error fetching models:", e);
    }
  };

  useEffect(() => {
    void fetchModels();
  }, []);

  const handlePullModel = async () => {
    if (!pullModelInput) return;
    setPulling(true);
    setPullProgress({ status: "starting", percentage: 0 });

    try {
      const res = await fetch("/api/ollama/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: pullModelInput }),
      });

      if (!res.ok || !res.body) {
        const text = await res.text();
        console.error("Pull failed:", text);
        setPullProgress({
          status: "error",
          percentage: null,
          error: text || "Pull failed",
        });
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            // Ollama /api/pull шлёт объекты {status,total,completed} по строкам NDJSON [web:154][web:116]
            const json = JSON.parse(line);
            const status = json.status as string;
            let percentage: number | null = null;
            if (json.total && json.completed) {
              percentage = Math.round((json.completed / json.total) * 100);
            }

            setPullProgress({ status, percentage, error: undefined });
          } catch {
            // обрезанный JSON чанком — пропускаем
          }
        }
      }

      setPullProgress({ status: "success", percentage: 100 });
      setPullModelInput("");
      await fetchModels();
      await fetchOllamaStatus();
    } catch (e: any) {
      console.error("Error pulling model:", e);
      setPullProgress({
        status: "error",
        percentage: null,
        error: e?.message || "Error pulling model",
      });
    } finally {
      setPulling(false);
      setTimeout(
        () => setPullProgress({ status: "", percentage: null, error: undefined }),
        5000,
      );
    }
  };

  const handleDeleteModel = async (name: string) => {
    try {
      const res = await fetch(
        `/api/ollama/models?model=${encodeURIComponent(name)}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        console.error("Delete failed:", await res.text());
      }
      await fetchModels();
      await fetchOllamaStatus();
    } catch (e) {
      console.error("Error deleting model:", e);
    }
  };

  // --- Providers config ---
  const fetchProviders = async () => {
    setProvidersError(null);
    try {
      const res = await fetch("/api/providers", { cache: "no-store" });
      if (!res.ok) {
        const text = await res.text();
        setProvidersError(text || "Failed to load providers");
        return;
      }
      const data: ProvidersResponse = await res.json();
      setProviders(data.providers || []);
      setActiveProvider((data.active as Provider) || "vllm");

      const current =
        data.providers.find((p) => p.name === data.active) ??
        data.providers[0];
      if (current) {
        setBaseUrl(current.base_url || "");
      }
    } catch (e: any) {
      console.error("Error loading providers:", e);
      setProvidersError(e?.message || "Failed to load providers");
    }
  };

  useEffect(() => {
    void fetchProviders();
  }, []);

  const handleProviderChange = (p: Provider) => {
    setActiveProvider(p);
    const info = providers.find((x) => x.name === p);

    if (info?.base_url) {
      setBaseUrl(info.base_url);
    } else if (p === "vllm") {
      // OpenAI-совместимый endpoint vLLM
      setBaseUrl("http://vllm.platform-vllm.svc:8000/v1");
    } else if (p === "ollama") {
      setBaseUrl("http://ollama.platform-ollama.svc:11434");
    } else if (p === "openai") {
      setBaseUrl("https://api.openai.com/v1");
    } else {
      setBaseUrl("");
    }

    setApiKey("");
  };

  const handleSaveProviders = async () => {
    setSavingProvider(true);
    setProvidersError(null);
    try {
      const payload = {
        active: activeProvider,
        base_url: baseUrl || null,
        api_key: apiKey || null,
      };
      const res = await fetch("/api/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const text = await res.text();
        setProvidersError(text || "Failed to save configuration");
      } else {
        await fetchProviders();
      }
    } catch (e: any) {
      console.error("Error saving providers:", e);
      setProvidersError(e?.message || "Failed to save configuration");
    } finally {
      setSavingProvider(false);
    }
  };

  return (
    <div className="w-full max-w-[1550px] mx-auto px-4 py-8">
      {/* Header */}
      <GlassCard style={{ marginBottom: "3rem" }}>
        <div className="max-w-[1200px] mx-auto">
          <h1 className="text-4xl md:text-5xl font-bold text-white tracking-tight mb-2">
            Platform Settings
          </h1>
          <p className="text-white/60 text-lg font-light">
            Manage your AI infrastructure, models, and API configurations.
          </p>
        </div>
      </GlassCard>

      <div className="flex flex-col lg:flex-row gap-8">
        {/* Sidebar */}
        <div className="flex flex-row lg:flex-col gap-3 items-stretch mb-2 lg:mb-0 min-w-[220px] lg:min-w-[260px]">
          {[
            { id: "models", label: "AI Models", icon: Cpu },
            { id: "api", label: "API Keys", icon: Key },
            { id: "system", label: "System", icon: Server },
          ].map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id as any)}
                className={`
                  flex items-center gap-3 px-6 py-4 rounded-[22px] text-sm font-medium transition-all
                  ${
                    isActive
                      ? "bg-white/10 border border-white/25 text-white shadow-lg"
                      : "bg-white/3 border border-transparent text-slate-300 hover:bg-white/8 hover:text-white"
                  }
                `}
                style={{ minHeight: 52 }}
              >
                <item.icon className="w-5 h-5" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div className="flex-1 min-w-0">
          <AnimatePresence mode="wait">
            {activeTab === "models" && (
              <motion.div
                key="models"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                transition={{ duration: 0.18 }}
                className="space-y-10"
              >
                {/* Ollama Service */}
                <GlassCard>
                  <div className="max-w-[1200px] mx-auto space-y-6">
                    <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
                      <div className="flex items-center gap-5">
                        <div className="w-14 h-14 rounded-3xl bg-emerald-500/15 flex items-center justify-center">
                          {ollama.loading || ollama.installing ? (
                            <Loader2 className="w-7 h-7 text-emerald-300 animate-spin" />
                          ) : (
                            <Server
                              className={`w-7 h-7 ${
                                isOllamaReady
                                  ? "text-emerald-300"
                                  : "text-slate-400"
                              }`}
                            />
                          )}
                        </div>
                        <div>
                          <h2 className="text-2xl font-semibold text-white mb-1">
                            Ollama Service
                          </h2>
                          <p className="text-slate-400 text-sm md:text-base">
                            {ollama.loading
                              ? "Checking status..."
                              : ollama.error
                              ? ollama.error
                              : isOllamaReady
                              ? "Service is active and ready."
                              : "Service is not running or model not pulled yet."}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <button
                          onClick={handleInstallOllama}
                          disabled={ollama.installing}
                          className={`
                            rounded-2xl px-6 py-3 text-sm font-semibold
                            ${
                              ollama.installing
                                ? "bg-slate-700 text-slate-400 cursor-not-allowed"
                                : "bg-emerald-500 text-black hover:bg-emerald-400 shadow-lg shadow-emerald-900/40"
                            }
                          `}
                        >
                          {ollama.installing
                            ? "Installing..."
                            : "Install / Repair Ollama"}
                        </button>
                        <button
                          onClick={() => void fetchOllamaStatus()}
                          className="w-9 h-9 rounded-2xl bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors"
                          aria-label="Refresh status"
                        >
                          <RefreshCw className="w-4 h-4 text-slate-100" />
                        </button>
                      </div>
                    </div>

                    {ollama.status && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 pt-4 border-t border-white/10 text-xs text-slate-300">
                        <div>
                          <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">
                            Namespace
                          </div>
                          <div className="font-mono">
                            {ollama.status.namespace || "absent"}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">
                            Deployment
                          </div>
                          <div className="font-mono">
                            {ollama.status.deployment || "absent"}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">
                            Model pull job
                          </div>
                          <div className="font-mono">
                            {ollama.status.model_pull_job || "absent"}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">
                            Model ready
                          </div>
                          <div
                            className={
                              ollama.status.model_ready
                                ? "font-semibold text-emerald-400"
                                : "font-semibold text-yellow-400"
                            }
                          >
                            {ollama.status.model_ready ? "yes" : "no"}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </GlassCard>

                {/* Pull + Installed */}
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
                  <GlassCard>
                    <div className="max-w-[550px] mx-auto space-y-5">
                      <h3 className="flex items-center gap-3 text-lg font-semibold text-white">
                        <Download className="w-5 h-5 text-indigo-300" />
                        Pull New Model
                      </h3>
                      <input
                        type="text"
                        value={pullModelInput}
                        onChange={(e) => setPullModelInput(e.target.value)}
                        placeholder="e.g. llama3:8b"
                        className="w-full bg-black/40 border border-white/12 rounded-2xl px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400/60 focus:ring-1 focus:ring-indigo-400/40"
                      />
                      <button
                        onClick={handlePullModel}
                        disabled={!pullModelInput || pulling}
                        className={`w-full rounded-2xl py-3 text-sm font-semibold transition-all ${
                          !pullModelInput || pulling
                            ? "bg-white/5 text-slate-500 cursor-not-allowed"
                            : "bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-900/40"
                        }`}
                      >
                        {pulling ? (
                          pullProgress.percentage != null ? (
                            <>Downloading… {pullProgress.percentage}%</>
                          ) : (
                            pullProgress.status || "Pulling..."
                          )
                        ) : (
                          "Pull Model"
                        )}
                      </button>
                      {pullProgress.status && (
                        <p className="text-[11px] text-slate-400 text-center pt-1">
                          {pullProgress.status === "success" && "Download complete"}
                          {pullProgress.status !== "success" &&
                            pullProgress.status !== "error" &&
                            pullProgress.status}
                          {pullProgress.status === "error" && (
                            <>Error: {pullProgress.error || "see logs"}</>
                          )}
                        </p>
                      )}
                      {!pullProgress.status && (
                        <p className="text-[11px] text-slate-500 text-center pt-1">
                          Supports all models from Ollama Library.
                        </p>
                      )}
                    </div>
                  </GlassCard>

                  <GlassCard>
                    <div className="max-w-[550px] mx-auto flex flex-col gap-5">
                      <h3 className="flex items-center gap-3 text-lg font-semibold text-white">
                        <Cpu className="w-5 h-5 text-pink-300" />
                        Installed Models
                      </h3>
                      <div className="flex flex-col gap-3">
                        {models.length === 0 ? (
                          <div className="py-8 text-center text-sm text-slate-500">
                            No models installed.
                          </div>
                        ) : (
                          models.map((model) => (
                            <div
                              key={model.name}
                              className="flex items-center gap-4 rounded-2xl bg-white/6 border border-white/10 px-4 py-3 hover:bg-white/10 transition-colors min-h-[52px]"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-sm font-semibold text-white">
                                  {model.name}
                                </div>
                                <div className="truncate text-xs text-slate-400">
                                  {model.size || "size unknown"}{" "}
                                  {model.modified_at
                                    ? `• ${model.modified_at}`
                                    : ""}
                                </div>
                              </div>
                              <button
                                onClick={() => handleDeleteModel(model.name)}
                                className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-red-400 hover:bg-red-500/15 transition-colors shrink-0"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </GlassCard>
                </div>
                <VllmRuntimeCard />
              </motion.div>
            )}

            {activeTab === "api" && (
              <motion.div
                key="api"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                transition={{ duration: 0.18 }}
              >
                <GlassCard>
                  <div className="max-w-[1200px] mx-auto space-y-8">
                    <h2 className="text-2xl font-semibold text-white">
                      API Configuration
                    </h2>

                    {providersError && (
                      <div className="text-sm text-red-400">
                        {providersError}
                      </div>
                    )}

                    <div className="space-y-4">
                      <div className="text-sm font-medium text-slate-300">
                        LLM Provider
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                        {(["vllm", "ollama", "openai", "anthropic", "local"] as Provider[]).map(
                          (p) => (
                            <button
                              key={p}
                              onClick={() => handleProviderChange(p)}
                              className={`rounded-2xl border px-4 py-3 text-xs font-semibold capitalize transition-all ${
                                activeProvider === p
                                  ? "border-indigo-400 bg-indigo-600/70 text-white shadow-md shadow-indigo-900/40"
                                  : "border-transparent bg-white/8 text-slate-300 hover:bg-white/14"
                              }`}
                            >
                              {p}
                            </button>
                          ),
                        )}
                      </div>
                    </div>

                    <div className="space-y-6">
                      <div>
                        <div className="mb-2 text-sm font-medium text-slate-300">
                          Base URL
                        </div>
                        <input
                          type="text"
                          value={baseUrl}
                          onChange={(e) => setBaseUrl(e.target.value)}
                          placeholder={
                            activeProvider === "vllm"
                              ? "http://vllm.platform-vllm.svc.cluster.local:8000/v1 "
                              : activeProvider === "ollama"
                              ? "http://ollama.platform-ollama.svc:11434"
                              : "https://api.openai.com/v1"
                          }
                          className="w-full bg-black/35 border border-white/12 rounded-2xl px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400/60 focus:ring-1 focus:ring-indigo-400/40"
                        />
                      </div>

                      {activeProvider !== "ollama" && activeProvider !== "local" && (
                        <div>
                          <div className="mb-2 text-sm font-medium text-slate-300">
                            API Key
                          </div>
                          <div className="relative">
                            <input
                              type="password"
                              value={apiKey}
                              onChange={(e) => setApiKey(e.target.value)}
                              placeholder="sk-..."
                              className="w-full bg-black/35 border border-white/12 rounded-2xl px-4 py-3 pl-10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400/60 focus:ring-1 focus:ring-indigo-400/40"
                            />
                            <Key className="absolute left-4 top-[11px] w-4 h-4 text-slate-500" />
                          </div>
                          <p className="mt-2 text-[11px] text-slate-500">
                            Keys are stored securely in Kubernetes Secrets.
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="flex justify-end pt-2">
                      <button
                        onClick={handleSaveProviders}
                        disabled={savingProvider}
                        className={`px-7 py-3 rounded-2xl text-sm font-semibold text-white shadow-lg shadow-indigo-900/40 transition-colors ${
                          savingProvider
                            ? "bg-indigo-600/60 cursor-not-allowed"
                            : "bg-indigo-500 hover:bg-indigo-400"
                        }`}
                      >
                        {savingProvider ? "Saving..." : "Save Configuration"}
                      </button>
                    </div>
                  </div>
                </GlassCard>
              </motion.div>
            )}

            {activeTab === "system" && (
              <motion.div
                key="system"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                transition={{ duration: 0.18 }}
              >
                <GlassCard>
                  <div className="max-w-[1200px] mx-auto">
                    <h2 className="mb-6 text-2xl font-semibold text-white">
                      System Information
                    </h2>
                    <div className="space-y-3 text-sm">
                      <div className="flex items-center justify-between border-b border-white/8 pb-2">
                        <span className="text-slate-400">Version</span>
                        <span className="font-mono text-slate-100">
                          v1.1.0
                        </span>
                      </div>
                      <div className="flex items-center justify-between border-b border-white/8 pb-2">
                        <span className="text-slate-400">Build Date</span>
                        <span className="font-mono text-slate-100">
                          2025-11-21
                        </span>
                      </div>
                      <div className="flex items-center justify-between border-b border-white/8 pb-2">
                        <span className="text-slate-400">Environment</span>
                        <span className="font-mono text-emerald-400">
                          Demo / Lab
                        </span>
                      </div>
                      <div className="flex items-center justify-between pb-2">
                        <span className="text-slate-400">Cluster</span>
                        <span className="font-mono text-slate-100">
                          kind-aiops-platform
                        </span>
                      </div>
                    </div>
                  </div>
                </GlassCard>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
