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
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSend = async () => {
    if (!input.trim()) return;

    const userMsg: Message = { role: 'user', content: input };
    setMessages(prev => [...prev, userMsg]);
    setInput('');
    setIsLoading(true);

    try {
      const res = await fetch('/api/devinfra/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: userMsg.content, dryrun: true }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Failed to generate plan');

      setMessages(prev => [
        ...prev,
        {
          role: 'assistant',
          content: data.summary || "Here's the proposed infrastructure plan:",
          type: 'plan',
          data,
        },
      ]);
    } catch (e) {
      setMessages(prev => [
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
    const toastId = toast.loading('Applying changes via GitOps...');
    try {
      const res = await fetch('/api/devinfra/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actions: planData.actions }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Failed to apply');

      toast.success('Changes applied successfully!', { id: toastId });

      setMessages(prev => [
        ...prev,
        {
          role: 'assistant',
          content: `Infrastructure updates pushed to Git.\nPR/Commit: ${
            data.commit_url || 'N/A'
          }\nArgoCD will sync them shortly.`,
          type: 'success',
        },
      ]);
    } catch (e) {
      toast.error('Failed to apply changes', { id: toastId });
      setMessages(prev => [
        ...prev,
        {
          role: 'assistant',
          content: `Apply Error: ${(e as Error).message}`,
          type: 'error',
        },
      ]);
    }
  };

  return (
    <div className="min-h-full max-w-5xl mx-auto space-y-8">
      <Toaster />

      {/* Header: не прилипает к верху и краям */}
      <section className="glass-card p-8 rounded-[28px] mt-2">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <Terminal className="text-indigo-300" size={28} strokeWidth={1.5} />
            <div>
              <h1 className="text-2xl font-semibold text-white">DevInfra Agent</h1>
              <p className="text-sm text-white/60 mt-1">
                AI‑powered infrastructure automation
              </p>
            </div>
          </div>
          <span className="px-3 py-1.5 rounded-full text-xs font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
            ● Active
          </span>
        </div>
      </section>

      {/* Chat panel: фиксированная ширина, видимая высота, светлый текст */}
      <section className="glass-strong p-6 rounded-[28px] min-h-[320px] max-h-[60vh] overflow-y-auto space-y-6">
        {messages.map((msg, idx) => (
          <div
            key={idx}
            className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-[80%] rounded-[24px] shadow-lg ${
                msg.role === 'user'
                  ? 'bg-indigo-600/85 text-white'
                  : 'glass-card bg-white/5 text-white'
              } p-5`}
            >
              <div className="flex items-center gap-3 mb-3">
                {msg.role === 'user' ? (
                  <User size={18} className="opacity-80" />
                ) : (
                  <Bot size={18} className="text-indigo-200" />
                )}
                <span className="text-xs uppercase tracking-wide text-white/60">
                  {msg.role === 'user' ? 'You' : 'Agent'}
                </span>
              </div>

              <div className="whitespace-pre-wrap text-sm leading-relaxed text-white/90">
                {msg.content}
              </div>

              {msg.type === 'plan' && msg.data && (
                <div className="mt-4 rounded-2xl border border-white/10 bg-black/50 p-4">
                  <div className="flex items-center text-xs font-semibold text-white/70 mb-2">
                    <Code className="w-4 h-4 mr-2" />
                    Generated plan
                  </div>
                  <pre className="text-xs font-mono text-emerald-300 bg-zinc-950/80 rounded-xl p-3 max-h-56 overflow-auto">
                    {msg.data.plan || JSON.stringify(msg.data.actions, null, 2)}
                  </pre>
                  <div className="mt-3 flex justify-end">
                    <button
                      onClick={() => handleApply(msg.data)}
                      className="inline-flex items-center px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-medium text-white transition"
                    >
                      <Play className="w-4 h-4 mr-2" />
                      Approve &amp; Apply
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ))}

        {isLoading && (
          <div className="flex justify-start">
            <div className="glass-card px-4 py-3 rounded-[20px] flex items-center gap-3">
              <Loader2 className="w-4 h-4 text-indigo-300 animate-spin" />
              <span className="text-xs text-white/80">Agent is thinking…</span>
            </div>
          </div>
        )}
        <div ref={scrollRef} />
      </section>

      {/* Input: отделён от чата, большая зона клика, читаемый плейсхолдер */}
      <section className="glass-card p-5 rounded-[28px] mb-4">
        <div className="relative">
          <textarea
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="Describe infrastructure needs (e.g., 'Deploy Postgres with 2 replicas')…"
            className="w-full bg-black/40 border border-white/10 rounded-2xl px-4 py-3 pr-12 text-sm text-white/90 placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-indigo-500/60 focus:border-indigo-400 transition resize-none"
            rows={2}
          />
          <button
            onClick={handleSend}
            disabled={isLoading || !input.trim()}
            className="absolute right-2 bottom-2 inline-flex items-center justify-center w-9 h-9 rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
        <p className="mt-2 text-[11px] text-center text-white/40">
          AI can make mistakes. Always review the plan before applying.
        </p>
      </section>
    </div>
  );
}
