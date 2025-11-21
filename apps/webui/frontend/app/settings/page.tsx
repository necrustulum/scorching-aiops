"use client";

import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Cpu, Key, Download, Trash2, Loader2, Server, RefreshCw,
} from "lucide-react";
import axios from "axios";

type Provider = "openai" | "anthropic" | "ollama" | "local";
interface OllamaPodInfo { name: string; phase: string; }
interface OllamaStatus { namespace: string | null; deployment: string | null; service: string | null; pods: OllamaPodInfo[]; model_pull_job: string | null; model_ready: boolean; }
interface OllamaState { status: OllamaStatus | null; loading: boolean; installing: boolean; error: string | null; }

const GlassCard = ({
  children, className = "", style = {},
}: { children: React.ReactNode; className?: string; style?: React.CSSProperties }) => (
  <div
    className={`glass-card rounded-[28px] bg-[rgba(15,16,20,0.98)] border border-white/12 shadow-2xl mb-8 ${className}`}
    style={{ padding: "2.7rem", ...style }}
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
    <div className="w-full max-w-[1600px] mx-auto px-5 py-14">
      {/* Ollama Service */}
      <GlassCard>
        <div className="flex flex-wrap items-center gap-7">
          <span className="flex items-center justify-center w-15 h-15 rounded-2xl bg-emerald-500/15">
            <Server className="w-9 h-9 text-emerald-400" />
          </span>
          <div className="flex-grow min-w-0">
            <h2 className="text-3xl font-bold text-white mb-0.5">Ollama Service</h2>
            <div className="text-slate-300 text-lg font-normal break-words">
              {ollama.loading ? "Checking status..." :
                ollama.error ? ollama.error :
                  isOllamaReady ? "Service is active and ready." : "Service is not running or model not pulled yet."}
            </div>
            {ollama.status && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 mt-6 text-base text-white/70">
                <div><div className="uppercase text-xs text-white/40 tracking-wider mb-1">Namespace</div>
                  <span className="font-mono">{ollama.status.namespace || "absent"}</span>
                </div>
                <div><div className="uppercase text-xs text-white/40 tracking-wider mb-1">Deployment</div>
                  <span className="font-mono">{ollama.status.deployment || "absent"}</span>
                </div>
                <div><div className="uppercase text-xs text-white/40 tracking-wider mb-1">Model Pull Job</div>
                  <span className="font-mono">{ollama.status.model_pull_job || "absent"}</span>
                </div>
                <div><div className="uppercase text-xs text-white/40 tracking-wider mb-1">Model Ready</div>
                  <span className={`font-mono ${ollama.status.model_ready ? "text-emerald-400" : "text-yellow-400"}`}>{ollama.status.model_ready ? "yes" : "no"}</span>
                </div>
              </div>
            )}
          </div>
          <div className="flex flex-col gap-3 ml-auto shrink-0">
            <button
              onClick={handleInstallOllama}
              disabled={ollama.installing}
              className={`min-w-[175px] rounded-2xl px-7 py-3 font-semibold text-base bg-green-400/90 hover:bg-green-400/95 text-black transition-all ${ollama.installing ? "opacity-60 cursor-not-allowed" : ""}`}>
              {ollama.installing ? "Installing..." : "Install / Repair Ollama"}
            </button>
            <button
              onClick={() => void fetchOllamaStatus()}
              className="flex items-center justify-center w-12 h-12 rounded-xl bg-white/10 hover:bg-white/20 transition"
            >
              <RefreshCw className="w-6 h-6 text-slate-200" />
            </button>
          </div>
        </div>
      </GlassCard>

      {/* Модели */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-12">
        {/* Pull New Model */}
        <GlassCard>
          <h3 className="flex items-center gap-3 mb-8 text-2xl font-semibold text-white">
            <Download className="w-7 h-7 text-indigo-400" />
            Pull New Model
          </h3>
          <input
            type="text"
            value={pullModelInput}
            onChange={(e) => setPullModelInput(e.target.value)}
            placeholder="e.g. llama3:8b"
            className="w-full rounded-xl border border-white/12 bg-black/30 px-5 py-4 mb-6 text-white text-lg focus:border-indigo-400/50"
          />
          <button
            onClick={handlePullModel}
            disabled={!pullModelInput}
            className={`w-full py-5 rounded-xl font-semibold text-lg transition-all ${!pullModelInput ? "bg-white/5 text-slate-500 cursor-not-allowed" : "bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-800/30"}`}>
            Pull Model
          </button>
          <div className="pt-5 text-center text-base text-slate-400">Supports all models from Ollama Library</div>
        </GlassCard>

        {/* Installed Models */}
        <GlassCard>
          <h3 className="flex items-center gap-3 mb-8 text-2xl font-semibold text-white">
            <Cpu className="w-7 h-7 text-pink-400" />
            Installed Models
          </h3>
          <div className="flex flex-col gap-4">
            {models.length === 0
              ? <div className="text-center text-lg text-slate-500 py-8">No models installed</div>
              : models.map((model) => (
                <div className="flex items-center gap-5 px-5 py-4 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 transition-all min-h-[56px]" key={model.name}>
                  <div className="flex-1 min-w-0">
                    <div className="truncate text-lg font-semibold text-white">{model.name}</div>
                    <div className="truncate text-base text-slate-400">{model.size} • {model.modified_at}</div>
                  </div>
                  <button
                    onClick={() => handleDeleteModel(model.name)}
                    className="p-3 rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition"
                    title="Delete"
                  >
                    <Trash2 className="w-6 h-6" />
                  </button>
                </div>
              ))}
          </div>
        </GlassCard>
      </div>
    </div>
  );
}
