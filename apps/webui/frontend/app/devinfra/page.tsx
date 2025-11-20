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
        "👋 Hello! I'm your DevOps Agent. Describe the infrastructure you need.\n\nExample: \"Deploy Redis with persistent storage in production namespace\"",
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
    setMessages((prev) => [...prev, userMsg]);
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

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: data.summary || "Here's the proposed infrastructure plan:",
          type: 'plan',
          data,
        },
      ]);
    } catch (e) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `❌ Error: ${(e as Error).message}`,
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

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `✅ Infrastructure updates pushed to Git.\n\nPR/Commit: ${
            data.commit_url || 'N/A'
          }\nArgoCD will sync them shortly.`,
          type: 'success',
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

  return (
    <div className="min-h-full space-y-8">
      <Toaster />

      {/* Header - ИСПРАВЛЕНО: добавил padding и margin */}
      <div className="glass-card p-10 rounded-[32px]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Terminal className="text-indigo-400" size={32} strokeWidth={1.5} />
            <div>
              <h1 className="text-3xl font-bold text-white">DevInfra Agent</h1>
              <p className="text-white/50 text-base mt-1">
                AI-powered infrastructure automation
              </p>
            </div>
          </div>
          <span className="px-4 py-2 bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-sm rounded-full font-mono">
            ● Active
          </span>
        </div>
      </div>

      {/* Chat Area - ИСПРАВЛЕНО: добавил правильный padding и space-y */}
      <div className="glass-strong p-10 rounded-[32px] min-h-[600px] max-h-[70vh] overflow-y-auto">
        <div className="space-y-8">
          {messages.map((msg, idx) => (
            <div
              key={idx}
              className={`flex ${
                msg.role === 'user' ? 'justify-end' : 'justify-start'
              }`}
            >
              <div
                className={`max-w-3xl ${
                  msg.role === 'user'
                    ? 'bg-indigo-600/80 text-white rounded-[28px] rounded-br-md'
                    : 'glass-card text-white rounded-[28px] rounded-bl-md'
                } p-8 shadow-xl`}
              >
                <div className="flex items-start gap-4 mb-4">
                  {msg.role === 'user' ? (
                    <User size={22} className="mt-1" strokeWidth={1.5} />
                  ) : (
                    <Bot size={22} className="mt-1 text-indigo-300" strokeWidth={1.5} />
                  )}
                  <span className="font-semibold text-base">
                    {msg.role === 'user' ? 'You' : 'Agent'}
                  </span>
                </div>

                <div className="whitespace-pre-wrap ml-10 text-base leading-relaxed">
                  {msg.content}
                </div>

                {msg.type === 'plan' && msg.data && (
                  <div className="mt-6 bg-black/30 rounded-3xl p-6 border border-white/10">
                    <div className="flex items-center text-sm font-bold text-white/70 mb-4">
                      <Code className="w-5 h-5 mr-2" /> Generated Infrastructure Plan:
                    </div>
                    <pre className="text-sm font-mono bg-zinc-950 text-emerald-400 p-5 rounded-2xl overflow-x-auto max-h-72 border border-emerald-500/20">
                      {msg.data.plan || JSON.stringify(msg.data.actions, null, 2)}
                    </pre>
                    <div className="mt-6 flex justify-end">
                      <button
                        onClick={() => handleApply(msg.data)}
                        className="flex items-center bg-emerald-600 hover:bg-emerald-700 text-white px-6 py-3 rounded-2xl transition-all shadow-lg font-medium text-base hover:scale-105 duration-200"
                      >
                        <Play className="w-5 h-5 mr-2" />
                        Approve & Apply
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}

          {isLoading && (
            <div className="flex justify-start">
              <div className="glass-card p-6 rounded-[28px] rounded-bl-md flex items-center space-x-4">
                <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
                <span className="text-white text-base">Agent is thinking...</span>
              </div>
            </div>
          )}
          <div ref={scrollRef} />
        </div>
      </div>

      {/* Input Area - ИСПРАВЛЕНО: добавил правильный padding */}
      <div className="glass-card p-8 rounded-[32px]">
        <div className="relative">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="Describe infrastructure needs (e.g., 'Deploy Postgres with 2 replicas')..."
            className="w-full bg-black/30 border-0 rounded-3xl px-6 py-5 pr-16 text-white placeholder-white/40 focus:ring-2 focus:ring-indigo-500/50 transition resize-none text-base"
            rows={3}
          />
          <button
            onClick={handleSend}
            disabled={isLoading || !input.trim()}
            className="absolute right-3 bottom-3 p-4 bg-indigo-600 text-white rounded-2xl hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed transition-all hover:scale-105 duration-200"
          >
            <Send className="w-5 h-5" />
          </button>
        </div>
        <p className="text-center text-sm text-white/40 mt-4">
          AI can make mistakes. Always review the plan before applying.
        </p>
      </div>
    </div>
  );
}
