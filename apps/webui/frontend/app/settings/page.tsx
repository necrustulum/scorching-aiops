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

// Компонент карточки с увеличенными отступами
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
      p-8 md:p-10
      border border-white/10
      shadow-2xl
      bg-white/5
      backdrop-blur-2xl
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
    <div className="w-full px-4 py-8 md:px-8 lg:px-12">
      {/* Header Section */}
      <div className="mb-12 md:mb-16 max-w-4xl">
        <h1 className="text-4xl md:text-5xl font-bold text-white mb-3 tracking-tight">
          Platform Settings
        </h1>
        <p className="text-lg text-slate-400 font-light">
          Manage your AI infrastructure, models, and API configurations.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-12 items-start max-w-[1600px]">
        {/* Sidebar Navigation */}
        <div className="flex flex-col space-y-3 sticky top-8">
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
                  group flex items-center gap-4 px-6 py-4 rounded-[24px] transition-all duration-300
                  text-left w-full border
                  ${
                    isActive
                      ? "bg-white/10 border-white/20 text-white shadow-lg backdrop-blur-md"
                      : "bg-transparent border-transparent text-slate-400 hover:bg-white/5 hover:text-white"
                  }
                `}
              >
                <item.icon
                  className={`w-6 h-6 transition-colors ${
                    isActive ? "text-indigo-400" : "text-slate-500 group-hover:text-white"
                  }`}
                />
                <span className="text-base font-medium">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Content Area */}
        <div className="min-w-0">
          <AnimatePresence mode="wait">
            {activeTab === "models" && (
              <motion.div
                key="models"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                transition={{ duration: 0.3, ease: "easeOut" }}
                className="space-y-8"
              >
                {/* Ollama Status Card */}
                <GlassCard className="relative overflow-hidden">
                  <div className="absolute top-0 right-0 p-6 opacity-10 pointer-events-none">
                    <Server className="w-64 h-64 text-white" />
                  </div>
                  
                  <div className="relative z-10">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 mb-8">
                      <div className="flex items-center gap-6">
                        <div
                          className={`w-16 h-16 rounded-3xl flex items-center justify-center shadow-inner ${
                            isOllamaReady ? "bg-emerald-500/20" : "bg-slate-800/50"
                          }`}
                        >
                          {ollama.loading || ollama.installing ? (
                            <Loader2 className="w-8 h-8 text-emerald-400 animate-spin" />
                          ) : (
                            <Server className={`w-8 h-8 ${isOllamaReady ? "text-emerald-400" : "text-slate-400"}`} />
                          )}
                        </div>
                        <div>
                          <h2 className="text-2xl font-semibold text-white mb-1">Ollama Service</h2>
                          <p className="text-slate-400">
                            {ollama.loading
                              ? "Checking status..."
                              : isOllamaReady
                              ? "Service is active and ready"
                              : "Service is not running"}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <button
                          onClick={handleInstallOllama}
                          disabled={ollama.installing}
                          className={`
                            px-6 py-3 rounded-full font-semibold text-sm transition-all
                            ${
                              ollama.installing
                                ? "bg-slate-700 text-slate-400 cursor-not-allowed"
                                : "bg-white text-black hover:bg-slate-200 shadow-lg hover:shadow-white/20"
                            }
                          `}
                        >
                          {ollama.installing ? "Installing..." : "Install / Repair"}
                        </button>
                        <button
                          onClick={() => void fetchOllamaStatus()}
                          className="p-3 rounded-full bg-white/10 hover:bg-white/20 transition-colors"
                        >
                          <RefreshCw className="w-5 h-5 text-white" />
                        </button>
                      </div>
                    </div>

                    {ollama.status && (
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-6 pt-6 border-t border-white/10">
                        <div>
                          <div className="text-xs uppercase tracking-wider text-slate-500 mb-1">Namespace</div>
                          <div className="text-white font-mono text-sm">{ollama.status.namespace || "-"}</div>
                        </div>
                        <div>
                          <div className="text-xs uppercase tracking-wider text-slate-500 mb-1">Deployment</div>
                          <div className="text-white font-mono text-sm">{ollama.status.deployment || "-"}</div>
                        </div>
                        <div>
                          <div className="text-xs uppercase tracking-wider text-slate-500 mb-1">Pull Job</div>
                          <div className="text-white font-mono text-sm">{ollama.status.model_pull_job || "-"}</div>
                        </div>
                        <div>
                          <div className="text-xs uppercase tracking-wider text-slate-500 mb-1">Model Ready</div>
                          <div className={`font-medium text-sm ${ollama.status.model_ready ? "text-emerald-400" : "text-yellow-400"}`}>
                            {ollama.status.model_ready ? "Yes" : "No"}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </GlassCard>

                {/* Model Management */}
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
                  {/* Install Model */}
                  <GlassCard className="flex flex-col">
                    <h3 className="text-xl font-semibold text-white mb-6 flex items-center gap-3">
                      <Download className="w-6 h-6 text-indigo-400" />
                      Pull New Model
                    </h3>
                    <div className="flex-1 flex flex-col gap-4">
                      <input
                        type="text"
                        value={pullModelInput}
                        onChange={(e) => setPullModelInput(e.target.value)}
                        placeholder="e.g. llama3:8b"
                        className="w-full bg-black/40 border border-white/10 rounded-2xl px-5 py-4 text-white placeholder:text-slate-600 focus:outline-none focus:border-indigo-500/50 focus:bg-black/60 transition-all"
                      />
                      <button
                        onClick={handlePullModel}
                        disabled={!pullModelInput}
                        className={`
                          w-full py-4 rounded-2xl font-semibold transition-all
                          ${
                            !pullModelInput
                              ? "bg-white/5 text-slate-500 cursor-not-allowed"
                              : "bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-500/30"
                          }
                        `}
                      >
                        Pull Model
                      </button>
                      <p className="text-xs text-slate-500 text-center mt-2">
                        Supports all models from Ollama Library
                      </p>
                    </div>
                  </GlassCard>

                  {/* Installed Models List */}
                  <GlassCard className="flex flex-col">
                    <h3 className="text-xl font-semibold text-white mb-6 flex items-center gap-3">
                      <Cpu className="w-6 h-6 text-pink-400" />
                      Installed Models
                    </h3>
                    <div className="space-y-3 max-h-[400px] overflow-y-auto pr-2 custom-scrollbar">
                      {models.length === 0 ? (
                        <div className="text-center py-12 text-slate-500">No models found</div>
                      ) : (
                        models.map((model) => (
                          <div
                            key={model.name}
                            className="flex items-center justify-between p-4 rounded-2xl bg-white/5 hover:bg-white/10 transition-colors border border-white/5"
                          >
                            <div>
                              <div className="font-medium text-white">{model.name}</div>
                              <div className="text-xs text-slate-400">{model.size} • {model.modified_at}</div>
                            </div>
                            <button
                              onClick={() => handleDeleteModel(model.name)}
                              className="p-2 rounded-xl hover:bg-red-500/20 text-slate-400 hover:text-red-400 transition-colors"
                            >
                              <Trash2 className="w-5 h-5" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </GlassCard>
                </div>
              </motion.div>
            )}

            {activeTab === "api" && (
              <motion.div
                key="api"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                transition={{ duration: 0.3 }}
              >
                <GlassCard>
                  <h2 className="text-2xl font-semibold text-white mb-8">API Configuration</h2>
                  
                  <div className="space-y-8">
                    <div>
                      <label className="block text-sm font-medium text-slate-400 mb-4">LLM Provider</label>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                        {(["ollama", "openai", "anthropic", "local"] as Provider[]).map((p) => (
                          <button
                            key={p}
                            onClick={() => setProvider(p)}
                            className={`
                              py-4 rounded-2xl font-medium transition-all border
                              ${
                                provider === p
                                  ? "bg-indigo-600 border-indigo-500 text-white shadow-lg shadow-indigo-500/20"
                                  : "bg-white/5 border-transparent text-slate-400 hover:bg-white/10"
                              }
                            `}
                          >
                            <span className="capitalize">{p}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-6">
                      <div>
                        <label className="block text-sm font-medium text-slate-400 mb-2">Base URL</label>
                        <input
                          type="text"
                          placeholder={
                            provider === "ollama"
                              ? "http://ollama.platform-ollama.svc:11434"
                              : "https://api.openai.com/v1"
                          }
                          className="w-full bg-black/40 border border-white/10 rounded-2xl px-5 py-4 text-white focus:border-indigo-500/50 focus:outline-none transition-colors"
                        />
                      </div>

                      {provider !== "ollama" && provider !== "local" && (
                        <div>
                          <label className="block text-sm font-medium text-slate-400 mb-2">API Key</label>
                          <div className="relative">
                            <input
                              type="password"
                              value={apiKey}
                              onChange={(e) => setApiKey(e.target.value)}
                              placeholder="sk-..."
                              className="w-full bg-black/40 border border-white/10 rounded-2xl px-5 py-4 pl-12 text-white focus:border-indigo-500/50 focus:outline-none transition-colors"
                            />
                            <Key className="absolute left-4 top-4 w-5 h-5 text-slate-500" />
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="flex justify-end pt-4">
                      <button className="px-8 py-4 bg-white text-black font-semibold rounded-full hover:bg-slate-200 transition-colors shadow-lg hover:shadow-white/10">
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
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                transition={{ duration: 0.3 }}
              >
                <GlassCard>
                  <h2 className="text-2xl font-semibold text-white mb-8">System Information</h2>
                  <div className="space-y-6">
                    {[
                      { label: "Version", value: "v1.1.0" },
                      { label: "Build Date", value: "2025-11-21" },
                      { label: "Environment", value: "Production", color: "text-emerald-400" },
                      { label: "Cluster", value: "kind-aiops-platform" },
                    ].map((row, i) => (
                      <div key={i} className="flex justify-between items-center py-4 border-b border-white/5 last:border-0">
                        <span className="text-slate-400">{row.label}</span>
                        <span className={`font-mono ${row.color || "text-white"}`}>{row.value}</span>
                      </div>
                    ))}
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
