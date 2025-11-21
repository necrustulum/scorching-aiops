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
  Settings as SettingsIcon,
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
  <div
    className={`
      backdrop-blur-xl bg-white/5 border border-white/10 
      rounded-2xl shadow-[0_8px_32px_0_rgba(31,38,135,0.37)] 
      p-6 transition-all duration-300 hover:shadow-[0_8px_32px_0_rgba(31,38,135,0.5)]
      ${className}
    `}
  >
    {children}
  </div>
);

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<"general" | "models" | "api">("models");
  const [provider, setProvider] = useState<Provider>("ollama");
  const [apiKey, setApiKey] = useState("");
  
  // Ollama State
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [pullModelInput, setPullModelInput] = useState("");
  const [isPulling, setIsPulling] = useState(false);
  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus>({ status: "running" });

  // Mock Data Load (Replace with real API calls)
  useEffect(() => {
    // Simulate fetching installed models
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

    // Simulation of pull progress
    let progress = 0;
    const interval = setInterval(() => {
      progress += 10;
      setOllamaStatus((prev) => ({ ...prev, progress }));
      if (progress >= 100) {
        clearInterval(interval);
        setIsPulling(false);
        setModels((prev) => [
          ...prev,
          { name: pullModelInput, size: "Unknown", modified_at: new Date().toISOString() },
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
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 text-white p-8 font-sans">
      <div className="max-w-6xl mx-auto">
        
        {/* Header */}
        <div className="flex items-center gap-4 mb-10">
          <div className="p-3 bg-blue-500/20 rounded-xl backdrop-blur-md border border-blue-500/30">
            <SettingsIcon className="w-8 h-8 text-blue-400" />
          </div>
          <div>
            <h1 className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-blue-400 to-cyan-300">
              Platform Settings
            </h1>
            <p className="text-slate-400">Configure AI providers, models, and system preferences</p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
          
          {/* Sidebar Navigation */}
          <div className="lg:col-span-1 space-y-2">
            {[
              { id: "models", label: "AI Models", icon: Cpu },
              { id: "api", label: "API Keys", icon: Key },
              { id: "general", label: "System", icon: Server },
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id as any)}
                className={`
                  w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200
                  ${
                    activeTab === item.id
                      ? "bg-blue-500/20 text-blue-300 border border-blue-500/30 shadow-lg shadow-blue-900/20"
                      : "text-slate-400 hover:bg-white/5 hover:text-white border border-transparent"
                  }
                `}
              >
                <item.icon className="w-5 h-5" />
                <span className="font-medium">{item.label}</span>
              </button>
            ))}
          </div>

          {/* Main Content */}
          <div className="lg:col-span-3">
            <AnimatePresence mode="wait">
              
              {/* === Models Tab (Ollama Management) === */}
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
                      <div className={`p-2 rounded-full ${ollamaStatus.status === 'running' ? 'bg-green-500/20 text-green-400' : 'bg-yellow-500/20 text-yellow-400'}`}>
                        {ollamaStatus.status === 'pulling' ? <Loader2 className="w-6 h-6 animate-spin" /> : <Server className="w-6 h-6" />}
                      </div>
                      <div>
                        <h3 className="font-semibold text-lg">Ollama Service</h3>
                        <p className="text-sm text-slate-400">
                          {ollamaStatus.status === "running" ? "Active & Ready" : `Pulling ${ollamaStatus.current_model}... ${ollamaStatus.progress}%`}
                        </p>
                      </div>
                    </div>
                    <button className="p-2 hover:bg-white/10 rounded-lg transition-colors">
                      <RefreshCw className="w-5 h-5 text-slate-400" />
                    </button>
                  </GlassCard>

                  {/* Pull Model Section */}
                  <GlassCard>
                    <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
                      <Download className="w-5 h-5 text-cyan-400" />
                      Install New Model
                    </h3>
                    <div className="flex gap-3">
                      <input
                        type="text"
                        value={pullModelInput}
                        onChange={(e) => setPullModelInput(e.target.value)}
                        placeholder="e.g., llama3:latest, mistral:7b-instruct"
                        className="flex-1 bg-slate-900/50 border border-white/10 rounded-xl px-4 py-3 focus:outline-none focus:border-blue-500/50 focus:ring-1 focus:ring-blue-500/50 transition-all"
                      />
                      <button
                        onClick={handlePullModel}
                        disabled={isPulling || !pullModelInput}
                        className={`
                          px-6 py-3 rounded-xl font-medium flex items-center gap-2 transition-all
                          ${
                            isPulling
                              ? "bg-slate-700 cursor-not-allowed text-slate-400"
                              : "bg-gradient-to-r from-blue-600 to-blue-500 hover:from-blue-500 hover:to-blue-400 shadow-lg shadow-blue-900/30"
                          }
                        `}
                      >
                        {isPulling ? <Loader2 className="w-5 h-5 animate-spin" /> : <Download className="w-5 h-5" />}
                        {isPulling ? "Pulling..." : "Pull"}
                      </button>
                    </div>
                    <p className="text-xs text-slate-500 mt-2 ml-1">
                      Supports models from Ollama Library (Llama 3, Mistral, Gemma, Qwen...)
                    </p>
                  </GlassCard>

                  {/* Installed Models List */}
                  <GlassCard>
                    <h3 className="text-lg font-semibold mb-4">Installed Models</h3>
                    <div className="space-y-2">
                      {models.map((model) => (
                        <div
                          key={model.name}
                          className="flex items-center justify-between p-4 bg-slate-900/30 border border-white/5 rounded-xl hover:border-white/10 transition-colors"
                        >
                          <div className="flex items-center gap-4">
                            <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-indigo-500/20 to-purple-500/20 flex items-center justify-center border border-white/5">
                              <Cpu className="w-5 h-5 text-indigo-300" />
                            </div>
                            <div>
                              <h4 className="font-medium text-slate-200">{model.name}</h4>
                              <p className="text-xs text-slate-500">{model.size} • Updated {model.modified_at}</p>
                            </div>
                          </div>
                          <button
                            onClick={() => handleDeleteModel(model.name)}
                            className="p-2 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors group"
                            title="Delete Model"
                          >
                            <Trash2 className="w-5 h-5 group-hover:scale-110 transition-transform" />
                          </button>
                        </div>
                      ))}
                      
                      {models.length === 0 && (
                        <div className="text-center py-8 text-slate-500">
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
                    <h3 className="text-lg font-semibold mb-6">Active Provider</h3>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      {(["ollama", "openai", "anthropic", "local"] as Provider[]).map((p) => (
                        <button
                          key={p}
                          onClick={() => setProvider(p)}
                          className={`
                            p-4 rounded-xl border transition-all relative overflow-hidden
                            ${
                              provider === p
                                ? "bg-blue-500/20 border-blue-500/50 text-white shadow-lg shadow-blue-900/20"
                                : "bg-slate-900/30 border-white/5 text-slate-400 hover:bg-white/5 hover:border-white/10"
                            }
                          `}
                        >
                          <span className="capitalize font-medium">{p}</span>
                          {provider === p && (
                            <div className="absolute top-2 right-2">
                              <CheckCircle className="w-4 h-4 text-blue-400" />
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  </GlassCard>

                  <GlassCard>
                    <h3 className="text-lg font-semibold mb-4">Configuration</h3>
                    <div className="space-y-4">
                      <div>
                        <label className="block text-sm font-medium text-slate-400 mb-2">
                          Base URL (Optional)
                        </label>
                        <input
                          type="text"
                          placeholder={provider === 'ollama' ? "http://localhost:11434" : "https://api.openai.com/v1"}
                          className="w-full bg-slate-900/50 border border-white/10 rounded-xl px-4 py-3 focus:outline-none focus:border-blue-500/50 focus:ring-1 focus:ring-blue-500/50 transition-all"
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
                              placeholder={`sk-...`}
                              className="w-full bg-slate-900/50 border border-white/10 rounded-xl px-4 py-3 pl-10 focus:outline-none focus:border-blue-500/50 focus:ring-1 focus:ring-blue-500/50 transition-all"
                            />
                            <Key className="absolute left-3 top-3.5 w-5 h-5 text-slate-500" />
                          </div>
                          <p className="text-xs text-slate-500 mt-2">
                            Keys are stored securely in Kubernetes Secrets or local storage.
                          </p>
                        </div>
                      )}
                    </div>
                    
                    <div className="mt-6 flex justify-end">
                      <button className="px-6 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-medium transition-colors shadow-lg shadow-blue-900/30">
                        Save Changes
                      </button>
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
