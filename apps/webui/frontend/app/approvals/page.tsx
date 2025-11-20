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
    <div className="min-h-full gradient-bg-cool">
      <Toaster />
      <div className="max-w-7xl mx-auto space-y-8">
        {/* Header */}
        <div className="glass-strong p-8 rounded-3xl">
          <h1 className="text-4xl font-bold text-white mb-2 flex items-center">
            <Clock className="mr-4 text-orange-400" size={40} />
            Manual Approvals Required
          </h1>
          <p className="text-white/70">
            Critical automated actions pending SRE confirmation
          </p>
        </div>

        {/* Approvals List */}
        <div className="space-y-4">
          {loading ? (
            <div className="glass-card p-12 rounded-3xl text-center">
              <div className="w-12 h-12 border-4 border-white/30 border-t-white rounded-full animate-spin mx-auto mb-4" />
              <p className="text-white">Loading pending approvals...</p>
            </div>
          ) : items.length === 0 ? (
            <div className="glass-card p-12 rounded-3xl text-center">
              <Check className="w-20 h-20 text-green-400 mx-auto mb-4" />
              <p className="text-2xl font-semibold text-white mb-2">✅ All Clear</p>
              <p className="text-white/60">
                No pending approvals. System is operating autonomously.
              </p>
            </div>
          ) : (
            items.map((item) => (
              <div
                key={item.incident_id}
                className="glass-interactive p-6 rounded-3xl hover:scale-[1.02] transition-transform"
              >
                <div className="flex items-center justify-between">
                  <div className="space-y-2 flex-1">
                    <div className="flex items-center gap-3">
                      <AlertTriangle className="text-orange-400" size={20} />
                      <p className="text-white font-mono text-sm">
                        {item.incident_id}
                      </p>
                    </div>
                    <p className="text-white text-lg font-semibold">{item.type}</p>
                    <div className="flex flex-wrap items-center gap-3 text-sm text-white/60">
                      <span>
                        Target:{' '}
                        <span className="text-white/80 font-medium">
                          {item.pod_name}
                        </span>
                      </span>
                      <span>•</span>
                      <span>
                        Action:{' '}
                        <span className="text-blue-300 font-medium">
                          {item.playbook}
                        </span>
                      </span>
                      <span>•</span>
                      <span>
                        Confidence:{' '}
                        <span className="text-white/80">
                          {(item.confidence * 100).toFixed(0)}%
                        </span>
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center space-x-3">
                    <button
                      onClick={() =>
                        handleDecision(item.incident_id, 'reject')
                      }
                      className="p-4 rounded-2xl bg-red-500/20 border border-red-500/50 text-red-300 hover:bg-red-500/30 hover:scale-110 transition-all"
                      title="Reject Action"
                    >
                      <X size={24} />
                    </button>
                    <button
                      onClick={() =>
                        handleDecision(item.incident_id, 'approve')
                      }
                      className="p-4 rounded-2xl bg-green-500/20 border border-green-500/50 text-green-300 hover:bg-green-500/30 hover:scale-110 transition-all"
                      title="Approve & Execute"
                    >
                      <Check size={24} />
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
