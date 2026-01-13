"use client";

import React, { useState, useEffect } from "react";
import {
  ChevronDown,
  Plus,
  Trash2,
  Loader2,
  CheckCircle,
  AlertCircle,
} from "lucide-react";
import { toast } from "react-hot-toast";
import { fetchAPI, ApiError } from "@/lib/api";

interface NamespaceSelectorProps {
  value: string;
  onChange: (namespace: string) => void;
  showCreateButton?: boolean;
  className?: string;
}

interface NamespacesResponse {
  namespaces: string[];
}

const PROTECTED_NAMESPACES = [
  "default",
  "kube-system",
  "kube-public",
  "kube-node-lease",
];

export function NamespaceSelector({
  value,
  onChange,
  showCreateButton = true,
  className = "",
}: NamespaceSelectorProps): JSX.Element {
  const [namespaces, setNamespaces] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchNamespaces();
  }, []);

  const fetchNamespaces = async (): Promise<void> => {
    setLoading(true);
    setError(null);

    try {
      const data = await fetchAPI<NamespacesResponse>("/k8s/namespaces", {
        timeout: 5000,
      });

      setNamespaces(data.namespaces || []);
    } catch (err) {
      console.error("[NamespaceSelector] Fetch error:", err);

      if (err instanceof ApiError && err.status === 0) {
        setError("Backend offline");
        toast.error("Backend is offline. Using fallback namespaces.");
      } else {
        setError("Failed to load");
        toast.error("Failed to load namespaces");
      }

      setNamespaces(["default", "production", "staging", "development"]);
    } finally {
      setLoading(false);
    }
  };

  const validateNamespaceName = (name: string): boolean => {
    const isValid = /^[a-z0-9-]+$/.test(name);
    return isValid && name.length <= 63;
  };

  const handleCreate = async (): Promise<void> => {
    const name = prompt("Enter new namespace name (e.g., my-project):");

    if (!name) return;

    if (!validateNamespaceName(name)) {
      toast.error(
        "Invalid namespace name. Use lowercase letters, numbers, and hyphens only (max 63 chars).",
      );
      return;
    }

    setCreating(true);

    try {
      await fetchAPI("/k8s/namespaces", {
        method: "POST",
        body: JSON.stringify({
          name,
          labels: {
            "managed-by": "aiops-platform",
            "created-at": new Date().toISOString(),
          },
        }),
      });

      toast.success(`✅ Namespace "${name}" created!`);
      await fetchNamespaces();
      onChange(name);
    } catch (err) {
      if (err instanceof ApiError) {
        toast.error(err.message);
      } else {
        toast.error("Failed to create namespace");
      }
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (namespace: string): Promise<void> => {
    if (PROTECTED_NAMESPACES.includes(namespace)) {
      toast.error("Cannot delete protected namespace");
      return;
    }

    const confirmed = confirm(
      `⚠️ Delete namespace "${namespace}"? This action cannot be undone.`,
    );
    if (!confirmed) return;

    try {
      await fetchAPI(`/k8s/namespaces/${namespace}`, {
        method: "DELETE",
      });

      toast.success(`Namespace "${namespace}" deleted`);
      await fetchNamespaces();

      if (value === namespace) {
        onChange("default");
      }
    } catch (err) {
      if (err instanceof ApiError) {
        toast.error(err.message);
      } else {
        toast.error("Failed to delete namespace");
      }
    }
  };

  return (
    <div className={`relative ${className}`}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        disabled={loading}
        className="w-full flex items-center justify-between gap-2 px-4 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white hover:bg-white/10 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
      >
        <span className="flex items-center gap-2">
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : error ? (
            <AlertCircle className="w-4 h-4 text-amber-400" />
          ) : (
            <CheckCircle className="w-4 h-4 text-emerald-400" />
          )}
          <span className="font-mono">{value}</span>
        </span>
        <ChevronDown
          className={`w-4 h-4 transition-transform ${isOpen ? "rotate-180" : ""}`}
        />
      </button>

      {isOpen && (
        <div className="absolute z-50 mt-2 w-full bg-slate-800 border border-white/10 rounded-xl shadow-2xl overflow-hidden">
          <div className="max-h-64 overflow-y-auto">
            {namespaces.length === 0 ? (
              <div className="px-4 py-8 text-center text-white/50 text-sm">
                {loading ? "Loading..." : "No namespaces available"}
              </div>
            ) : (
              namespaces.map((ns) => (
                <div
                  key={ns}
                  className="flex items-center justify-between px-4 py-2.5 hover:bg-white/5 transition-colors group"
                >
                  <button
                    onClick={() => {
                      onChange(ns);
                      setIsOpen(false);
                    }}
                    className="flex-1 text-left text-sm font-mono text-white"
                  >
                    {ns}
                    {ns === value && (
                      <span className="ml-2 text-xs text-emerald-400">
                        • Active
                      </span>
                    )}
                  </button>

                  {!PROTECTED_NAMESPACES.includes(ns) && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(ns);
                      }}
                      className="opacity-0 group-hover:opacity-100 p-1 hover:bg-red-500/20 rounded transition-opacity"
                      title="Delete namespace"
                    >
                      <Trash2 className="w-4 h-4 text-red-400" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          {showCreateButton && (
            <button
              onClick={() => {
                setIsOpen(false);
                handleCreate();
              }}
              disabled={creating}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-medium transition-colors border-t border-white/10 disabled:opacity-50"
            >
              {creating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Creating...
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  Create New Namespace
                </>
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
