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
    <>
      <Toaster />

      {/* Header */}
      <section className="glass-card rounded-[28px]" style={{ padding: '2.5rem 2.5rem', marginBottom: '3rem' }}>
        <h1 className="text-4xl font-bold text-white flex items-center tracking-tight" style={{ marginBottom: '0.75rem' }}>
          <Clock className="mr-4 text-orange-400" size={40} strokeWidth={1.5} />
          Manual Approvals Required
        </h1>
        <p className="text-white/60 text-base">
          Critical automated actions pending SRE confirmation
        </p>
      </section>

      {/* Approvals List */}
      <section>
        {loading ? (
          <div className="glass-card rounded-[28px] text-center" style={{ padding: '4rem 2.5rem' }}>
            <div className="w-14 h-14 border-4 border-white/20 border-t-indigo-400 rounded-full animate-spin mx-auto" style={{ marginBottom: '1.5rem' }} />
            <p className="text-white text-lg">Loading pending approvals...</p>
          </div>
        ) : items.length === 0 ? (
          <div className="glass-card rounded-[28px] text-center" style={{ padding: '5rem 2.5rem' }}>
            <Check className="w-24 h-24 text-emerald-400 mx-auto" strokeWidth={1.5} style={{ marginBottom: '2rem' }} />
            <p className="text-3xl font-semibold text-white" style={{ marginBottom: '1rem' }}>
              All Clear
            </p>
            <p className="text-white/50 text-lg">
              No pending approvals. System is operating autonomously.
            </p>
          </div>
        ) : (
          items.map((item) => (
            <div
              key={item.incident_id}
              className="glass-interactive rounded-[28px] hover:scale-[1.01] transition-all"
              style={{ padding: '2rem 2rem', marginBottom: '1.5rem' }}
            >
              <div className="flex items-center justify-between gap-6">
                <div className="flex-1">
                  <div className="flex items-center gap-3" style={{ marginBottom: '1rem' }}>
                    <AlertTriangle className="text-orange-400" size={22} strokeWidth={2} />
                    <p className="text-white font-mono text-base">{item.incident_id}</p>
                  </div>
                  <p className="text-white text-xl font-semibold" style={{ marginBottom: '1rem' }}>
                    {item.type}
                  </p>
                  <div className="flex flex-wrap items-center gap-4 text-sm text-white/50">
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
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => handleDecision(item.incident_id, 'reject')}
                    className="p-4 rounded-3xl bg-red-500/10 border border-red-500/30 text-red-300 hover:bg-red-500/20 hover:scale-110 transition-all"
                    title="Reject Action"
                  >
                    <X size={24} strokeWidth={2} />
                  </button>
                  <button
                    onClick={() => handleDecision(item.incident_id, 'approve')}
                    className="p-4 rounded-3xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20 hover:scale-110 transition-all"
                    title="Approve & Execute"
                  >
                    <Check size={24} strokeWidth={2} />
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </section>
    </>
  );
}
