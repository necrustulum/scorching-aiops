"use client";

/**
 * GitOps Diff Viewer - показывает изменения перед коммитом
 * Использует Monaco Editor для diff view
 */

import React, { useState } from "react";
import Editor from "@monaco-editor/react";
import {
  GitBranch,
  Check,
  X,
  Loader2,
  AlertCircle,
  FileCode,
  GitCommit,
} from "lucide-react";
import { toast } from "react-hot-toast";

interface GitOpsDiffViewerProps {
  oldManifest: string;
  newManifest: string;
  onCommit?: (branch: string, message: string) => Promise<void>;
  onCancel?: () => void;
}

interface DiffSummary {
  diff: string;
  changes: {
    additions: number;
    deletions: number;
    modifications: number;
  };
  summary: string;
}

export function GitOpsDiffViewer({
  oldManifest,
  newManifest,
  onCommit,
  onCancel,
}: GitOpsDiffViewerProps) {
  const [diffSummary, setDiffSummary] = useState<DiffSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [branch, setBranch] = useState("main");
  const [commitMessage, setCommitMessage] = useState("");
  const [dryRun, setDryRun] = useState(true);

  // Fetch diff from backend
  React.useEffect(() => {
    generateDiff();
  }, [oldManifest, newManifest]);

  const generateDiff = async () => {
    setLoading(true);
    try {
      const res = await fetch("http://localhost:8000/api/gitops/diff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          old_manifest: oldManifest,
          new_manifest: newManifest,
          context_lines: 3,
        }),
      });

      if (!res.ok) throw new Error("Failed to generate diff");

      const data: DiffSummary = await res.json();
      setDiffSummary(data);
    } catch (err) {
      console.error("Diff generation error:", err);
      toast.error("Failed to generate diff");
    } finally {
      setLoading(false);
    }
  };

  const handleCommit = async () => {
    if (!commitMessage.trim()) {
      toast.error("Commit message is required");
      return;
    }

    setCommitting(true);
    try {
      const res = await fetch("http://localhost:8000/api/gitops/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branch,
          message: commitMessage,
          manifest: newManifest,
          path: "apps/generated/deployment.yaml",
          dry_run: dryRun,
        }),
      });

      if (!res.ok) throw new Error("Failed to commit");

      const data = await res.json();

      if (dryRun) {
        toast.success("✅ Dry run successful! Changes validated.");
      } else {
        toast.success(`✅ Committed to ${branch}!`, {
          duration: 5000,
          icon: "🚀",
        });
      }

      if (onCommit) {
        await onCommit(branch, commitMessage);
      }
    } catch (err) {
      console.error("Commit error:", err);
      toast.error("Failed to commit changes");
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-6">
      <div className="w-full max-w-5xl bg-slate-900 rounded-3xl shadow-2xl border border-white/10 flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/10 bg-black/40 backdrop-blur-md rounded-t-3xl">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-indigo-500/20 rounded-xl">
                <GitBranch className="w-6 h-6 text-indigo-400" />
              </div>
              <div>
                <h2 className="text-xl font-bold text-white">
                  GitOps Diff Viewer
                </h2>
                <p className="text-sm text-slate-400">
                  Review changes before committing
                </p>
              </div>
            </div>

            <button
              onClick={onCancel}
              className="p-2 hover:bg-white/10 rounded-lg transition-colors"
            >
              <X className="w-5 h-5 text-white" />
            </button>
          </div>
        </div>

        {/* Diff Stats */}
        {diffSummary && (
          <div className="px-6 py-4 bg-black/20 border-b border-white/10 flex items-center justify-between">
            <div className="flex items-center gap-6">
              <div className="flex items-center gap-2">
                <div className="w-3 h-3 bg-emerald-400 rounded-full" />
                <span className="text-sm text-slate-300">
                  +{diffSummary.changes.additions} additions
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-3 h-3 bg-red-400 rounded-full" />
                <span className="text-sm text-slate-300">
                  -{diffSummary.changes.deletions} deletions
                </span>
              </div>
            </div>

            <div className="text-sm text-slate-400 font-mono">
              {diffSummary.summary}
            </div>
          </div>
        )}

        {/* Diff View */}
        <div className="flex-1 overflow-hidden">
          {loading ? (
            <div className="flex items-center justify-center h-full">
              <Loader2 className="w-8 h-8 text-indigo-400 animate-spin" />
            </div>
          ) : diffSummary ? (
            <Editor
              height="100%"
              language="diff"
              theme="vs-dark"
              value={diffSummary.diff}
              options={{
                readOnly: true,
                minimap: { enabled: false },
                fontSize: 13,
                lineNumbers: "on",
                scrollBeyondLastLine: false,
                wordWrap: "on",
                automaticLayout: true,
              }}
            />
          ) : (
            <div className="flex items-center justify-center h-full text-slate-400">
              <AlertCircle className="w-12 h-12" />
              <span className="ml-3">No changes detected</span>
            </div>
          )}
        </div>

        {/* Commit Form */}
        <div className="px-6 py-4 border-t border-white/10 bg-black/40 backdrop-blur-md space-y-4">
          {/* Branch & Dry Run */}
          <div className="flex gap-4">
            <div className="flex-1">
              <label className="text-xs text-slate-400 mb-1 block">
                Target Branch
              </label>
              <input
                type="text"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="main"
                className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="flex items-end">
              <label className="flex items-center gap-2 px-4 py-2 bg-white/5 border border-white/10 rounded-lg cursor-pointer hover:bg-white/10 transition-colors">
                <input
                  type="checkbox"
                  checked={dryRun}
                  onChange={(e) => setDryRun(e.target.checked)}
                  className="w-4 h-4 text-indigo-600 rounded focus:ring-indigo-500"
                />
                <span className="text-sm text-white">Dry Run</span>
              </label>
            </div>
          </div>

          {/* Commit Message */}
          <div>
            <label className="text-xs text-slate-400 mb-1 block">
              Commit Message
            </label>
            <textarea
              value={commitMessage}
              onChange={(e) => setCommitMessage(e.target.value)}
              placeholder="e.g., fix: scale deployment to 3 replicas"
              rows={2}
              className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
            />
          </div>

          {/* Actions */}
          <div className="flex justify-between items-center">
            <div className="text-xs text-slate-400 flex items-center gap-2">
              <AlertCircle className="w-4 h-4" />
              {dryRun
                ? "Changes will be validated only"
                : "Changes will be committed to Git"}
            </div>

            <div className="flex gap-3">
              <button
                onClick={onCancel}
                className="px-4 py-2 text-white hover:bg-white/10 rounded-lg transition-colors"
              >
                Cancel
              </button>

              <button
                onClick={handleCommit}
                disabled={committing || !diffSummary}
                className="flex items-center gap-2 px-6 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {committing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {dryRun ? "Validating..." : "Committing..."}
                  </>
                ) : (
                  <>
                    {dryRun ? (
                      <>
                        <Check className="w-4 h-4" />
                        Validate Changes
                      </>
                    ) : (
                      <>
                        <GitCommit className="w-4 h-4" />
                        Commit & Push
                      </>
                    )}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
