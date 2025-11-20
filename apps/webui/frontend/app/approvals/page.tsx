'use client';

import React, { useEffect, useState } from 'react';
import { Toaster, toast } from 'react-hot-toast';
import { Check, X, Clock, AlertTriangle } from 'lucide-react';

interface ApprovalItem {
  incident_id: string;
  type: string;
  playbook: string;
  pod_name: string;
  created_at: string;
  confidence: number;
}

export default function ApprovalsPage() {
  const [items, setItems] = useState<ApprovalItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/approvals')
      .then((res) => res.json())
      .then(setItems)
      .catch(() => toast.error('Failed to fetch approvals'))
      .finally(() => setLoading(false));
  }, []);

  const handleDecision = async (id: string, decision: 'approve' | 'reject') => {
    const toastId = toast.loading(`Processing ${decision}...`);
    try {
      const res = await fetch(`/api/approvals/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Role': 'sre' },
        body: JSON.stringify({ decision, comment: 'Decision from WebUI' }),
      });

      if (!res.ok) throw new Error();

      toast.success(`Successfully ${decision}d`, { id: toastId });
      setItems((prev) => prev.filter((item) => item.incident_id !== id));
    } catch {
      toast.error(`Failed to ${decision}`, { id: toastId });
    }
  };

  return (
    <div className="min-h-full space-y-12">
      <Toaster />

      {/* Header */}
      <div className="glass-card p-12 rounded-[32px]">
        <h1 className="text-5xl font-bold text-white mb-4 flex items-center">
          <Clock className="mr-5 text-orange-400" size={48} strokeWidth={1.5} />
          Manual Approvals Required
        </h1>
        <p className="text-white/50 text-xl">
          Critical automated actions pending SRE confirmation
        </p>
      </div>

      {/* Approvals List - ИСПРАВЛЕНО: space-y вместо gap */}
      <div className="space-y-6">
        {loading ? (
          <div className="glass-card p-16 rounded-[32px] text-center">
            <div className="w-16 h-16 border-4 border-white/20 border-t-indigo-400 rounded-full animate-spin mx-auto mb-6" />
            <p className="text-white text-xl">Loading pending approvals...</p>
          </div>
        ) : items.length === 0 ? (
          <div className="glass-card p-20 rounded-[32px] text-center">
            <Check className="w-28 h-28 text-emerald-400 mx-auto mb-8" strokeWidth={1.5} />
            <p className="text-3xl font-semibold text-white mb-4">✅ All Clear</p>
            <p className="text-white/50 text-xl">
              No pending approvals. System is operating autonomously.
            </p>
          </div>
        ) : (
          items.map((item) => (
            <div
              key={item.incident_id}
              className="glass-interactive p-8 rounded-[32px] hover:scale-[1.01] transition-all"
            >
              <div className="flex items-center justify-between">
                <div className="space-y-4 flex-1">
                  <div className="flex items-center gap-4">
                    <AlertTriangle className="text-orange-400" size={24} strokeWidth={2} />
                    <p className="text-white font-mono text-lg">{item.incident_id}</p>
                  </div>
                  <p className="text-white text-2xl font-semibold">{item.type}</p>
                  <div className="flex flex-wrap items-center gap-5 text-base text-white/50">
                    <span>
                      Target:{' '}
                      <span className="text-white/70 font-medium">{item.pod_name}</span>
                    </span>
                    <span>•</span>
                    <span>
                      Action:{' '}
                      <span className="text-indigo-300 font-medium">{item.playbook}</span>
                    </span>
                    <span>•</span>
                    <span>
                      Confidence:{' '}
                      <span className="text-white/70">
                        {(item.confidence * 100).toFixed(0)}%
                      </span>
                    </span>
                  </div>
                </div>
                <div className="flex items-center space-x-4">
                  <button
                    onClick={() => handleDecision(item.incident_id, 'reject')}
                    className="p-5 rounded-3xl bg-red-500/10 border border-red-500/30 text-red-300 hover:bg-red-500/20 hover:scale-110 transition-all"
                    title="Reject Action"
                  >
                    <X size={28} strokeWidth={2} />
                  </button>
                  <button
                    onClick={() => handleDecision(item.incident_id, 'approve')}
                    className="p-5 rounded-3xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20 hover:scale-110 transition-all"
                    title="Approve & Execute"
                  >
                    <Check size={28} strokeWidth={2} />
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
