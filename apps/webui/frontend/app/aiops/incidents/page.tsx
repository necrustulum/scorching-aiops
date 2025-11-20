'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Toaster, toast } from 'react-hot-toast';
import { Bot, Share2, AlertCircle, ArrowLeft, CheckCircle, XCircle, Clock, Zap } from 'lucide-react';

interface IncidentDetails {
  id: string;
  type: string;
  severity: string;
  status: string;
  description: string;
  confidence: number;
  timestamp: string;
  remediation_playbook?: string;
  remediation_success?: boolean;
}

interface Explanation {
  explanation: string;
  model: string;
}

export default function IncidentDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  
  const [incident, setIncident] = useState<IncidentDetails | null>(null);
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!id) return;
    
    Promise.all([
      fetch(`/api/incidents?limit=100`).then(r => r.json()),
      fetch(`/api/incidents/${id}/explanation`).then(r => r.json()).catch(() => null)
    ])
      .then(([incData, explData]) => {
        const inc = incData.incidents?.find((i: any) => i.id === id);
        setIncident(inc);
        setExplanation(explData);
      })
      .catch(() => toast.error('Failed to load incident'))
      .finally(() => setLoading(false));
  }, [id]);

  const handleFeedback = async (isFalsePositive: boolean) => {
    const toastId = toast.loading('Submitting feedback...');
    try {
      const res = await fetch(`/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          incident_id: id,
          is_false_positive: isFalsePositive,
          comment: `User feedback from WebUI`
        })
      });

      if (!res.ok) throw new Error();
      
      toast.success('Thanks! AI will learn from this feedback.', { id: toastId });
    } catch {
      toast.error('Failed to submit feedback', { id: toastId });
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen gradient-bg flex items-center justify-center">
        <div className="glass-card p-8 rounded-3xl text-white text-center">
          <div className="animate-spin w-12 h-12 border-4 border-white/30 border-t-white rounded-full mx-auto mb-4" />
          <p>Loading incident analysis...</p>
        </div>
      </div>
    );
  }

  if (!incident) {
    return (
      <div className="min-h-screen gradient-bg flex items-center justify-center">
        <div className="glass-card p-8 rounded-3xl text-white text-center">
          <XCircle className="w-16 h-16 mx-auto mb-4 text-red-400" />
          <p className="text-xl font-semibold mb-2">Incident not found</p>
          <button onClick={() => router.back()} className="mt-4 glass-interactive px-6 py-2 rounded-xl">
            Go Back
          </button>
        </div>
      </div>
    );
  }

  const severityColors = {
    critical: 'text-red-400 bg-red-500/20 border-red-500/50',
    high: 'text-orange-400 bg-orange-500/20 border-orange-500/50',
    medium: 'text-yellow-400 bg-yellow-500/20 border-yellow-500/50',
    low: 'text-gray-400 bg-gray-500/20 border-gray-500/50',
  };

  return (
    <div className="min-h-screen gradient-bg-warm p-8">
      <Toaster />
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Back Button */}
        <button
          onClick={() => router.back()}
          className="glass-interactive px-6 py-3 rounded-2xl text-white font-medium flex items-center space-x-2 hover:scale-105 transition-transform"
        >
          <ArrowLeft size={20} />
          <span>Back to Dashboard</span>
        </button>

        {/* Header */}
        <div className="glass-strong p-8 rounded-3xl">
          <div className="flex items-start justify-between">
            <div className="flex-1">
              <h1 className="text-3xl font-bold text-white mb-2">Incident Analysis</h1>
              <p className="text-white/70 font-mono text-sm">{incident.id}</p>
              <div className="flex items-center gap-4 mt-4">
                <span className={`px-4 py-2 rounded-full text-sm font-bold border ${severityColors[incident.severity] || severityColors.low}`}>
                  {incident.severity.toUpperCase()}
                </span>
                <span className="text-white/60 flex items-center gap-2">
                  <Clock size={16} />
                  {new Date(incident.timestamp).toLocaleString()}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Main Content */}
          <div className="lg:col-span-2 space-y-6">
            {/* Summary */}
            <div className="glass-card p-8 rounded-3xl">
              <h2 className="text-2xl font-semibold text-white mb-6">Incident Summary</h2>
              <div className="grid grid-cols-2 gap-6">
                <div>
                  <p className="text-white/60 text-sm mb-1">Type</p>
                  <p className="text-white font-semibold">{incident.type}</p>
                </div>
                <div>
                  <p className="text-white/60 text-sm mb-1">Status</p>
                  <p className="text-white font-semibold capitalize">{incident.status}</p>
                </div>
                <div>
                  <p className="text-white/60 text-sm mb-1">Confidence</p>
                  <p className="text-white font-semibold">{(incident.confidence * 100).toFixed(0)}%</p>
                </div>
                {incident.remediation_playbook && (
                  <div>
                    <p className="text-white/60 text-sm mb-1">Remediation</p>
                    <p className="text-white font-semibold flex items-center gap-2">
                      <Zap size={16} className="text-yellow-400" />
                      {incident.remediation_playbook}
                    </p>
                  </div>
                )}
                <div className="col-span-2">
                  <p className="text-white/60 text-sm mb-1">Description</p>
                  <p className="text-white">{incident.description}</p>
                </div>
              </div>
            </div>

            {/* AI Analysis */}
            <div className="glass-strong p-8 rounded-3xl">
              <div className="flex items-center text-white mb-6">
                <Bot className="mr-3 text-blue-400" size={28} />
                <h2 className="text-2xl font-semibold">AI-Generated Explanation</h2>
              </div>
              {explanation ? (
                <>
                  <p className="text-white/90 whitespace-pre-wrap leading-relaxed">
                    {explanation.explanation}
                  </p>
                  <p className="text-white/50 text-xs mt-6">Powered by {explanation.model}</p>
                </>
              ) : (
                <p className="text-white/60">No AI explanation available for this incident.</p>
              )}
            </div>
          </div>

          {/* Sidebar */}
          <div className="space-y-6">
            {/* RCA Graph Placeholder */}
            <div className="glass-card p-6 rounded-3xl">
              <div className="flex items-center text-white mb-4">
                <Share2 className="mr-2 text-purple-400" />
                <h3 className="font-semibold">Root Cause Graph</h3>
              </div>
              <div className="bg-white/5 rounded-xl p-8 text-center border border-white/10">
                <Share2 className="w-12 h-12 text-white/40 mx-auto mb-3" />
                <p className="text-white/60 text-sm">Graph visualization</p>
                <p className="text-white/40 text-xs">Coming soon</p>
              </div>
            </div>

            {/* Feedback */}
            <div className="glass-dark p-6 rounded-3xl border-2 border-yellow-500/30">
              <div className="flex items-center text-white mb-4">
                <AlertCircle className="mr-2 text-yellow-400" />
                <h3 className="font-semibold">Human Feedback</h3>
              </div>
              <p className="text-white/70 text-sm mb-4">Help improve AI accuracy:</p>
              <div className="space-y-3">
                <button
                  onClick={() => handleFeedback(false)}
                  className="w-full glass-interactive py-3 rounded-xl text-white font-medium flex items-center justify-center space-x-2"
                >
                  <CheckCircle size={18} />
                  <span>Correct Detection</span>
                </button>
                <button
                  onClick={() => handleFeedback(true)}
                  className="w-full bg-red-500/20 border border-red-500/50 hover:bg-red-500/30 backdrop-blur-xl py-3 rounded-xl text-white font-medium transition-all flex items-center justify-center space-x-2"
                >
                  <XCircle size={18} />
                  <span>False Positive</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
