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
      px-10 py-8 lg:py-10
      rounded-3xl
      shadow-xl
      border border-white/12
      bg-white/6
      overflow-hidden
      ${className}
    `}
    style={{ maxWidth: "100%", marginBottom: "2rem" }}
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
    // Здесь только UI-симуляция; реальный pull делает backend / Kubernetes.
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
    <div className="flex flex-col items-center w-full" style={{ background: "transparent" }}>
      <div className="w-full max-w-5xl px-6 mx-auto pt-8">
        <div style={{ marginBottom: "2.4rem" }}>
          <h1 className="text-[2.6rem] lg:text-5xl font-bold tracking-tight mb-2 bg-clip-text text-transparent bg-gradient-to-r from-indigo-200 via-blue-100 to-pink-200 drop-shadow-xl">
            Platform Settings
          </h1>
          <p className="text-slate-300 text-lg" style={{ lineHeight: 1.7 }}>
            Configure AI providers, models, and system preferences
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[230px_1fr] gap-10">
          <div className="space-y-3 flex flex-col">
            {[
              { id: "models", label: "AI Models", icon: Cpu },
              { id: "api", label: "API Keys", icon: Key },
              { id: "system", label: "System", icon: Server },
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id as any)}
                className={`
                  flex items-center gap-3 px-6 py-4 
                  rounded-2xl glass-interactive font-medium text-base
                  ${
                    activeTab === item.id
                      ? "bg-white/12 text-white shadow-lg border border-white/18"
                      : "text-slate-300 hover:bg-white/8 border border-transparent"
                  }
                  transition-all duration-200
                `}
                style={{ fontSize: "1.05rem", minHeight: 54 }}
              >
                <item.icon className="w-6 h-6" />
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          <div>
            <AnimatePresence mode="wait">
              {activeTab === "models" && (
                <motion.div
                  key="models"
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18 }}
                  className="space-y-8"
                >
                  <GlassCard className="flex flex-col gap-6 mb-8">
                    <div className="flex flex-wrap items-center justify-between gap-6">
                      <div className="flex items-center gap-5 min-w-0">
                        <div
                          className={`p-4 rounded-2xl ${
                            isOllamaReady
                              ? "bg-emerald-700/35"
                              : "bg-slate-700/50"
                          }`}
                        >
                          {ollama.loading || ollama.installing ? (
                            <Loader2 className="w-7 h-7 text-emerald-200 animate-spin" />
                          ) : (
                            <Server className="w-7 h-7 text-emerald-200" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-semibold text-xl text-white mb-1 truncate">
                            Ollama Service
                          </h3>
                          <p className="text-sm text-slate-400 truncate">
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
                            px-6 py-2.5 rounded-xl text-sm font-semibold
                            bg-gradient-to-r from-emerald-500 to-emerald-400
                            hover:from-emerald-400 hover:to-emerald-300
                            text-black shadow-lg shadow-emerald-900/30
                            transition-all
                            ${ollama.installing ? "opacity-60 cursor-not-allowed" : ""}
                          `}
                        >
                          {ollama.installing ? "Installing..." : "Install / Repair Ollama"}
                        </button>
                        <button
                          onClick={() => void fetchOllamaStatus()}
                          className="p-2.5 bg-white/8 hover:bg-white/14 rounded-xl transition-colors flex items-center"
                          aria-label="Refresh status"
                        >
                          <RefreshCw className="w-5 h-5 text-slate-300" />
                        </button>
                      </div>
                    </div>

                    {ollama.status && (
                      <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-slate-400">
                        <div className="space-y-1">
                          <div>
                            <span className="text-slate-500">Namespace: </span>
                            <span className="text-slate-200">
                              {ollama.status.namespace || "—"}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">Deployment: </span>
                            <span className="text-slate-200">
                              {ollama.status.deployment || "—"}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">Service: </span>
                            <span className="text-slate-200">
                              {ollama.status.service || "—"}
                            </span>
                          </div>
                        </div>
                        <div className="space-y-1">
                          <div>
                            <span className="text-slate-500">Model pull job: </span>
                            <span className="text-slate-200">
                              {ollama.status.model_pull_job || "—"}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">Model ready: </span>
                            <span className="text-slate-200">
                              {ollama.status.model_ready ? "yes" : "no"}
                            </span>
                          </div>
                          {ollama.status.pods?.length > 0 && (
                            <div>
                              <span className="text-slate-500">Pods: </span>
                              <span className="text-slate-200">
                                {ollama.status.pods
                                  .map((p) => `${p.name} (${p.phase})`)
                                  .join(", ")}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </GlassCard>

                  <GlassCard>
                    <h3 className="text-xl font-semibold mb-6 flex items-center gap-3 text-white">
                      <Download className="w-6 h-6 text-indigo-200" />
                      Install New Model
                    </h3>
                    <div className="flex flex-col md:flex-row gap-5 items-stretch md:items-center">
                      <input
                        type="text"
                        value={pullModelInput}
                        onChange={(e) => setPullModelInput(e.target.value)}
                        placeholder="e.g., llama3:latest, mistral:7b-instruct"
                        className="flex-1 bg-black/40 border border-white/10 rounded-xl px-6 py-4 text-base text-white placeholder-slate-500 focus:outline-none focus:border-indigo-400/60 focus:ring-2 focus:ring-indigo-400/15 transition-all"
                        style={{ minHeight: 48 }}
                      />
                      <button
                        onClick={handlePullModel}
                        disabled={!pullModelInput}
                        className={`
                          px-8 py-3.5 rounded-xl font-semibold flex items-center justify-center gap-2 text-sm
                          bg-gradient-to-r from-indigo-600 to-blue-500 hover:from-indigo-500 hover:to-blue-400 shadow-lg shadow-indigo-900/20 transition-all
                          ${!pullModelInput ? "opacity-60 cursor-not-allowed" : ""}
                        `}
                      >
                        <Download className="w-5 h-5" />
                        Pull
                      </button>
                    </div>
                    <p className="text-xs text-slate-400 mt-3 ml-2">
                      Supports models from Ollama Library (Llama 3, Mistral, Gemma, Qwen...).
                    </p>
                  </GlassCard>

                  <GlassCard>
                    <h3 className="text-xl font-semibold mb-6 text-white">Installed Models</h3>
                    <div className="space-y-5">
                      {models.map((model) => (
                        <div
                          key={model.name}
                          className="flex items-center justify-between p-5 bg-white/7 border border-white/10 rounded-2xl hover:bg-white/10 transition-all"
                          style={{ minHeight: "68px" }}
                        >
                          <div className="flex items-center gap-5 min-w-0">
                            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-indigo-400/20 to-pink-400/20 flex items-center justify-center border border-white/8 shrink-0">
                              <Cpu className="w-6 h-6 text-indigo-200" />
                            </div>
                            <div className="min-w-0">
                              <h4 className="font-semibold text-base text-white truncate">
                                {model.name}
                              </h4>
                              <p className="text-xs text-slate-400 truncate">
                                {model.size} • Updated {model.modified_at}
                              </p>
                            </div>
                          </div>
                          <button
                            onClick={() => handleDeleteModel(model.name)}
                            className="p-2.5 text-slate-400 hover:text-red-400 hover:bg-red-600/10 rounded-xl transition-all group shrink-0"
                            title="Delete Model"
                          >
                            <Trash2 className="w-5 h-5 group-hover:scale-110 transition-transform" />
                          </button>
                        </div>
                      ))}

                      {models.length === 0 && (
                        <div className="text-center py-10 text-slate-500 text-sm">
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
                  className="space-y-8"
                >
                  <GlassCard>
                    <h3 className="text-xl font-semibold mb-6 text-white">Active Provider</h3>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      {(["ollama", "openai", "anthropic", "local"] as Provider[]).map((p) => (
                        <button
                          key={p}
                          onClick={() => setProvider(p)}
                          className={`
                            px-4 py-3 rounded-xl border text-xs font-medium
                            ${
                              provider === p
                                ? "bg-indigo-500/20 border-indigo-500/50 text-white shadow-md shadow-indigo-900/30"
                                : "bg-white/5 border-white/5 text-slate-400 hover:bg-white/10 hover:border-white/10"
                            }
                            transition-all
                          `}
                        >
                          <span className="capitalize">{p}</span>
                        </button>
                      ))}
                    </div>
                  </GlassCard>

                  <GlassCard>
                    <h3 className="text-xl font-semibold mb-5 text-white">Configuration</h3>
                    <div className="space-y-5">
                      <div>
                        <label className="block text-xs font-medium text-slate-400 mb-1.5">
                          Base URL (Optional)
                        </label>
                        <input
                          type="text"
                          placeholder={
                            provider === "ollama"
                              ? "http://ollama.platform-ollama.svc:11434"
                              : "https://api.openai.com/v1"
                          }
                          className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-400/60 focus:ring-2 focus:ring-indigo-400/15 transition-all"
                        />
                      </div>

                      {provider !== "ollama" && provider !== "local" && (
                        <div>
                          <label className="block text-xs font-medium text-slate-400 mb-1.5">
                            API Key
                          </label>
                          <div className="relative">
                            <input
                              type="password"
                              value={apiKey}
                              onChange={(e) => setApiKey(e.target.value)}
                              placeholder="sk-..."
                              className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 pl-10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-400/60 focus:ring-2 focus:ring-indigo-400/15 transition-all"
                            />
                            <Key className="absolute left-3 top-3 w-4 h-4 text-slate-500" />
                          </div>
                          <p className="text-[11px] text-slate-500 mt-2">
                            Keys are stored securely in Kubernetes Secrets.
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="mt-6 flex justify-end">
                      <button className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-medium text-xs transition-all shadow-lg shadow-indigo-900/30">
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
                    <h3 className="text-xl font-semibold mb-6 text-white">System Information</h3>
                    <div className="space-y-3 text-xs">
                      <div className="flex justify-between py-2 border-b border-white/8">
                        <span className="text-slate-400">Version</span>
                        <span className="text-white font-medium">v1.1.0</span>
                      </div>
                      <div className="flex justify-between py-2 border-b border-white/8">
                        <span className="text-slate-400">Build Date</span>
                        <span className="text-white font-medium">2025-11-21</span>
                      </div>
                      <div className="flex justify-between py-2 border-b border-white/8">
                        <span className="text-slate-400">Environment</span>
                        <span className="text-emerald-400 font-medium">Demo / Lab</span>
                      </div>
                      <div className="flex justify-between py-2">
                        <span className="text-slate-400">Cluster</span>
                        <span className="text-slate-200 font-medium">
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
