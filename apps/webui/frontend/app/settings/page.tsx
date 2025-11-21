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
import axios from "axios";

type Provider = "openai" | "anthropic" | "ollama" | "local";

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

// Карточка с внутренним контейнером, чтобы контент не касался скруглений
const GlassCard = ({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) => (
  <div
    className={`
      glass-card
      rounded-[28px]
      border border-white/10
      shadow-[0_20px_70px_rgba(0,0,0,0.6)]
      bg-[rgba(12,12,14,0.96)]
      overflow-hidden
      ${className}
    `}
  >
    <div className="px-7 py-6 md:px-9 md:py-7 lg:px-10 lg:py-8">{children}</div>
  </div>
);

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<"models" | "api" | "system">(
    "models",
  );
  const [provider, setProvider] = useState<Provider>("ollama");
  const [apiKey, setApiKey] = useState("");

  const [models, setModels] = useState<
    { name: string; size: string; modified_at: string }[]
  >([]);
  const [pullModelInput, setPullModelInput] = useState("");

  const [ollama, setOllama] = useState<OllamaState>({
    status: null,
    loading: true,
    installing: false,
    error: null,
  });

  useEffect(() => {
    setModels([
      { name: "llama3:8b", size: "4.7GB", modified_at: "2025-11-20" },
      { name: "mistral:7b", size: "4.1GB", modified_at: "2025-11-18" },
      { name: "qwen:14b", size: "8.2GB", modified_at: "2025-11-15" },
    ]);
  }, []);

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

  const handlePullModel = async () => {
    if (!pullModelInput) return;
    setModels((prev) => [
      ...prev,
      {
        name: pullModelInput,
        size: "Unknown",
        modified_at: new Date().toISOString().split("T")[0],
      },
    ]);
    setPullModelInput("");
  };

  const handleDeleteModel = (name: string) => {
    setModels((prev) => prev.filter((m) => m.name !== name));
  };

  const isOllamaReady = !!ollama.status?.model_ready;

  return (
    <div className="w-full px-4 md:px-8 lg:px-12 py-8">
      {/* Header */}
      <div className="max-w-4xl mb-10 md:mb-14">
        <h1 className="text-4xl md:text-5xl font-semibold tracking-tight text-white mb-3">
          Platform Settings
        </h1>
        <p className="text-base md:text-lg text-slate-300">
          Manage your AI infrastructure, models, and API configurations.
        </p>
      </div>

      <div className="grid max-w-[1500px] grid-cols-1 gap-10 lg:grid-cols-[260px,1fr]">
        {/* Sidebar */}
        <div className="flex flex-col gap-3 pt-1">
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
                  group flex w-full items-center gap-4 rounded-full px-6 py-3.5 text-left text-sm font-medium transition-all
                  ${
                    isActive
                      ? "bg-white/12 text-white shadow-lg border border-white/25"
                      : "bg-white/4 text-slate-300 border border-transparent hover:bg-white/8 hover:text-white"
                  }
                `}
                style={{ minHeight: 52 }}
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 shrink-0">
                  <item.icon className="h-4 w-4" />
                </span>
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div className="space-y-8">
          <AnimatePresence mode="wait">
            {activeTab === "models" && (
              <motion.div
                key="models"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                transition={{ duration: 0.2 }}
                className="space-y-8"
              >
                {/* Ollama status */}
                <GlassCard>
                  <div className="flex flex-col gap-6">
                    <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
                      <div className="flex items-center gap-5">
                        <div
                          className={`flex h-11 w-11 items-center justify-center rounded-2xl shrink-0 ${
                            isOllamaReady
                              ? "bg-emerald-500/25"
                              : "bg-slate-700/60"
                          }`}
                        >
                          {ollama.loading || ollama.installing ? (
                            <Loader2 className="h-5 w-5 animate-spin text-emerald-300" />
                          ) : (
                            <Server className="h-5 w-5 text-emerald-300" />
                          )}
                        </div>
                        <div className="space-y-1">
                          <h2 className="text-base md:text-lg font-semibold text-white">
                            Ollama Service
                          </h2>
                          <p className="text-xs md:text-sm text-slate-400">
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
                            rounded-full px-5 md:px-6 py-2.5 text-xs md:text-sm font-semibold transition-all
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
                          className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-slate-200 transition-colors hover:bg-white/20 shrink-0"
                          aria-label="Refresh status"
                        >
                          <RefreshCw className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {ollama.status && (
                      <div className="grid grid-cols-1 gap-4 border-t border-white/10 pt-4 text-xs text-slate-300 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <div className="mb-1 text-[10px] uppercase tracking-wide text-slate-500">
                            Namespace
                          </div>
                          <div className="font-mono">
                            {ollama.status.namespace || "absent"}
                          </div>
                        </div>
                        <div>
                          <div className="mb-1 text-[10px] uppercase tracking-wide text-slate-500">
                            Deployment
                          </div>
                          <div className="font-mono">
                            {ollama.status.deployment || "absent"}
                          </div>
                        </div>
                        <div>
                          <div className="mb-1 text-[10px] uppercase tracking-wide text-slate-500">
                            Model pull job
                          </div>
                          <div className="font-mono">
                            {ollama.status.model_pull_job || "absent"}
                          </div>
                        </div>
                        <div>
                          <div className="mb-1 text-[10px] uppercase tracking-wide text-slate-500">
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

                {/* Pull + installed models */}
                <div className="grid grid-cols-1 gap-8 xl:grid-cols-2">
                  <GlassCard>
                    <div className="space-y-5">
                      <h3 className="flex items-center gap-3 text-lg font-semibold text-white">
                        <Download className="h-5 w-5 text-indigo-300" />
                        Pull New Model
                      </h3>
                      <div className="space-y-3">
                        <input
                          type="text"
                          value={pullModelInput}
                          onChange={(e) => setPullModelInput(e.target.value)}
                          placeholder="e.g. llama3:8b"
                          className="w-full rounded-2xl border border-white/10 bg-black/50 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400/70 focus:outline-none focus:ring-2 focus:ring-indigo-400/30"
                        />
                        <button
                          onClick={handlePullModel}
                          disabled={!pullModelInput}
                          className={`
                            w-full rounded-2xl py-3 text-sm font-semibold transition-all
                            ${
                              !pullModelInput
                                ? "cursor-not-allowed bg-white/5 text-slate-500"
                                : "bg-indigo-600 text-white shadow-lg shadow-indigo-900/40 hover:bg-indigo-500"
                            }
                          `}
                        >
                          Pull Model
                        </button>
                        <p className="pt-1 text-center text-[11px] text-slate-500">
                          Supports all models from Ollama Library.
                        </p>
                      </div>
                    </div>
                  </GlassCard>

                  <GlassCard>
                    <div className="flex h-full flex-col">
                      <h3 className="mb-4 flex items-center gap-3 text-lg font-semibold text-white">
                        <Cpu className="h-5 w-5 text-pink-300" />
                        Installed Models
                      </h3>
                      <div className="space-y-3 overflow-y-auto pr-1">
                        {models.length === 0 ? (
                          <div className="py-8 text-center text-sm text-slate-500">
                            No models installed.
                          </div>
                        ) : (
                          models.map((model) => (
                            <div
                              key={model.name}
                              className="flex items-center justify-between gap-4 rounded-2xl border border-white/8 bg-white/5 px-4 py-3 transition-colors hover:bg-white/10"
                            >
                              <div className="min-w-0">
                                <div className="truncate text-sm font-semibold text-white">
                                  {model.name}
                                </div>
                                <div className="truncate text-xs text-slate-400">
                                  {model.size} • {model.modified_at}
                                </div>
                              </div>
                              <button
                                onClick={() => handleDeleteModel(model.name)}
                                className="flex h-8 w-8 items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-red-500/20 hover:text-red-400 shrink-0"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </GlassCard>
                </div>
              </motion.div>
            )}

            {activeTab === "api" && (
              <motion.div
                key="api"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                transition={{ duration: 0.2 }}
                className="space-y-8"
              >
                <GlassCard>
                  <div className="space-y-7">
                    <h2 className="text-2xl font-semibold text-white">
                      API Configuration
                    </h2>

                    <div className="space-y-4">
                      <div className="text-sm font-medium text-slate-300">
                        LLM Provider
                      </div>
                      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                        {(["ollama", "openai", "anthropic", "local"] as Provider[]).map(
                          (p) => {
                            const active = provider === p;
                            return (
                              <button
                                key={p}
                                onClick={() => setProvider(p)}
                                className={`
                                  rounded-2xl border px-4 py-3 text-xs font-semibold capitalize transition-all
                                  ${
                                    active
                                      ? "border-indigo-400 bg-indigo-500/30 text-white shadow-md shadow-indigo-900/40"
                                      : "border-transparent bg-white/6 text-slate-300 hover:bg-white/12"
                                  }
                                `}
                              >
                                {p}
                              </button>
                            );
                          },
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
                          placeholder={
                            provider === "ollama"
                              ? "http://ollama.platform-ollama.svc:11434"
                              : "https://api.openai.com/v1"
                          }
                          className="w-full rounded-2xl border border-white/10 bg-black/50 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400/70 focus:outline-none focus:ring-2 focus:ring-indigo-400/30"
                        />
                      </div>

                      {provider !== "ollama" && provider !== "local" && (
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
                              className="w-full rounded-2xl border border-white/10 bg-black/50 px-4 py-3 pl-10 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400/70 focus:outline-none focus:ring-2 focus:ring-indigo-400/30"
                            />
                            <Key className="absolute left-4 top-[11px] h-4 w-4 text-slate-500" />
                          </div>
                          <p className="mt-2 text-[11px] text-slate-500">
                            Keys are stored securely in Kubernetes Secrets.
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="flex justify-end pt-1">
                      <button className="rounded-full bg-indigo-500 px-7 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-900/40 transition-colors hover:bg-indigo-400">
                        Save Configuration
                      </button>
                    </div>
                  </div>
                </GlassCard>
              </motion.div>
            )}

            {activeTab === "system" && (
              <motion.div
                key="system"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                transition={{ duration: 0.2 }}
              >
                <GlassCard>
                  <h2 className="mb-6 text-2xl font-semibold text-white">
                    System Information
                  </h2>
                  <div className="space-y-3 text-sm">
                    <div className="flex items-center justify-between border-b border-white/8 py-2">
                      <span className="text-slate-400">Version</span>
                      <span className="font-mono text-slate-100">v1.1.0</span>
                    </div>
                    <div className="flex items-center justify-between border-b border-white/8 py-2">
                      <span className="text-slate-400">Build Date</span>
                      <span className="font-mono text-slate-100">2025-11-21</span>
                    </div>
                    <div className="flex items-center justify-between border-b border-white/8 py-2">
                      <span className="text-slate-400">Environment</span>
                      <span className="font-mono text-emerald-400">Demo / Lab</span>
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <span className="text-slate-400">Cluster</span>
                      <span className="font-mono text-slate-100">
                        kind-aiops-platform
                      </span>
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
