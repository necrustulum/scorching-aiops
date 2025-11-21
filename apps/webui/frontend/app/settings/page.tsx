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
      rounded-[32px]
      px-10
      py-8
      lg:px-12
      lg:py-10
      border border-white/12
      shadow-[0_18px_60px_rgba(0,0,0,0.55)]
      bg-[rgba(15,23,42,0.9)]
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
    <div className="flex flex-col w-full" style={{ background: "transparent" }}>
      <div className="w-full max-w-6xl mx-auto pt-8 pb-4 px-2 sm:px-4 lg:px-0 space-y-8">
        {/* Заголовок как у Approvals */}
        <div className="space-y-1 pl-1">
          <h1 className="text-[2.7rem] leading-tight font-semibold tracking-tight text-white">
            Platform Settings
          </h1>
          <p className="text-sm text-slate-300">
            Configure AI providers, models, and system preferences
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[220px,1fr] gap-10 items-start">
          {/* Левое вертикальное меню — крупные, воздух между кнопками */}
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
                    gap-3
                    rounded-[999px]
                    px-5
                    py-3.5
                    text-sm
                    font-medium
                    transition-all
                    border
                    ${
                      active
                        ? "bg-white/12 text-white border-white/40 shadow-lg"
                        : "bg-white/3 text-slate-200 border-transparent hover:bg-white/8"
                    }
                  `}
                  style={{
                    minHeight: 52,
                    justifyContent: "flex-start",
                  }}
                >
                  <span className="flex items-center justify-center w-6 h-6 rounded-full bg-white/8">
                    <item.icon className="w-3.5 h-3.5" />
                  </span>
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Основное содержимое */}
          <div className="space-y-6">
            <AnimatePresence mode="wait">
              {activeTab === "models" && (
                <motion.div
                  key="models"
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18 }}
                  className="space-y-6"
                >
                  {/* Ollama статус / инсталляция — одна крупная карточка, как панель Approvals */}
                  <GlassCard>
                    <div className="flex flex-col gap-5">
                      <div className="flex flex-wrap items-center justify-between gap-6">
                        <div className="flex items-center gap-4 min-w-0">
                          <div
                            className={`flex items-center justify-center w-10 h-10 rounded-2xl ${
                              isOllamaReady
                                ? "bg-emerald-500/20"
                                : "bg-slate-600/40"
                            }`}
                          >
                            {ollama.loading || ollama.installing ? (
                              <Loader2 className="w-5 h-5 text-emerald-200 animate-spin" />
                            ) : (
                              <Server className="w-5 h-5 text-emerald-200" />
                            )}
                          </div>
                          <div className="min-w-0 space-y-0.5">
                            <h3 className="text-base font-semibold text-white">
                              Ollama Service
                            </h3>
                            <p className="text-xs text-slate-400 truncate">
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
                              px-5 py-2.5 rounded-full text-xs font-semibold
                              bg-emerald-500 text-black
                              hover:bg-emerald-400
                              shadow-md shadow-emerald-900/30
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
                            className="flex items-center justify-center w-8 h-8 rounded-full bg-white/6 hover:bg-white/12 transition-colors"
                            aria-label="Refresh status"
                          >
                            <RefreshCw className="w-4 h-4 text-slate-200" />
                          </button>
                        </div>
                      </div>

                      {ollama.status && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-y-1 text-[11px] text-slate-400 pt-1">
                          <div>
                            <span className="text-slate-500">Namespace: </span>
                            <span className="text-slate-200">
                              {ollama.status.namespace || "absent"}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">
                              Model pull job:{" "}
                            </span>
                            <span className="text-slate-200">
                              {ollama.status.model_pull_job || "absent"}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">Deployment: </span>
                            <span className="text-slate-200">
                              {ollama.status.deployment || "absent"}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">Model ready: </span>
                            <span className="text-slate-200">
                              {ollama.status.model_ready ? "yes" : "no"}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  </GlassCard>

                  {/* Install model */}
                  <GlassCard>
                    <div className="space-y-4">
                      <div className="flex items-center gap-3">
                        <span className="flex items-center justify-center w-8 h-8 rounded-full bg-indigo-500/20">
                          <Download className="w-4 h-4 text-indigo-200" />
                        </span>
                        <h3 className="text-base font-semibold text-white">
                          Install New Model
                        </h3>
                      </div>

                      <div className="flex flex-col md:flex-row gap-4 items-stretch md:items-center pt-1">
                        <input
                          type="text"
                          value={pullModelInput}
                          onChange={(e) => setPullModelInput(e.target.value)}
                          placeholder="e.g., llama3:latest, mistral:7b-instruct"
                          className="flex-1 bg-black/50 border border-white/10 rounded-[18px] px-5 py-3 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-400/70 focus:ring-1 focus:ring-indigo-400/40"
                        />
                        <button
                          onClick={handlePullModel}
                          disabled={!pullModelInput}
                          className={`
                            px-6 py-2.5 rounded-[999px] text-xs font-semibold
                            bg-indigo-500 text-white hover:bg-indigo-400
                            shadow-md shadow-indigo-900/40
                            transition-all
                            ${!pullModelInput ? "opacity-60 cursor-not-allowed" : ""}
                          `}
                        >
                          Pull
                        </button>
                      </div>

                      <p className="text-[11px] text-slate-500">
                        Supports models from Ollama Library (Llama 3, Mistral, Gemma,
                        Qwen...).
                      </p>
                    </div>
                  </GlassCard>

                  {/* Installed models */}
                  <GlassCard>
                    <h3 className="text-base font-semibold text-white mb-4">
                      Installed Models
                    </h3>
                    <div className="space-y-3">
                      {models.map((model) => (
                        <div
                          key={model.name}
                          className="flex items-center justify-between rounded-[22px] bg-white/4 border border-white/8 px-5 py-3.5 hover:bg-white/8 transition-all"
                        >
                          <div className="flex items-center gap-4 min-w-0">
                            <div className="flex items-center justify-center w-10 h-10 rounded-[18px] bg-gradient-to-br from-indigo-400/24 to-pink-400/24 border border-white/10 shrink-0">
                              <Cpu className="w-5 h-5 text-indigo-100" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-white truncate">
                                {model.name}
                              </div>
                              <div className="text-[11px] text-slate-400 truncate">
                                {model.size} • Updated {model.modified_at}
                              </div>
                            </div>
                          </div>
                          <button
                            onClick={() => handleDeleteModel(model.name)}
                            className="p-2 rounded-full text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-all shrink-0"
                            title="Delete Model"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}

                      {models.length === 0 && (
                        <div className="py-8 text-center text-xs text-slate-500">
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
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18 }}
                  className="space-y-6"
                >
                  <GlassCard>
                    <h3 className="text-base font-semibold text-white mb-5">
                      Active Provider
                    </h3>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      {(["ollama", "openai", "anthropic", "local"] as Provider[]).map(
                        (p) => {
                          const active = provider === p;
                          return (
                            <button
                              key={p}
                              onClick={() => setProvider(p)}
                              className={`
                                rounded-[999px]
                                px-4
                                py-2.5
                                text-[11px]
                                font-medium
                                border
                                transition-all
                                ${
                                  active
                                    ? "bg-indigo-500/24 border-indigo-400 text-white shadow-md shadow-indigo-900/30"
                                    : "bg-white/4 border-white/6 text-slate-300 hover:bg-white/9"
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
                    <h3 className="text-base font-semibold text-white mb-4">
                      Configuration
                    </h3>
                    <div className="space-y-4">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
                          Base URL (Optional)
                        </label>
                        <input
                          type="text"
                          placeholder={
                            provider === "ollama"
                              ? "http://ollama.platform-ollama.svc:11434"
                              : "https://api.openai.com/v1"
                          }
                          className="w-full bg-black/50 border border-white/10 rounded-[18px] px-4 py-3 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-indigo-400/70 focus:ring-1 focus:ring-indigo-400/40"
                        />
                      </div>

                      {provider !== "ollama" && provider !== "local" && (
                        <div>
                          <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
                            API Key
                          </label>
                          <div className="relative">
                            <input
                              type="password"
                              value={apiKey}
                              onChange={(e) => setApiKey(e.target.value)}
                              placeholder="sk-..."
                              className="w-full bg-black/50 border border-white/10 rounded-[18px] px-4 py-3 pl-9 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-indigo-400/70 focus:ring-1 focus:ring-indigo-400/40"
                            />
                            <Key className="absolute left-3 top-3 w-3.5 h-3.5 text-slate-500" />
                          </div>
                          <p className="text-[10px] text-slate-500 mt-2">
                            Keys are stored securely in Kubernetes Secrets.
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="mt-6 flex justify-end">
                      <button className="px-6 py-2.5 bg-indigo-500 hover:bg-indigo-400 text-white rounded-[999px] font-medium text-[11px] transition-all shadow-md shadow-indigo-900/40">
                        Save Changes
                      </button>
                    </div>
                  </GlassCard>
                </motion.div>
              )}

              {activeTab === "system" && (
                <motion.div
                  key="system"
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18 }}
                >
                  <GlassCard>
                    <h3 className="text-base font-semibold text-white mb-5">
                      System Information
                    </h3>
                    <div className="space-y-2 text-[11px]">
                      <div className="flex justify-between py-1.5 border-b border-white/8">
                        <span className="text-slate-400">Version</span>
                        <span className="text-slate-100 font-medium">v1.1.0</span>
                      </div>
                      <div className="flex justify-between py-1.5 border-b border-white/8">
                        <span className="text-slate-400">Build Date</span>
                        <span className="text-slate-100 font-medium">2025-11-21</span>
                      </div>
                      <div className="flex justify-between py-1.5 border-b border-white/8">
                        <span className="text-slate-400">Environment</span>
                        <span className="text-emerald-400 font-medium">
                          Demo / Lab
                        </span>
                      </div>
                      <div className="flex justify-between py-1.5">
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
