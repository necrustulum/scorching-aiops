"use client";

/**
 * Enhanced DevInfra Page с интеграцией Live Monitor
 * Добавляет ссылку на Live view и namespace selector
 */

import React, { useState, useRef, useEffect } from "react";
import { Toaster, toast } from "react-hot-toast";
import {
  Send,
  Play,
  Loader2,
  Terminal,
  Code,
  User,
  Bot,
  ExternalLink,
  Activity,
} from "lucide-react";
import Link from "next/link";
import { NamespaceSelector } from "@/components/NamespaceSelector"; // ✅ Правильно

interface Message {
  role: "user" | "assistant";
  content: string;
  type?: "text" | "plan" | "success" | "error";
  data?: any;
}

interface ProvidersResponse {
  providers: { name: string; models: string[] }[];
}

export default function DevInfraPage() {
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([
    {
      role: "assistant",
      content:
        "Hello! I'm your DevOps Agent. Describe the infrastructure you need.",
    },
  ]);
  const [isLoading, setIsLoading] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState<string>("");
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [dryRun, setDryRun] = useState<boolean>(true);
  const [namespace, setNamespace] = useState("default");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Load providers
  useEffect(() => {
    const loadProviders = async () => {
      setIsLoadingModels(true);
      try {
        const res = await fetch("/api/providers");
        if (!res.ok) throw new Error("Failed to load providers");
        const data: ProvidersResponse = await res.json();

        const ollama = data.providers.find((p) => p.name === "ollama");
        if (ollama && ollama.models.length > 0) {
          setModels(ollama.models);
          if (!ollama.models.includes(model)) {
            setModel(ollama.models[0]);
          }
        } else {
          const primary = data.providers[0];
          if (primary && primary.models.length > 0) {
            setModels(primary.models);
            if (!primary.models.includes(model)) {
              setModel(primary.models[0]);
            }
          }
        }
      } catch (e) {
        console.error(e);
        toast.error("Failed to load model list");
      } finally {
        setIsLoadingModels(false);
      }
    };
    loadProviders().catch(console.error);
  }, [model]);

  const handleSend = async () => {
    if (!input.trim()) return;

    const userMsg: Message = { role: "user", content: input };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsLoading(true);

    try {
      const res = await fetch("/api/devinfra/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          description: userMsg.content,
          dryrun: true,
          model: model || undefined,
          namespace, // Передаем выбранный namespace
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.detail || "Failed to generate plan");
      }

      const enriched = { ...data, input: userMsg.content };

      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: "Here's the proposed infrastructure plan:",
          type: "plan",
          data: enriched,
        },
      ]);
    } catch (e) {
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: `Error: ${(e as Error).message}`,
          type: "error",
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleApply = async (planData: any) => {
    const toastId = toast.loading(
      dryRun
        ? "Dry run: validating changes..."
        : "Applying changes to cluster...",
    );

    try {
      const res = await fetch("/api/devinfra/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          description: planData.input,
          dryrun: dryRun,
          model: model || undefined,
          namespace, // Используем выбранный namespace
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.detail || "Failed to apply");
      }

      toast.success(
        dryRun
          ? "Dry run completed successfully!"
          : "Changes applied successfully!",
        { id: toastId },
      );

      const applied =
        Array.isArray(data.appliedobjects) && data.appliedobjects.length > 0
          ? `Applied objects: ${data.appliedobjects.join(", ")}`
          : "";

      const summary = dryRun
        ? `Dry run finished for branch ${data.branch || planData.branch || "N/A"}. ${applied}`
        : `Apply completed. Branch ${data.branch || planData.branch || "N/A"}. ${applied}`;

      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: summary,
          type: dryRun ? "plan" : "success",
        },
      ]);
    } catch (e) {
      toast.error("Failed to apply changes", { id: toastId });
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: `Apply Error: ${(e as Error).message}`,
          type: "error",
        },
      ]);
    }
  };

  return (
    <>
      <Toaster />

      {/* Header with Live Monitor Link */}
      <section
        className="glass-card rounded-28px"
        style={{ padding: "2rem 2.5rem", marginBottom: "3rem" }}
      >
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <Terminal
              className="text-indigo-300"
              style={{ width: 26, height: 26, strokeWidth: 1.5 }}
            />
            <div>
              <h1 className="text-2xl font-semibold text-white">
                DevInfra Agent
              </h1>
              <p
                className="text-sm text-white/60"
                style={{ marginTop: "0.25rem" }}
              >
                AI-powered infrastructure automation.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4">
            {/* Live Monitor Link */}
            <Link
              href="/devinfra/live"
              className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white rounded-xl transition-all shadow-lg"
            >
              <Activity className="w-5 h-5" />
              <span className="font-medium">Live Monitor</span>
              <ExternalLink className="w-4 h-4" />
            </Link>

            {/* Namespace Selector */}
            <NamespaceSelector
              value={namespace}
              onChange={setNamespace}
              className="w-48"
            />

            {/* Model Select */}
            <div className="flex flex-col items-end gap-1">
              <span className="text-11px uppercase tracking-wide text-white/50">
                DevInfra model
              </span>
              <select
                className="bg-black/40 border border-white/15 rounded-xl text-xs text-white/90 px-3 py-1 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                disabled={isLoadingModels || models.length === 0}
              >
                <option value="">{model || "auto (backend decides)"}</option>
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            {/* Dry Run Toggle */}
            <button
              type="button"
              onClick={() => setDryRun((v) => !v)}
              className={`flex items-center gap-2 px-3 py-2 rounded-full text-11px font-mono border transition-colors ${
                dryRun
                  ? "border-yellow-400/60 bg-yellow-500/15 text-yellow-200"
                  : "border-emerald-400/60 bg-emerald-500/15 text-emerald-200"
              }`}
            >
              <span
                className={`inline-block w-2 h-2 rounded-full ${
                  dryRun ? "bg-yellow-300" : "bg-emerald-300"
                }`}
              />
              {dryRun ? "DRY RUN" : "APPLY"}
            </button>
          </div>
        </div>
      </section>

      {/* Rest of the existing chat UI... */}
      <section
        className="glass-strong rounded-28px overflow-y-auto"
        style={{
          padding: "2rem",
          marginBottom: "3rem",
          minHeight: "300px",
          maxHeight: "55vh",
        }}
      >
        <div
          style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}
        >
          {messages.map((msg, idx) => (
            <div
              key={idx}
              style={{
                display: "flex",
                justifyContent: msg.role === "user" ? "flex-end" : "flex-start",
              }}
            >
              <div
                className={
                  msg.role === "user"
                    ? "bg-indigo-600/85 glass-card"
                    : "bg-white/5"
                }
                style={{
                  maxWidth: "75%",
                  padding: "1.25rem 1.5rem",
                  borderRadius: "20px",
                  color: "white",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.75rem",
                    marginBottom: "0.75rem",
                  }}
                >
                  {msg.role === "user" ? (
                    <User size={18} className="opacity-80" />
                  ) : (
                    <Bot size={18} className="text-indigo-200" />
                  )}
                  <span className="text-11px uppercase tracking-wide text-white/60">
                    {msg.role === "user" ? "You" : "Agent"}
                  </span>
                </div>

                <div className="whitespace-pre-wrap text-sm leading-relaxed text-white/90">
                  {msg.content}
                </div>

                {msg.type === "plan" && msg.data && (
                  <div
                    className="rounded-2xl border border-white/10 bg-black/50"
                    style={{ marginTop: "1.25rem", padding: "1.25rem" }}
                  >
                    <div
                      className="flex items-center text-xs font-semibold text-white/70"
                      style={{ marginBottom: "0.75rem" }}
                    >
                      <Code className="w-4 h-4 mr-2" />
                      Generated plan
                    </div>
                    <pre
                      className="text-xs font-mono text-emerald-300 bg-zinc-950/80 rounded-xl overflow-auto"
                      style={{ padding: "1rem", maxHeight: "14rem" }}
                    >
                      {msg.data.plan
                        ? JSON.stringify(msg.data.raw ?? msg.data, null, 2)
                        : JSON.stringify(msg.data, null, 2)}
                    </pre>

                    <div
                      style={{
                        marginTop: "1rem",
                        display: "flex",
                        justifyContent: "flex-end",
                      }}
                    >
                      <button
                        onClick={() => handleApply(msg.data)}
                        className="inline-flex items-center bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl transition text-sm font-medium"
                        style={{ padding: "0.625rem 1.25rem" }}
                      >
                        <Play className="w-4 h-4 mr-2" />
                        {dryRun ? "Validate (dry run)" : "Approve & Apply"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}

          {isLoading && (
            <div style={{ display: "flex", justifyContent: "flex-start" }}>
              <div
                className="glass-card rounded-18px flex items-center"
                style={{ padding: "1rem 1.25rem", gap: "0.75rem" }}
              >
                <Loader2 className="w-4 h-4 text-indigo-300 animate-spin" />
                <span className="text-sm text-white/80">
                  Agent is thinking...
                </span>
              </div>
            </div>
          )}

          <div ref={scrollRef} />
        </div>
      </section>

      {/* Input */}
      <section
        className="glass-card rounded-28px"
        style={{ padding: "1.5rem" }}
      >
        <div className="relative">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="Describe infrastructure needs (e.g., Deploy Postgres with 2 replicas)"
            className="w-full bg-black/40 border border-white/10 rounded-2xl text-sm text-white/90 placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-indigo-500/60 focus:border-indigo-400 transition resize-none"
            rows={2}
            style={{ padding: "1rem 3rem 1rem 1.25rem" }}
          />
          <button
            onClick={handleSend}
            disabled={isLoading || !input.trim()}
            className="absolute bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed transition inline-flex items-center justify-center"
            style={{
              right: "0.5rem",
              bottom: "0.5rem",
              width: "2.5rem",
              height: "2.5rem",
            }}
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
        <p
          className="text-11px text-center text-white/40"
          style={{ marginTop: "0.75rem" }}
        >
          AI can make mistakes. Always review the plan before applying.
        </p>
      </section>
    </>
  );
}
