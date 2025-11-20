'use client';

import React, { useState, useRef, useEffect } from 'react';
import { Toaster, toast } from 'react-hot-toast';
import {
  Send,
  Play,
  Loader2,
  Terminal,
  Code,
  User,
  Bot,
} from 'lucide-react';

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
          content:
            data.summary || "Here's the proposed infrastructure plan:",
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
    <div className="flex flex-col h-full gradient-bg-dark">
      <Toaster />

      {/* Header */}
      <header className="glass-card m-0 mb-4 p-4 rounded-3xl shadow-2xl">
        <div className="flex items-center">
          <Terminal className="text-blue-400 mr-3" size={28} />
          <div>
            <h1 className="text-xl font-bold text-white">DevInfra Agent</h1>
            <p className="text-white/60 text-sm">
              AI-powered infrastructure automation
            </p>
          </div>
          <span className="ml-auto px-3 py-1 bg-green-500/20 border border-green-500/50 text-green-300 text-xs rounded-full font-mono">
            ● Active
          </span>
        </div>
      </header>

      {/* Chat Area */}
      <div className="flex-1 overflow-y-auto pr-4 space-y-6">
        <div className="max-w-4xl mx-auto space-y-6">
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
                    ? 'bg-blue-600 text-white rounded-3xl rounded-br-none'
                    : 'glass-card text-white rounded-3xl rounded-bl-none'
                } p-5 shadow-xl`}
              >
                <div className="flex items-start gap-3 mb-2">
                  {msg.role === 'user' ? (
                    <User size={20} className="mt-1" />
                  ) : (
                    <Bot size={20} className="mt-1 text-blue-400" />
                  )}
                  <span className="font-semibold text-sm">
                    {msg.role === 'user' ? 'You' : 'Agent'}
                  </span>
                </div>

                <div className="whitespace-pre-wrap ml-8">{msg.content}</div>

                {msg.type === 'plan' && msg.data && (
                  <div className="mt-4 bg-black/30 rounded-2xl p-4 border border-white/10">
                    <div className="flex items-center text-sm font-bold text-white/80 mb-3">
                      <Code className="w-4 h-4 mr-2" /> Generated Infrastructure
                      Plan:
                    </div>
                    <pre className="text-xs font-mono bg-gray-900 text-green-400 p-3 rounded-xl overflow-x-auto max-h-64 border border-green-500/20">
                      {msg.data.plan ||
                        JSON.stringify(msg.data.actions, null, 2)}
                    </pre>
                    <div className="mt-4 flex justify-end">
                      <button
                        onClick={() => handleApply(msg.data)}
                        className="flex items-center bg-green-600 hover:bg-green-700 text-white px-5 py-2.5 rounded-xl transition shadow-lg font-medium text-sm"
                      >
                        <Play className="w-4 h-4 mr-2" />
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
              <div className="glass-card p-4 rounded-3xl rounded-bl-none flex items-center space-x-3">
                <Loader2 className="w-5 h-5 text-blue-400 animate-spin" />
                <span className="text-white text-sm">
                  Agent is thinking...
                </span>
              </div>
            </div>
          )}
          <div ref={scrollRef} />
        </div>
      </div>

      {/* Input Area */}
      <div className="glass-card mt-4 p-4 rounded-3xl shadow-2xl">
        <div className="max-w-4xl mx-auto relative">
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
            className="w-full bg-black/30 border-0 rounded-2xl px-4 py-3 pr-14 text-white placeholder-white/50 focus:ring-2 focus:ring-blue-500 transition resize-none"
            rows={2}
          />
          <button
            onClick={handleSend}
            disabled={isLoading || !input.trim()}
            className="absolute right-2 bottom-2 p-3 bg-blue-600 text-white rounded-xl hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition"
          >
            <Send className="w-5 h-5" />
          </button>
        </div>
        <p className="text-center text-xs text-white/50 mt-3">
          AI can make mistakes. Always review the plan before applying.
        </p>
      </div>
    </div>
  );
}
