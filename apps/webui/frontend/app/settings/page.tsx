"use client";

import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Cpu,
  Key,
  Download,
  Trash2,
  CheckCircle,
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
      px-8
      py-7
      lg:px-12
      lg:py-10
      border border-white/10
      shadow-[0_20px_70px_rgba(0,0,0,0.6)]
      bg-[rgba(15,23,42,0.85)]
      ${className}
    `}
  >
    {children}
  </div>
);

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<"models" | "api" | "system">("models");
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
      setOllama({ status: res.data, loading: false, installing: false, error: null });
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
    <div className="flex flex-col w-full min-h-screen" style={{ background: "transparent" }}>
      <div className="w-full max-w-7xl mx-auto pt-10 pb-8 px-4 sm:px-6 lg:px-8 space-y-10">
        {/* Header */}
        <div className="space-y-2">
          <h1 className="text-4xl lg:text-5xl font-bold tracking-tight text-white">
            Platform Settings
          </h1>
          <p className="text-base text-slate-300">
            Configure AI providers, models, and system preferences
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[240px,1fr] gap-8 items-start">
          {/* Sidebar Navigation */}
          <div className="space-y-4">
            {[
              { id: "models", label: "AI Models", icon: Cpu },
              { id: "api", label: "API Keys", icon: Key },
              { id: "system", label: "System", icon: Server },
            ].map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id as any)}
                  className={`
                    w-full
                    flex items-center
                    gap-4
                    rounded-full
                    px-6
                    py-4
                    text-sm
                    font-medium
                    transition-all
                    border
                    ${
                      active
                        ? "bg-white/12 text-white border-white/30 shadow-lg"
                        : "bg-white/4 text-slate-300 border-transparent hover:bg-white/8"
                    }
                  `}
                  style={{
                    minHeight: 56,
                  }}
                >
                  <span className="flex items-center justify-center w-7 h-7 rounded-full bg-white/10">
                    <item.icon className="w-4 h-4" />
                  </span>
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Main Content */}
          <div className="space-y-7">
            <AnimatePresence mode="wait">
              {activeTab === "models" && (
                <motion.div
                  key="models"
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-7"
                >
                  {/* Ollama Service Card */}
                  <GlassCard>
                    <div className="space-y-6">
                      <div className="flex flex-wrap items-start justify-between gap-6">
                        <div className="flex items-start gap-5 min-w-0">
                          <div
                            className={`flex items-center justify-center w-12 h-12 rounded-2xl shrink-0 ${
                              isOllamaReady
                                ? "bg-emerald-500/25"
                                : "bg-slate-600/40"
                            }`}
                          >
                            {ollama.loading || ollama.installing ? (
                              <Loader2 className="w-6 h-6 text-emerald-200 animate-spin" />
                            ) : (
                              <Server className="w-6 h-6 text-emerald-200" />
                            )}
                          </div>
                          <div className="min-w-0 space-y-1 pt-1">
                            <h3 className="text-lg font-semibold text-white">
                              Ollama Service
                            </h3>
                            <p className="text-sm text-slate-400">
                              {ollama.loading
                                ? "Checking cluster state..."
                                : ollama.error
                                ? ollama.error
                                : isOllamaReady
                                ? "Active & Ready"
                                : "Not installed or model not pulled yet."}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <button
                            onClick={handleInstallOllama}
                            disabled={ollama.installing}
                            className={`
                              px-6 py-3 rounded-full text-sm font-semibold
                              bg-emerald-500 text-black
                              hover:bg-emerald-400
                              shadow-lg shadow-emerald-900/40
                              transition-all
                              ${
                                ollama.installing
                                  ? "opacity-60 cursor-not-allowed"
                                  : ""
                              }
                            `}
                          >
                            {ollama.installing
                              ? "Installing..."
                              : "Install / Repair Ollama"}
                          </button>
                          <button
                            onClick={() => void fetchOllamaStatus()}
                            className="flex items-center justify-center w-10 h-10 rounded-full bg-white/8 hover:bg-white/14 transition-colors"
                            aria-label="Refresh"
                          >
                            <RefreshCw className="w-5 h-5 text-slate-300" />
                          </button>
                        </div>
                      </div>

                      {ollama.status && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-400 pt-2">
                          <div className="space-y-1">
                            <div>
                              <span className="text-slate-500">Namespace: </span>
                              <span className="text-slate-200">
                                {ollama.status.namespace || "absent"}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-500">Deployment: </span>
                              <span className="text-slate-200">
                                {ollama.status.deployment || "absent"}
                              </span>
                            </div>
                          </div>
                          <div className="space-y-1">
                            <div>
                              <span className="text-slate-500">Model pull job: </span>
                              <span className="text-slate-200">
                                {ollama.status.model_pull_job || "absent"}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-500">Model ready: </span>
                              <span className="text-slate-200">
                                {ollama.status.model_ready ? "no" : "no"}
                              </span>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </GlassCard>

                  {/* Install New Model */}
                  <GlassCard>
                    <div className="space-y-5">
                      <div className="flex items-center gap-3">
                        <span className="flex items-center justify-center w-10 h-10 rounded-full bg-indigo-500/20">
                          <Download className="w-5 h-5 text-indigo-200" />
                        </span>
                        <h3 className="text-lg font-semibold text-white">
                          Install New Model
                        </h3>
                      </div>

                      <div className="flex flex-col md:flex-row gap-4 items-stretch md:items-center">
                        <input
                          type="text"
                          value={pullModelInput}
                          onChange={(e) => setPullModelInput(e.target.value)}
                          placeholder="e.g., llama3:latest, mistral:7b-instruct"
                          className="flex-1 bg-black/60 border border-white/10 rounded-2xl px-6 py-4 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-400/30 transition-all"
                        />
                        <button
                          onClick={handlePullModel}
                          disabled={!pullModelInput}
                          className={`
                            px-8 py-3.5 rounded-full text-sm font-semibold
                            bg-indigo-500 text-white hover:bg-indigo-400
                            shadow-lg shadow-indigo-900/40
                            transition-all
                            ${!pullModelInput ? "opacity-60 cursor-not-allowed" : ""}
                          `}
                        >
                          Pull
                        </button>
                      </div>

                      <p className="text-xs text-slate-500 pl-1">
                        Supports models from Ollama Library (Llama 3, Mistral, Gemma,
                        Qwen...).
                      </p>
                    </div>
                  </GlassCard>

                  {/* Installed Models */}
                  <GlassCard>
                    <h3 className="text-lg font-semibold text-white mb-5">
                      Installed Models
                    </h3>
                    <div className="space-y-4">
                      {models.map((model) => (
                        <div
                          key={model.name}
                          className="flex items-center justify-between rounded-[24px] bg-white/5 border border-white/10 px-6 py-5 hover:bg-white/9 transition-all"
                        >
                          <div className="flex items-center gap-5 min-w-0">
                            <div className="flex items-center justify-center w-12 h-12 rounded-2xl bg-gradient-to-br from-indigo-400/25 to-pink-400/25 border border-white/10 shrink-0">
                              <Cpu className="w-6 h-6 text-indigo-100" />
                            </div>
                            <div className="min-w-0 space-y-0.5">
                              <div className="text-sm font-semibold text-white truncate">
                                {model.name}
                              </div>
                              <div className="text-xs text-slate-400 truncate">
                                {model.size} • Updated {model.modified_at}
                              </div>
                            </div>
                          </div>
                          <button
                            onClick={() => handleDeleteModel(model.name)}
                            className="p-2.5 rounded-xl text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-all shrink-0"
                            title="Delete"
                          >
                            <Trash2 className="w-5 h-5" />
                          </button>
                        </div>
                      ))}

                      {models.length === 0 && (
                        <div className="py-10 text-center text-sm text-slate-500">
                          No models installed. Pull one to get started.
                        </div>
                      )}
                    </div>
                  </GlassCard>
                </motion.div>
              )}

              {activeTab === "api" && (
                <motion.div
                  key="api"
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-7"
                >
                  <GlassCard>
                    <h3 className="text-lg font-semibold text-white mb-6">
                      Active Provider
                    </h3>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      {(["ollama", "openai", "anthropic", "local"] as Provider[]).map(
                        (p) => {
                          const active = provider === p;
                          return (
                            <button
                              key={p}
                              onClick={() => setProvider(p)}
                              className={`
                                rounded-full
                                px-5
                                py-3
                                text-xs
                                font-medium
                                border
                                transition-all
                                ${
                                  active
                                    ? "bg-indigo-500/25 border-indigo-400/50 text-white shadow-md"
                                    : "bg-white/5 border-white/8 text-slate-300 hover:bg-white/10"
                                }
                              `}
                            >
                              <span className="capitalize">{p}</span>
                            </button>
                          );
                        }
                      )}
                    </div>
                  </GlassCard>

                  <GlassCard>
                    <h3 className="text-lg font-semibold text-white mb-5">
                      Configuration
                    </h3>
                    <div className="space-y-5">
                      <div>
                        <label className="block text-xs font-medium text-slate-400 mb-2">
                          Base URL (Optional)
                        </label>
                        <input
                          type="text"
                          placeholder={
                            provider === "ollama"
                              ? "http://ollama.platform-ollama.svc:11434"
                              : "https://api.openai.com/v1"
                          }
                          className="w-full bg-black/60 border border-white/10 rounded-2xl px-5 py-3.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-400/30 transition-all"
                        />
                      </div>

                      {provider !== "ollama" && provider !== "local" && (
                        <div>
                          <label className="block text-xs font-medium text-slate-400 mb-2">
                            API Key
                          </label>
                          <div className="relative">
                            <input
                              type="password"
                              value={apiKey}
                              onChange={(e) => setApiKey(e.target.value)}
                              placeholder="sk-..."
                              className="w-full bg-black/60 border border-white/10 rounded-2xl px-5 py-3.5 pl-11 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-400/30 transition-all"
                            />
                            <Key className="absolute left-4 top-4 w-4 h-4 text-slate-500" />
                          </div>
                          <p className="text-[11px] text-slate-500 mt-2 pl-1">
                            Keys are stored securely in Kubernetes Secrets.
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="mt-7 flex justify-end">
                      <button className="px-7 py-3 bg-indigo-500 hover:bg-indigo-400 text-white rounded-full font-medium text-sm transition-all shadow-lg shadow-indigo-900/40">
                        Save Changes
                      </button>
                    </div>
                  </GlassCard>
                </motion.div>
              )}

              {activeTab === "system" && (
                <motion.div
                  key="system"
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.2 }}
                >
                  <GlassCard>
                    <h3 className="text-lg font-semibold text-white mb-6">
                      System Information
                    </h3>
                    <div className="space-y-3 text-sm">
                      <div className="flex justify-between py-2 border-b border-white/8">
                        <span className="text-slate-400">Version</span>
                        <span className="text-slate-100 font-medium">v1.1.0</span>
                      </div>
                      <div className="flex justify-between py-2 border-b border-white/8">
                        <span className="text-slate-400">Build Date</span>
                        <span className="text-slate-100 font-medium">2025-11-21</span>
                      </div>
                      <div className="flex justify-between py-2 border-b border-white/8">
                        <span className="text-slate-400">Environment</span>
                        <span className="text-emerald-400 font-medium">
                          Demo / Lab
                        </span>
                      </div>
                      <div className="flex justify-between py-2">
                        <span className="text-slate-400">Cluster</span>
                        <span className="text-slate-100 font-medium">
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
    </div>
  );
}
