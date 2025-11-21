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

// --- Types ---
type Provider = "openai" | "anthropic" | "ollama" | "local";
interface OllamaPodInfo { name: string; phase: string; }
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

// --- GlassCard as seen in Approvals ---
const GlassCard = ({
  children, style, className = "",
}: { children: React.ReactNode; style?: any; className?: string }) => (
  <div
    className={`glass-card rounded-[28px] bg-[rgba(14,16,20,0.94)] border border-white/12 shadow-2xl mb-8 ${className}`}
    style={{
      padding: "2.5rem 2.5rem",
      ...style
    }}
  >
    {children}
  </div>
);

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<"models" | "api" | "system">("models");
  const [provider, setProvider] = useState<Provider>("ollama");
  const [apiKey, setApiKey] = useState("");
  const [models, setModels] = useState<{ name: string; size: string; modified_at: string }[]>([]);
  const [pullModelInput, setPullModelInput] = useState("");
  const [ollama, setOllama] = useState<OllamaState>({ status: null, loading: true, installing: false, error: null });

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
      const msg = e?.response?.data?.detail || e?.message || "Failed to fetch Ollama status from backend";
      setOllama({ status: null, loading: false, installing: false, error: msg });
    }
  };

  useEffect(() => { void fetchOllamaStatus(); }, []);
  const handleInstallOllama = async () => {
    setOllama((prev) => ({ ...prev, installing: true, error: null }));
    try {
      await axios.post("/api/admin/ollama/install");
      await fetchOllamaStatus();
    } catch (e: any) {
      const msg = e?.response?.data?.detail || e?.message || "Install failed.";
      setOllama((prev) => ({ ...prev, installing: false, error: msg }));
    }
  };

  const handlePullModel = async () => {
    if (!pullModelInput) return;
    setModels((prev) => [...prev, { name: pullModelInput, size: "Unknown", modified_at: new Date().toISOString().split("T")[0] }]);
    setPullModelInput("");
  };
  const handleDeleteModel = (name: string) => setModels((prev) => prev.filter((m) => m.name !== name));
  const isOllamaReady = !!ollama.status?.model_ready;

  return (
    <div className="w-full max-w-[1550px] mx-auto px-4 py-8">
      {/* Header */}
      <GlassCard style={{ marginBottom: "2.5rem" }}>
        <div className="flex flex-wrap items-center gap-5">
          <h1 className="text-4xl font-bold text-white tracking-tight mb-1">Platform Settings</h1>
        </div>
        <p className="text-white/60 text-lg font-light">Manage your AI infrastructure, models, and API configurations.</p>
      </GlassCard>

      <div className="flex flex-col lg:flex-row gap-8">
        {/* Sidebar */}
        <div className="flex flex-row lg:flex-col gap-3 items-stretch mb-4 lg:mb-0 min-w-[220px]" style={{ flexShrink: 0 }}>
          {[{ id: "models", label: "AI Models", icon: Cpu }, { id: "api", label: "API Keys", icon: Key }, { id: "system", label: "System", icon: Server }]
            .map((item) => (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id as any)}
                className={`
                  flex items-center gap-3 px-6 py-4 rounded-[22px] font-medium text-base transition-all
                  ${activeTab === item.id
                    ? "bg-white/10 border border-white/20 shadow text-white"
                    : "bg-white/3 border border-transparent text-slate-300 hover:bg-white/7"}
                `}
                style={{ minHeight: 54 }}
              >
                <item.icon className="w-6 h-6 mr-2" />
                <span className="truncate">{item.label}</span>
              </button>
            ))
          }
        </div>

        {/* Tab Content */}
        <div className="flex-1 min-w-0">
          <AnimatePresence mode="wait">
            {activeTab === "models" && (
              <motion.div
                key="models"
                initial={{ opacity: 0, y: 22 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                transition={{ duration: 0.18 }}
                className="space-y-11"
              >
                {/* Ollama Service */}
                <GlassCard>
                  <div className="flex flex-col md:flex-row items-center md:items-start gap-8">
                    <span className="flex items-center justify-center w-14 h-14 rounded-2xl bg-emerald-500/15">
                      <Server className={`w-8 h-8 ${isOllamaReady ? "text-emerald-400" : "text-slate-500"}`} />
                    </span>
                    <div className="flex-grow">
                      <h2 className="text-2xl font-bold text-white mb-1">Ollama Service</h2>
                      <div className="text-slate-400 text-base font-normal">
                        {ollama.loading ? "Checking status..." :
                          ollama.error ? ollama.error :
                            isOllamaReady ? "Service is active and ready." : "Service is not running or model not pulled yet."}
                      </div>
                      {ollama.status && (
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-6 mt-8 text-sm text-white/70">
                          <div>
                            <div className="uppercase text-xs text-white/40 tracking-wider mb-1">Namespace</div>
                            <span className="font-mono">{ollama.status.namespace || "absent"}</span>
                          </div>
                          <div>
                            <div className="uppercase text-xs text-white/40 tracking-wider mb-1">Deployment</div>
                            <span className="font-mono">{ollama.status.deployment || "absent"}</span>
                          </div>
                          <div>
                            <div className="uppercase text-xs text-white/40 tracking-wider mb-1">Model Pull Job</div>
                            <span className="font-mono">{ollama.status.model_pull_job || "absent"}</span>
                          </div>
                          <div>
                            <div className="uppercase text-xs text-white/40 tracking-wider mb-1">Model Ready</div>
                            <span className={`font-mono ${ollama.status.model_ready ? "text-emerald-400" : "text-yellow-400"}`}>{ollama.status.model_ready ? "yes" : "no"}</span>
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="flex flex-col items-center gap-4 shrink-0 w-fit">
                      <button
                        onClick={handleInstallOllama}
                        disabled={ollama.installing}
                        className={`px-7 py-3 rounded-xl font-semibold text-sm bg-green-400/80 hover:bg-green-400/95 text-black transition-all ${ollama.installing ? "opacity-60 cursor-not-allowed" : ""}`}>
                        {ollama.installing ? "Installing..." : "Install / Repair Ollama"}
                      </button>
                      <button
                        onClick={() => void fetchOllamaStatus()}
                        className="flex items-center justify-center w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 transition"
                      >
                        <RefreshCw className="w-5 h-5 text-slate-200" />
                      </button>
                    </div>
                  </div>
                </GlassCard>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
                  {/* Pull New Model */}
                  <GlassCard>
                    <h3 className="flex items-center gap-3 mb-7 text-lg font-semibold text-white">
                      <Download className="w-6 h-6 text-indigo-400" />
                      Pull New Model
                    </h3>
                    <input
                      type="text"
                      value={pullModelInput}
                      onChange={(e) => setPullModelInput(e.target.value)}
                      placeholder="e.g. llama3:8b"
                      className="w-full rounded-xl border border-white/10 bg-black/30 px-4 py-4 mb-5 text-white text-base focus:border-indigo-400/50"
                    />
                    <button
                      onClick={handlePullModel}
                      disabled={!pullModelInput}
                      className={`w-full py-4 rounded-xl font-semibold ${!pullModelInput ? "bg-white/5 text-slate-500 cursor-not-allowed" : "bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-800/30"}`}>
                      Pull Model
                    </button>
                    <div className="pt-5 text-center text-xs text-slate-400">Supports all models from Ollama Library</div>
                  </GlassCard>

                  {/* Installed Models */}
                  <GlassCard>
                    <h3 className="flex items-center gap-3 mb-7 text-lg font-semibold text-white">
                      <Cpu className="w-6 h-6 text-pink-400" />
                      Installed Models
                    </h3>
                    <div className="flex flex-col gap-4">
                      {models.length === 0
                        ? <div className="text-center text-base text-slate-500 py-10">No models installed</div>
                        : models.map((model) => (
                          <div className="flex items-center gap-5 px-3 py-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/8 transition-all min-h-[56px]" key={model.name}>
                            <div className="flex-1 min-w-0">
                              <div className="truncate text-base font-semibold text-white">{model.name}</div>
                              <div className="truncate text-xs text-slate-400">{model.size} • {model.modified_at}</div>
                            </div>
                            <button
                              onClick={() => handleDeleteModel(model.name)}
                              className="p-3 rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition"
                              title="Delete"
                            >
                              <Trash2 className="w-5 h-5" />
                            </button>
                          </div>
                        ))}
                    </div>
                  </GlassCard>
                </div>
              </motion.div>
            )}

            {activeTab === "api" && (
              <motion.div
                key="api"
                initial={{ opacity: 0, y: 22 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                transition={{ duration: 0.18 }}
              >
                <GlassCard>
                  <h2 className="text-2xl font-bold text-white mb-8">API Configuration</h2>
                  <div className="space-y-8">
                    <div>
                      <div className="text-base font-medium text-slate-300 mb-3">LLM Provider</div>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                        {(["ollama", "openai", "anthropic", "local"] as Provider[]).map(
                          (p) => (
                            <button
                              key={p}
                              onClick={() => setProvider(p)}
                              className={`rounded-xl border px-4 py-3 text-sm font-semibold transition-all capitalize
                                ${provider === p
                                  ? "border-indigo-400 bg-indigo-600/60 text-white shadow"
                                  : "border-transparent bg-white/8 text-slate-300 hover:bg-white/14"}
                              `}
                            >{p}</button>
                          ))}
                      </div>
                    </div>
                    <div>
                      <div className="mb-2 text-base font-medium text-slate-300">Base URL</div>
                      <input
                        type="text"
                        placeholder={provider === "ollama" ? "http://ollama.platform-ollama.svc:11434" : "https://api.openai.com/v1"}
                        className="w-full rounded-xl border border-white/10 bg-black/30 px-4 py-4 text-white text-base focus:border-indigo-400/50"
                      />
                    </div>
                    {(provider !== "ollama" && provider !== "local") && (
                      <div>
                        <div className="mb-2 text-base font-medium text-slate-300">API Key</div>
                        <div className="relative">
                          <input
                            type="password"
                            value={apiKey}
                            onChange={(e) => setApiKey(e.target.value)}
                            placeholder="sk-..."
                            className="w-full rounded-xl border border-white/10 bg-black/30 px-4 py-4 pl-12 text-white text-base focus:border-indigo-400/50"
                          />
                          <Key className="absolute left-4 top-4 w-5 h-5 text-slate-500" />
                        </div>
                        <div className="mt-1 text-xs text-slate-500">Keys are stored securely in Kubernetes Secrets.</div>
                      </div>
                    )}
                    <div className="flex justify-end">
                      <button className="px-8 py-3 bg-indigo-500 hover:bg-indigo-400 text-white rounded-xl font-semibold text-base transition-all shadow-lg shadow-indigo-900/30">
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
                initial={{ opacity: 0, y: 22 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                transition={{ duration: 0.18 }}
              >
                <GlassCard>
                  <h2 className="mb-7 text-2xl font-bold text-white">
                    System Information
                  </h2>
                  <div className="space-y-3 text-base">
                    <div className="flex items-center justify-between border-b border-white/8 pb-2">
                      <span className="text-slate-400">Version</span>
                      <span className="font-mono text-slate-100">v1.1.0</span>
                    </div>
                    <div className="flex items-center justify-between border-b border-white/8 pb-2">
                      <span className="text-slate-400">Build Date</span>
                      <span className="font-mono text-slate-100">2025-11-21</span>
                    </div>
                    <div className="flex items-center justify-between border-b border-white/8 pb-2">
                      <span className="text-slate-400">Environment</span>
                      <span className="font-mono text-emerald-400">
                        Demo / Lab
                      </span>
                    </div>
                    <div className="flex items-center justify-between pb-2">
                      <span className="text-slate-400">Cluster</span>
                      <span className="font-mono text-slate-100">kind-aiops-platform</span>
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
