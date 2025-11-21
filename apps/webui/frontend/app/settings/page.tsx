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

// --- Types ---
type Provider = "openai" | "anthropic" | "ollama" | "local";

interface OllamaModel {
  name: string;
  size: string;
  modified_at: string;
}

interface OllamaStatus {
  status: "running" | "stopped" | "pulling";
  current_model?: string;
  progress?: number;
}

// --- Components ---

const GlassCard = ({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) => (
  <div className={`glass-card p-6 ${className}`}>
    {children}
  </div>
);

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<"models" | "api" | "system">("models");
  const [provider, setProvider] = useState<Provider>("ollama");
  const [apiKey, setApiKey] = useState("");

  // Ollama State
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [pullModelInput, setPullModelInput] = useState("");
  const [isPulling, setIsPulling] = useState(false);
  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus>({ status: "running" });

  // Mock Data Load (Replace with real API calls)
  useEffect(() => {
    setModels([
      { name: "llama3:8b", size: "4.7GB", modified_at: "2025-11-20" },
      { name: "mistral:7b", size: "4.1GB", modified_at: "2025-11-18" },
      { name: "qwen:14b", size: "8.2GB", modified_at: "2025-11-15" },
    ]);
  }, []);

  const handlePullModel = async () => {
    if (!pullModelInput) return;
    setIsPulling(true);
    setOllamaStatus({ status: "pulling", current_model: pullModelInput, progress: 0 });

    let progress = 0;
    const interval = setInterval(() => {
      progress += 10;
      setOllamaStatus((prev) => ({ ...prev, progress }));
      if (progress >= 100) {
        clearInterval(interval);
        setIsPulling(false);
        setModels((prev) => [
          ...prev,
          { name: pullModelInput, size: "Unknown", modified_at: new Date().toISOString().split("T")[0] },
        ]);
        setPullModelInput("");
        setOllamaStatus({ status: "running" });
      }
    }, 500);
  };

  const handleDeleteModel = (name: string) => {
    setModels((prev) => prev.filter((m) => m.name !== name));
  };

  return (
    <>
      {/* Header */}
      <div className="mb-10">
        <h1 className="text-4xl font-bold mb-2 bg-clip-text text-transparent bg-gradient-to-r from-indigo-300 via-purple-300 to-pink-300">
          Platform Settings
        </h1>
        <p className="text-slate-400 text-lg">Configure AI providers, models, and system preferences</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        
        {/* Sidebar Navigation */}
        <div className="lg:col-span-1 space-y-2">
          {[
            { id: "models", label: "AI Models", icon: Cpu },
            { id: "api", label: "API Keys", icon: Key },
            { id: "system", label: "System", icon: Server },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id as any)}
              className={`
                w-full flex items-center gap-3 px-4 py-3 rounded-2xl transition-all duration-200
                ${
                  activeTab === item.id
                    ? "bg-white/10 text-white border border-white/20 shadow-lg"
                    : "text-slate-400 hover:bg-white/5 hover:text-white border border-transparent"
                }
              `}
            >
              <item.icon className="w-5 h-5" />
              <span className="font-medium text-sm">{item.label}</span>
            </button>
          ))}
        </div>

        {/* Main Content */}
        <div className="lg:col-span-3">
          <AnimatePresence mode="wait">
            
            {/* === Models Tab === */}
            {activeTab === "models" && (
              <motion.div
                key="models"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.2 }}
                className="space-y-6"
              >
                {/* Status Card */}
                <GlassCard className="flex items-center justify-between">
                  <div className="flex items-center gap-4">
                    <div className={`p-3 rounded-full ${ollamaStatus.status === 'running' ? 'bg-emerald-500/20' : 'bg-yellow-500/20'}`}>
                      {ollamaStatus.status === 'pulling' ? (
                        <Loader2 className="w-6 h-6 text-yellow-400 animate-spin" />
                      ) : (
                        <Server className="w-6 h-6 text-emerald-400" />
                      )}
                    </div>
                    <div>
                      <h3 className="font-semibold text-lg text-white">Ollama Service</h3>
                      <p className="text-sm text-slate-400">
                        {ollamaStatus.status === "running"
                          ? "Active & Ready"
                          : `Pulling ${ollamaStatus.current_model}... ${ollamaStatus.progress}%`}
                      </p>
                    </div>
                  </div>
                  <button className="p-2 hover:bg-white/10 rounded-xl transition-colors">
                    <RefreshCw className="w-5 h-5 text-slate-400 hover:text-white" />
                  </button>
                </GlassCard>

                {/* Pull Model Section */}
                <GlassCard>
                  <h3 className="text-lg font-semibold mb-4 flex items-center gap-2 text-white">
                    <Download className="w-5 h-5 text-indigo-400" />
                    Install New Model
                  </h3>
                  <div className="flex gap-3">
                    <input
                      type="text"
                      value={pullModelInput}
                      onChange={(e) => setPullModelInput(e.target.value)}
                      placeholder="e.g., llama3:latest, mistral:7b-instruct"
                      className="flex-1 bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500/50 focus:ring-2 focus:ring-indigo-500/20 transition-all"
                    />
                    <button
                      onClick={handlePullModel}
                      disabled={isPulling || !pullModelInput}
                      className={`
                        px-6 py-3 rounded-xl font-medium flex items-center gap-2 transition-all
                        ${
                          isPulling || !pullModelInput
                            ? "bg-slate-800 cursor-not-allowed text-slate-500"
                            : "bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-900/30"
                        }
                      `}
                    >
                      {isPulling ? <Loader2 className="w-5 h-5 animate-spin" /> : <Download className="w-5 h-5" />}
                      {isPulling ? "Pulling..." : "Pull"}
                    </button>
                  </div>
                  <p className="text-xs text-slate-500 mt-3 ml-1">
                    Supports models from Ollama Library (Llama 3, Mistral, Gemma, Qwen...)
                  </p>
                </GlassCard>

                {/* Installed Models List */}
                <GlassCard>
                  <h3 className="text-lg font-semibold mb-4 text-white">Installed Models</h3>
                  <div className="space-y-3">
                    {models.map((model) => (
                      <div
                        key={model.name}
                        className="flex items-center justify-between p-4 bg-white/5 border border-white/5 rounded-xl hover:border-white/10 hover:bg-white/8 transition-all"
                      >
                        <div className="flex items-center gap-4">
                          <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-indigo-500/20 to-purple-500/20 flex items-center justify-center border border-white/10">
                            <Cpu className="w-6 h-6 text-indigo-300" />
                          </div>
                          <div>
                            <h4 className="font-medium text-white">{model.name}</h4>
                            <p className="text-xs text-slate-500">{model.size} • Updated {model.modified_at}</p>
                          </div>
                        </div>
                        <button
                          onClick={() => handleDeleteModel(model.name)}
                          className="p-2 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-xl transition-all group"
                          title="Delete Model"
                        >
                          <Trash2 className="w-5 h-5 group-hover:scale-110 transition-transform" />
                        </button>
                      </div>
                    ))}

                    {models.length === 0 && (
                      <div className="text-center py-12 text-slate-500">
                        No models installed. Pull one to get started.
                      </div>
                    )}
                  </div>
                </GlassCard>
              </motion.div>
            )}

            {/* === API Keys Tab === */}
            {activeTab === "api" && (
              <motion.div
                key="api"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.2 }}
                className="space-y-6"
              >
                <GlassCard>
                  <h3 className="text-lg font-semibold mb-6 text-white">Active Provider</h3>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    {(["ollama", "openai", "anthropic", "local"] as Provider[]).map((p) => (
                      <button
                        key={p}
                        onClick={() => setProvider(p)}
                        className={`
                          p-4 rounded-xl border transition-all relative overflow-hidden
                          ${
                            provider === p
                              ? "bg-indigo-500/20 border-indigo-500/50 text-white shadow-lg shadow-indigo-900/20"
                              : "bg-white/5 border-white/5 text-slate-400 hover:bg-white/10 hover:border-white/10"
                          }
                        `}
                      >
                        <span className="capitalize font-medium">{p}</span>
                        {provider === p && (
                          <div className="absolute top-2 right-2">
                            <CheckCircle className="w-4 h-4 text-indigo-400" />
                          </div>
                        )}
                      </button>
                    ))}
                  </div>
                </GlassCard>

                <GlassCard>
                  <h3 className="text-lg font-semibold mb-4 text-white">Configuration</h3>
                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-400 mb-2">
                        Base URL (Optional)
                      </label>
                      <input
                        type="text"
                        placeholder={provider === 'ollama' ? "http://localhost:11434" : "https://api.openai.com/v1"}
                        className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500/50 focus:ring-2 focus:ring-indigo-500/20 transition-all"
                      />
                    </div>

                    {provider !== "ollama" && provider !== "local" && (
                      <div>
                        <label className="block text-sm font-medium text-slate-400 mb-2">
                          API Key
                        </label>
                        <div className="relative">
                          <input
                            type="password"
                            value={apiKey}
                            onChange={(e) => setApiKey(e.target.value)}
                            placeholder="sk-..."
                            className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 pl-11 text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500/50 focus:ring-2 focus:ring-indigo-500/20 transition-all"
                          />
                          <Key className="absolute left-3 top-3.5 w-5 h-5 text-slate-500" />
                        </div>
                        <p className="text-xs text-slate-500 mt-2">
                          Keys are stored securely in Kubernetes Secrets.
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="mt-6 flex justify-end">
                    <button className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-medium transition-all shadow-lg shadow-indigo-900/30">
                      Save Changes
                    </button>
                  </div>
                </GlassCard>
              </motion.div>
            )}

            {/* === System Tab === */}
            {activeTab === "system" && (
              <motion.div
                key="system"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.2 }}
              >
                <GlassCard>
                  <h3 className="text-lg font-semibold mb-4 text-white">System Information</h3>
                  <div className="space-y-3 text-sm">
                    <div className="flex justify-between py-2 border-b border-white/5">
                      <span className="text-slate-400">Version</span>
                      <span className="text-white font-medium">v1.1.0</span>
                    </div>
                    <div className="flex justify-between py-2 border-b border-white/5">
                      <span className="text-slate-400">Build Date</span>
                      <span className="text-white font-medium">2025-11-21</span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span className="text-slate-400">Environment</span>
                      <span className="text-emerald-400 font-medium">Production</span>
                    </div>
                  </div>
                </GlassCard>
              </motion.div>
            )}

          </AnimatePresence>
        </div>
      </div>
    </>
  );
}
