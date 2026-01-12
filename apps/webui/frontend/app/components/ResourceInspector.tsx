"use client";

/**
 * Resource Inspector - Property Inspector для K8s ресурсов
 * Боковая панель с YAML редактором и live apply
 * Использует Monaco Editor [web:256][web:260]
 */

import React, { useState, useEffect } from "react";
import Editor from "@monaco-editor/react";
import {
  X,
  Save,
  Loader2,
  AlertTriangle,
  CheckCircle,
  FileCode,
  RefreshCw,
  Copy,
  Download,
} from "lucide-react";
import { toast } from "react-hot-toast";
import yaml from "js-yaml";

interface K8sResource {
  kind: string;
  namespace: string;
  name: string;
  yaml: string;
  data: any;
}

interface ResourceInspectorProps {
  kind: string;
  namespace: string;
  name: string;
  onClose: () => void;
}

export function ResourceInspector({
  kind,
  namespace,
  name,
  onClose,
}: ResourceInspectorProps) {
  const [resource, setResource] = useState<K8sResource | null>(null);
  const [editedYaml, setEditedYaml] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  // Fetch resource
  useEffect(() => {
    fetchResource();
  }, [kind, namespace, name]);

  const fetchResource = async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `http://localhost:8000/api/k8s/resources/${kind}/${namespace}/${name}`,
      );

      if (!res.ok) throw new Error("Failed to fetch resource");

      const data: K8sResource = await res.json();
      setResource(data);
      setEditedYaml(data.yaml);
      setHasChanges(false);
    } catch (err: any) {
      console.error("Resource fetch error:", err);
      toast.error(err.message || "Failed to load resource");
    } finally {
      setLoading(false);
    }
  };

  const handleYamlChange = (value: string | undefined) => {
    if (!value) return;

    setEditedYaml(value);
    setHasChanges(value !== resource?.yaml);

    // Validate YAML
    try {
      yaml.load(value);
      setParseError(null);
    } catch (err: any) {
      setParseError(err.message);
    }
  };

  const handleSave = async () => {
    if (parseError) {
      toast.error("Fix YAML syntax errors before saving");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("http://localhost:8000/api/k8s/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          yaml: editedYaml,
          namespace,
        }),
      });

      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.detail || "Failed to apply changes");
      }

      toast.success(`✅ ${kind}/${name} updated successfully!`);

      // Refresh resource
      await fetchResource();
    } catch (err: any) {
      console.error("Apply error:", err);
      toast.error(err.message || "Failed to apply changes");
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(editedYaml);
    toast.success("📋 Copied to clipboard");
  };

  const handleDownload = () => {
    const blob = new Blob([editedYaml], { type: "text/yaml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${kind}-${name}.yaml`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("📥 Downloaded");
  };

  return (
    <div className="fixed inset-y-0 right-0 w-[600px] bg-slate-900 border-l border-white/10 shadow-2xl flex flex-col z-50">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 bg-black/40 backdrop-blur-md border-b border-white/10">
        <div className="flex items-center gap-3">
          <FileCode className="w-6 h-6 text-indigo-400" />
          <div>
            <h3 className="text-lg font-semibold text-white">
              Property Inspector
            </h3>
            <p className="text-xs text-slate-400 font-mono">
              {kind}/{name}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={fetchResource}
            disabled={loading}
            className="p-2 hover:bg-white/10 rounded-lg transition-colors"
            title="Refresh"
          >
            <RefreshCw
              className={`w-4 h-4 text-white ${loading ? "animate-spin" : ""}`}
            />
          </button>

          <button
            onClick={handleCopy}
            className="p-2 hover:bg-white/10 rounded-lg transition-colors"
            title="Copy YAML"
          >
            <Copy className="w-4 h-4 text-white" />
          </button>

          <button
            onClick={handleDownload}
            className="p-2 hover:bg-white/10 rounded-lg transition-colors"
            title="Download YAML"
          >
            <Download className="w-4 h-4 text-white" />
          </button>

          <button
            onClick={onClose}
            className="p-2 hover:bg-white/10 rounded-lg transition-colors"
            title="Close"
          >
            <X className="w-5 h-5 text-white" />
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {loading ? (
          <div className="flex-1 flex items-center justify-center">
            <Loader2 className="w-8 h-8 text-indigo-400 animate-spin" />
          </div>
        ) : (
          <>
            {/* Status Bar */}
            <div className="px-6 py-3 bg-black/20 border-b border-white/5 flex items-center justify-between">
              <div className="flex items-center gap-4">
                <span className="text-xs text-slate-400">Namespace:</span>
                <span className="text-xs font-mono text-white">
                  {namespace}
                </span>
              </div>

              {hasChanges && (
                <div className="flex items-center gap-2 text-yellow-400">
                  <AlertTriangle className="w-4 h-4" />
                  <span className="text-xs font-medium">Unsaved changes</span>
                </div>
              )}

              {parseError && (
                <div className="flex items-center gap-2 text-red-400">
                  <AlertTriangle className="w-4 h-4" />
                  <span className="text-xs font-medium">Syntax error</span>
                </div>
              )}

              {!hasChanges && !parseError && resource && (
                <div className="flex items-center gap-2 text-emerald-400">
                  <CheckCircle className="w-4 h-4" />
                  <span className="text-xs font-medium">Valid YAML</span>
                </div>
              )}
            </div>

            {/* Monaco Editor */}
            <div className="flex-1 overflow-hidden">
              <Editor
                height="100%"
                language="yaml"
                theme="vs-dark"
                value={editedYaml}
                onChange={handleYamlChange}
                options={{
                  minimap: { enabled: false },
                  fontSize: 13,
                  lineNumbers: "on",
                  scrollBeyondLastLine: false,
                  wordWrap: "on",
                  automaticLayout: true,
                  tabSize: 2,
                  insertSpaces: true,
                  folding: true,
                  renderWhitespace: "boundary",
                }}
              />
            </div>

            {/* Error Message */}
            {parseError && (
              <div className="px-6 py-3 bg-red-500/10 border-t border-red-500/20">
                <p className="text-xs font-mono text-red-400">{parseError}</p>
              </div>
            )}

            {/* Footer Actions */}
            <div className="px-6 py-4 bg-black/40 backdrop-blur-md border-t border-white/10 flex items-center justify-between">
              <div className="text-xs text-slate-400">
                Press{" "}
                <kbd className="px-1.5 py-0.5 bg-white/10 rounded">Ctrl+S</kbd>{" "}
                to save
              </div>

              <div className="flex gap-3">
                <button
                  onClick={() => {
                    setEditedYaml(resource?.yaml || "");
                    setHasChanges(false);
                    setParseError(null);
                  }}
                  disabled={!hasChanges}
                  className="px-4 py-2 text-sm text-white hover:bg-white/10 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Discard
                </button>

                <button
                  onClick={handleSave}
                  disabled={!hasChanges || !!parseError || saving}
                  className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {saving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Applying...
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      Apply Changes
                    </>
                  )}
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Keyboard shortcut handler */}
      <div
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === "s") {
            e.preventDefault();
            if (hasChanges && !parseError && !saving) {
              handleSave();
            }
          }
        }}
        tabIndex={-1}
        className="sr-only"
      />
    </div>
  );
}
