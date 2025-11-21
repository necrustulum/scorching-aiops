'use client';

import React, { useState, useRef, useEffect } from 'react';
import { Toaster, toast } from 'react-hot-toast';
import { Send, Play, Loader2, Terminal, Code, User, Bot } from 'lucide-react';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  type?: 'text' | 'plan' | 'success' | 'error';
  data?: any;
}

interface ProvidersResponse {
  providers: { name: string; models: string[] }[];
}

export default function DevInfraPage() {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'assistant',
      content:
        "Hello! I'm your DevOps Agent. Describe the infrastructure you need.\n\nExample: \"Deploy Redis with persistent storage in production namespace\"",
    },
  ]);
  const [isLoading, setIsLoading] = useState(false);

  // список моделей и выбранная модель для DevInfra Agent
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState<string>('qwen2.5-coder:1.5b');
  const [isLoadingModels, setIsLoadingModels] = useState(false);

  // флаг dry‑run: если true, apply только планирует, без реального kubectl
  const [dryRun, setDryRun] = useState<boolean>(true);

  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // загрузка списка моделей с backend (/api/providers -> webui-backend)
  useEffect(() => {
    const loadProviders = async () => {
      setIsLoadingModels(true);
      try {
        const res = await fetch('/api/providers');
        if (!res.ok) {
          throw new Error('Failed to load providers');
        }
        const data: ProvidersResponse = await res.json();
        const ollama = data.providers.find((p) => p.name === 'ollama');
        if (ollama && ollama.models.length > 0) {
          setModels(ollama.models);
          if (!ollama.models.includes(model)) {
            setModel(ollama.models[0]);
          }
        }
      } catch (e) {
        console.error(e);
        toast.error('Failed to load model list');
      } finally {
        setIsLoadingModels(false);
      }
    };

    loadProviders().catch(console.error);
  }, []);

  const handleSend = async () => {
    if (!input.trim()) return;

    const userMsg: Message = { role: 'user', content: input };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setIsLoading(true);

    try {
      const res = await fetch('/api/devinfra/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: userMsg.content,
          // план всегда dry‑run, он ничего не применяет
          dry_run: true,
          model, // выбранная модель уходит в backend
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Failed to generate plan');

      // приклеиваем исходный запрос, чтобы потом использовать при apply
      const enriched = { ...data, input: userMsg.content };

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: "Here's the proposed infrastructure plan:",
          type: 'plan',
          data: enriched,
        },
      ]);
    } catch (e) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `Error: ${(e as Error).message}`,
          type: 'error',
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleApply = async (planData: any) => {
    const toastId = toast.loading(
      dryRun ? 'Dry run: validating changes...' : 'Applying changes to cluster...',
    );

    try {
      const res = await fetch('/api/devinfra/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: planData.input || '',
          dry_run: dryRun,
          model, // та же выбранная модель
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Failed to apply');

      toast.success(
        dryRun ? 'Dry run completed successfully.' : 'Changes applied successfully!',
        { id: toastId },
      );

      const applied =
        Array.isArray(data.applied_objects) && data.applied_objects.length > 0
          ? `Applied objects: ${data.applied_objects.join(', ')}`
          : '';

      const summary =
        data.summary ||
        (dryRun
          ? `Dry run finished for branch '${data.branch || planData.branch || 'N/A'}'.`
          : applied ||
            `Apply completed. Branch: '${data.branch || planData.branch || 'N/A'}'.`);

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: summary,
          type: dryRun ? 'plan' : 'success',
        },
      ]);
    } catch (e) {
      toast.error('Failed to apply changes', { id: toastId });
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `Apply Error: ${(e as Error).message}`,
          type: 'error',
        },
      ]);
    }
  };

  const renderMessage = (msg: Message, index: number) => {
    if (msg.type === 'plan' && msg.data) {
      const plan = msg.data;
      return (
        <div
          key={index}
          className="glass-card p-5 rounded-3xl border border-emerald-500/40 bg-black/60 text-sm text-emerald-50"
        >
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2 text-emerald-200">
              <Terminal size={18} />
              <span>Generated plan</span>
            </div>
            <button
              onClick={() => handleApply(plan)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-emerald-500 text-black text-xs font-semibold hover:bg-emerald-400 transition-colors"
            >
              <Play size={14} />
              {dryRun ? 'Validate (dry run)' : 'Approve & Apply'}
            </button>
          </div>
          <pre className="bg-black/40 rounded-2xl p-4 text-xs text-emerald-100 overflow-x-auto">
            <span className="text-emerald-300 font-mono">
              Target branch: {plan.branch || 'feature/ai-generated-service'}
            </span>
            {'\n\n'}
            {plan.steps &&
              plan.steps
                .map(
                  (s: any, i: number) =>
                    `${i + 1}. [${s.type}] ${s.name}\n   ${s.description}`,
                )
                .join('\n\n')}
          </pre>
        </div>
      );
    }

    const isUser = msg.role === 'user';
    const Icon = isUser ? User : Bot;

    return (
      <div
        key={index}
        className={`flex ${
          isUser ? 'justify-end' : 'justify-start'
        } text-sm text-slate-100`}
      >
        <div
          className={`max-w-[80%] rounded-3xl px-4 py-3 flex items-start gap-2 ${
            isUser ? 'bg-indigo-600 text-white' : 'glass-card bg-black/60'
          }`}
        >
          <Icon size={16} className={isUser ? 'mt-0.5' : 'mt-0.5 text-indigo-300'} />
          <span className="whitespace-pre-wrap">{msg.content}</span>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen gradient-bg-warm p-8">
      <Toaster />
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header card */}
        <div className="glass-card rounded-3xl p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="text-2xl md:text-3xl font-semibold text-white mb-1">
              DevInfra Agent
            </h1>
            <p className="text-sm text-slate-300">
              AI-powered infrastructure automation: from high-level description to
              Kubernetes manifests.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
            {/* Model select */}
            <div className="flex flex-col gap-1">
              <span className="text-[11px] uppercase tracking-wide text-slate-400">
                DevInfra Model
              </span>
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="rounded-2xl bg-black/40 border border-white/15 px-3 py-2 text-xs text-white min-w-[180px]"
                disabled={isLoadingModels}
              >
                {isLoadingModels && <option>Loading...</option>}
                {!isLoadingModels && models.length === 0 && (
                  <option value={model}>{model}</option>
                )}
                {!isLoadingModels &&
                  models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
              </select>
            </div>

            {/* Dry-run toggle */}
            <button
              type="button"
              onClick={() => setDryRun((v) => !v)}
              className={`flex items-center gap-2 px-3 py-2 rounded-2xl border text-xs font-medium transition-colors ${
                dryRun
                  ? 'border-yellow-400/60 bg-yellow-500/15 text-yellow-200'
                  : 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
              }`}
            >
              <span
                className={`inline-block w-2 h-2 rounded-full ${
                  dryRun ? 'bg-yellow-300' : 'bg-emerald-300'
                }`}
              />
              {dryRun ? 'Dry run only' : 'Apply to cluster'}
            </button>
          </div>
        </div>

        {/* Chat / messages */}
        <div className="glass-card rounded-3xl p-6 space-y-4 max-h-[520px] overflow-y-auto">
          {messages.map(renderMessage)}
          <div ref={scrollRef} />
        </div>

        {/* Input area */}
        <div className="glass-card rounded-3xl p-4 flex items-center gap-3">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Describe infrastructure needs (e.g., 'Deploy Nginx in demo namespace with 2 replicas')..."
            className="flex-1 bg-transparent border-none outline-none text-sm text-white resize-none min-h-[60px]"
          />
          <button
            onClick={handleSend}
            disabled={isLoading || !input.trim()}
            className="w-11 h-11 rounded-2xl bg-indigo-600 hover:bg-indigo-500 flex items-center justify-center text-white shadow-lg shadow-indigo-900/40 disabled:bg-slate-700 disabled:text-slate-400"
          >
            {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send size={18} />}
          </button>
        </div>
      </div>
    </div>
  );
}
