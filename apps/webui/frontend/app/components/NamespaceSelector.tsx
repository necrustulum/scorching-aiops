"use client";

/**
 * Namespace Selector с auto-create functionality
 * Современные практики React 2026 [web:257][web:260]
 */

import React, { useState, useEffect } from "react";
import { ChevronDown, Plus, Trash2, Loader2, CheckCircle } from "lucide-react";
import { toast } from "react-hot-toast";

interface NamespaceSelectorProps {
  value: string;
  onChange: (namespace: string) => void;
  showCreateButton?: boolean;
  className?: string;
}

export function NamespaceSelector({
  value,
  onChange,
  showCreateButton = true,
  className = "",
}: NamespaceSelectorProps) {
  const [namespaces, setNamespaces] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [isOpen, setIsOpen] = useState(false);

  // Fetch namespaces from backend
  useEffect(() => {
    fetchNamespaces();
  }, []);

  const fetchNamespaces = async () => {
    setLoading(true);
    try {
      const res = await fetch("http://localhost:8000/api/k8s/namespaces");
      if (!res.ok) throw new Error("Failed to fetch namespaces");

      const data = await res.json();
      setNamespaces(data.namespaces || []);
    } catch (err) {
      console.error("Namespace fetch error:", err);
      toast.error("Failed to load namespaces");
      // Fallback to mock data
      setNamespaces(["default", "production", "staging", "development"]);
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async () => {
    const name = prompt("Enter new namespace name (e.g., my-project):");

    if (!name) return;

    // Validate namespace name (K8s RFC 1123)
    const isValid = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(name);
    if (!isValid) {
      toast.error(
        "Invalid namespace name. Use lowercase letters, numbers, and hyphens only.",
      );
      return;
    }

    setCreating(true);
    try {
      const res = await fetch("http://localhost:8000/api/k8s/namespaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          labels: {
            "managed-by": "aiops-platform",
            "created-at": new Date().toISOString(),
          },
        }),
      });

      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.detail || "Failed to create namespace");
      }

      toast.success(`✅ Namespace "${name}" created!`);

      // Refresh list and select new namespace
      await fetchNamespaces();
      onChange(name);
    } catch (err: any) {
      console.error("Namespace creation error:", err);
      toast.error(err.message || "Failed to create namespace");
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (namespace: string) => {
    const protected_namespaces = [
      "default",
      "kube-system",
      "kube-public",
      "kube-node-lease",
    ];

    if (protected_namespaces.includes(namespace)) {
      toast.error("Cannot delete protected namespace");
      return;
    }

    const confirmed = confirm(
      `⚠️ Delete namespace "${namespace}"? This action cannot be undone.`,
    );
    if (!confirmed) return;

    try {
      const res = await fetch(
        `http://localhost:8000/api/k8s/namespaces/${namespace}`,
        {
          method: "DELETE",
        },
      );

      if (!res.ok) throw new Error("Failed to delete namespace");

      toast.success(`Namespace "${namespace}" deleted`);

      // Refresh list
      await fetchNamespaces();

      // Switch to default if deleted current
      if (value === namespace) {
        onChange("default");
      }
    } catch (err: any) {
      console.error("Namespace deletion error:", err);
      toast.error(err.message || "Failed to delete namespace");
    }
  };

  return (
    <div className={`relative ${className}`}>
      {/* Dropdown */}
      <div className="relative">
        <button
          onClick={() => setIsOpen(!isOpen)}
          disabled={loading}
          className="w-full flex items-center justify-between gap-2 px-4 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white hover:bg-white/10 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
        >
          <span className="flex items-center gap-2">
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CheckCircle className="w-4 h-4 text-emerald-400" />
            )}
            <span className="font-mono">{value}</span>
          </span>
          <ChevronDown
            className={`w-4 h-4 transition-transform ${isOpen ? "rotate-180" : ""}`}
          />
        </button>

        {/* Dropdown Menu */}
        {isOpen && (
          <div className="absolute z-50 mt-2 w-full bg-slate-800 border border-white/10 rounded-xl shadow-2xl overflow-hidden">
            <div className="max-h-64 overflow-y-auto">
              {namespaces.map((ns) => (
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

                  {/* Delete Button (only for non-protected namespaces) */}
                  {![
                    "default",
                    "kube-system",
                    "kube-public",
                    "kube-node-lease",
                  ].includes(ns) && (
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
              ))}
            </div>

            {/* Create Button */}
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
    </div>
  );
}
