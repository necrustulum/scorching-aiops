"use client";

/**
 * Real-time DevInfra Agent Monitor
 * Использует SSE (Server-Sent Events) для потоковой передачи событий
 * React Flow для визуализации графа шагов агента
 * Современный подход 2026
 */

import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  ReactFlow,
  Node,
  Edge,
  Controls,
  Background,
  useNodesState,
  useEdgesState,
  MarkerType,
  Panel,
  MiniMap,
  ConnectionLineType,
  type NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { toast, Toaster } from "react-hot-toast";
import {
  Activity,
  CheckCircle2,
  XCircle,
  Loader2,
  Wifi,
  WifiOff,
  FileJson,
  Play,
  Pause,
  RotateCcw,
  AlertTriangle,
  Clock,
} from "lucide-react";

// ============================================================
// TYPES
// ============================================================

interface DevInfraEvent {
  id: string;
  step: "observe" | "analyze" | "plan" | "apply" | "verify";
  status: "running" | "success" | "error";
  timestamp: string;
  details: any;
  namespace?: string;
  duration?: number;
  error_message?: string;
}

type CustomNodeData = {
  label: React.ReactNode;
  event: DevInfraEvent;
};

type CustomNodeType = Node<CustomNodeData>;

// ============================================================
// CUSTOM NODE COMPONENT
// ============================================================

const CustomNode: React.FC<{ data: CustomNodeData }> = ({
  data,
}): JSX.Element => {
  return (
    <div className="px-4 py-2 shadow-lg rounded-lg bg-white border-2 border-stone-400">
      {data.label}
    </div>
  );
};

const nodeTypes: NodeTypes = {
  custom: CustomNode,
};

// ============================================================
// HELPER FUNCTIONS
// ============================================================

const formatDuration = (ms?: number): string => {
  if (!ms) return "—";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
};

const getStepIcon = (step: string): string => {
  const icons = {
    observe: "👁️",
    analyze: "🔍",
    plan: "📋",
    apply: "⚙️",
    verify: "✅",
  };
  return icons[step as keyof typeof icons] || "•";
};

// ============================================================
// MAIN COMPONENT
// ============================================================

export default function DevInfraLivePage(): JSX.Element {
  const [nodes, setNodes, onNodesChange] = useNodesState<CustomNodeType>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [events, setEvents] = useState<DevInfraEvent[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<DevInfraEvent | null>(
    null,
  );
  const [isConnected, setIsConnected] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [namespace, setNamespace] = useState("default");
  const [reconnectCount, setReconnectCount] = useState(0);

  const eventSourceRef = useRef<EventSource | null>(null);

  // SSE CONNECTION
  useEffect(() => {
    if (isPaused) return;

    const connectSSE = (): void => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }

      const backendUrl =
        process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";
      const url = `${backendUrl}/api/devinfra/stream?namespace=${namespace}`;

      console.log(`[SSE] Connecting to: ${url}`);

      const eventSource = new EventSource(url);
      eventSourceRef.current = eventSource;

      eventSource.onopen = () => {
        setIsConnected(true);
        setReconnectCount(0);
        console.log("[SSE] Connected successfully");
        toast.success("🔗 Connected to DevInfra Agent stream", {
          duration: 3000,
          position: "top-right",
        });
      };

      eventSource.addEventListener("devinfra_update", (e: MessageEvent) => {
        try {
          const event: DevInfraEvent = JSON.parse(e.data);
          console.log("[SSE] Event received:", event);

          setEvents((prev) => [...prev, event].slice(-100));
          updateFlowGraph(event);

          if (event.status === "error") {
            toast.error(
              `❌ Step ${event.step} failed: ${event.error_message || "Unknown error"}`,
              { duration: 5000 },
            );
          } else if (event.status === "success" && event.step === "apply") {
            toast.success(
              `✅ Changes applied successfully! (${formatDuration(event.duration)})`,
              { duration: 4000, icon: "🚀" },
            );
          } else if (event.status === "running") {
            toast(`⚙️ Running ${event.step}...`, {
              duration: 2000,
              icon: "⚡",
            });
          }
        } catch (err) {
          console.error("[SSE] Failed to parse event:", err);
          toast.error("Failed to parse event data");
        }
      });

      eventSource.addEventListener("heartbeat", () => {
        console.log("[SSE] 💓 Heartbeat received");
      });

      eventSource.addEventListener("connected", (e: MessageEvent) => {
        try {
          const data = JSON.parse(e.data);
          console.log("[SSE] ✅ Connected:", data);
          toast.success(
            `Connected to ${data.namespace || "default"} namespace`,
            {
              duration: 2000,
            },
          );
        } catch (err) {
          console.error("[SSE] Failed to parse connected event:", err);
        }
      });

      eventSource.onerror = () => {
        console.error("[SSE] Connection error");
        setIsConnected(false);

        const currentCount = reconnectCount + 1;
        setReconnectCount(currentCount);

        if (currentCount <= 5) {
          toast.error(
            `❌ Connection lost. Reconnecting... (attempt ${currentCount}/5)`,
            { duration: 3000 },
          );

          const delay = Math.min(5000 * Math.pow(2, currentCount - 1), 30000);
          setTimeout(() => {
            if (
              !isPaused &&
              eventSourceRef.current?.readyState !== EventSource.OPEN
            ) {
              connectSSE();
            }
          }, delay);
        } else {
          toast.error(
            "❌ Max reconnection attempts reached. Please refresh the page.",
            {
              duration: 0,
            },
          );
        }
      };
    };

    connectSSE();

    return () => {
      if (eventSourceRef.current) {
        console.log("[SSE] Closing connection");
        eventSourceRef.current.close();
      }
    };
  }, [namespace, isPaused, reconnectCount]);

  // UPDATE FLOW GRAPH
  const updateFlowGraph = useCallback(
    (event: DevInfraEvent) => {
      const stepPositions: Record<string, { x: number; y: number }> = {
        observe: { x: 100, y: 100 },
        analyze: { x: 350, y: 100 },
        plan: { x: 600, y: 100 },
        apply: { x: 850, y: 100 },
        verify: { x: 1100, y: 100 },
      };

      const statusColors: Record<string, { bg: string; border: string }> = {
        running: { bg: "#3b82f6", border: "#2563eb" },
        success: { bg: "#10b981", border: "#059669" },
        error: { bg: "#ef4444", border: "#dc2626" },
      };

      const colors = statusColors[event.status] || statusColors.running;

      const newNode: CustomNodeType = {
        id: event.id,
        type: "custom",
        data: {
          label: (
            <div className="flex items-center gap-2">
              {event.status === "running" && (
                <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              )}
              {event.status === "success" && (
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              )}
              {event.status === "error" && (
                <XCircle className="w-4 h-4 text-red-600" />
              )}
              <span className="font-semibold text-sm">
                {getStepIcon(event.step)} {event.step.toUpperCase()}
              </span>
              {event.duration && (
                <span className="text-xs text-gray-500">
                  {formatDuration(event.duration)}
                </span>
              )}
            </div>
          ),
          event,
        },
        position: stepPositions[event.step] || { x: 0, y: 0 },
        style: {
          background: colors.bg,
          color: "white",
          border: `2px solid ${colors.border}`,
          borderRadius: "12px",
          padding: "12px 20px",
          fontSize: "14px",
          boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
        },
      };

      setNodes((prevNodes) => {
        const existingIndex = prevNodes.findIndex((n) => n.id === event.id);
        if (existingIndex >= 0) {
          const updated = [...prevNodes];
          updated[existingIndex] = newNode;
          return updated;
        }
        return [...prevNodes, newNode];
      });

      const stepOrder = ["observe", "analyze", "plan", "apply", "verify"];
      const currentIndex = stepOrder.indexOf(event.step);
      if (currentIndex > 0) {
        const prevStep = stepOrder[currentIndex - 1];
        const prevEvent = events.find((e) => e.step === prevStep);

        if (prevEvent) {
          const newEdge: Edge = {
            id: `e-${prevEvent.id}-${event.id}`,
            source: prevEvent.id,
            target: event.id,
            type: ConnectionLineType.SmoothStep,
            animated: event.status === "running",
            style: {
              stroke: colors.border,
              strokeWidth: 2,
            },
            markerEnd: {
              type: MarkerType.ArrowClosed,
              color: colors.border,
            },
          };

          setEdges((prevEdges: Edge[]) => {
            const exists = prevEdges.some((e) => e.id === newEdge.id);
            return exists ? prevEdges : [...prevEdges, newEdge];
          });
        }
      }
    },
    [events, setNodes, setEdges],
  );

  // HANDLERS
  const handleNodeClick = useCallback((event: React.MouseEvent, node: Node) => {
    const customNode = node as CustomNodeType;
    setSelectedEvent(customNode.data.event);
    toast(`Selected: ${customNode.data.event.step}`, {
      icon: getStepIcon(customNode.data.event.step),
      duration: 1500,
    });
  }, []);

  const handleReset = (): void => {
    if (
      !confirm(
        "Are you sure you want to reset the graph? This will clear all events.",
      )
    ) {
      return;
    }

    setNodes([]);
    setEdges([]);
    setEvents([]);
    setSelectedEvent(null);
    setReconnectCount(0);
    toast.success("🔄 Graph reset");
  };

  const handleTogglePause = (): void => {
    setIsPaused((prev) => !prev);
    if (isPaused) {
      toast.success("▶️ Stream resumed");
    } else {
      toast("⏸️ Stream paused");
    }
  };

  const handleNamespaceChange = (newNamespace: string): void => {
    if (newNamespace !== namespace) {
      setNamespace(newNamespace);
      setNodes([]);
      setEdges([]);
      setEvents([]);
      setSelectedEvent(null);
      toast.success(`Switched to namespace: ${newNamespace}`);
    }
  };

  // STATISTICS
  const stats = {
    total: events.length,
    success: events.filter((e) => e.status === "success").length,
    error: events.filter((e) => e.status === "error").length,
    running: events.filter((e) => e.status === "running").length,
    avgDuration:
      events
        .filter((e) => e.duration)
        .reduce((sum, e) => sum + (e.duration || 0), 0) / events.length || 0,
  };

  // RENDER
  return (
    <div className="h-screen w-full flex flex-col bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900">
      <Toaster position="top-right" />

      <header className="bg-black/40 backdrop-blur-md border-b border-white/10 px-6 py-4 z-10">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Activity className="w-8 h-8 text-indigo-400" />
            <div>
              <h1 className="text-2xl font-bold text-white">
                DevInfra Agent Live Monitor
              </h1>
              <p className="text-sm text-slate-400">
                Real-time OODA loop visualization • SSE streaming
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/5 border border-white/10">
              {isConnected ? (
                <>
                  <Wifi className="w-4 h-4 text-emerald-400" />
                  <span className="text-xs text-emerald-400 font-medium">
                    Connected
                  </span>
                </>
              ) : (
                <>
                  <WifiOff className="w-4 h-4 text-red-400" />
                  <span className="text-xs text-red-400 font-medium">
                    Disconnected
                    {reconnectCount > 0 && ` (${reconnectCount}/5)`}
                  </span>
                </>
              )}
            </div>

            <select
              value={namespace}
              onChange={(e) => handleNamespaceChange(e.target.value)}
              className="px-3 py-1.5 bg-white/5 border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="default">default</option>
              <option value="production">production</option>
              <option value="staging">staging</option>
              <option value="development">development</option>
            </select>

            <button
              onClick={handleTogglePause}
              className="p-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg transition-colors"
              title={isPaused ? "Resume stream" : "Pause stream"}
            >
              {isPaused ? (
                <Play className="w-5 h-5 text-white" />
              ) : (
                <Pause className="w-5 h-5 text-white" />
              )}
            </button>

            <button
              onClick={handleReset}
              className="p-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg transition-colors"
              title="Reset graph"
            >
              <RotateCcw className="w-5 h-5 text-white" />
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden">
        <div className="flex-1 relative">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeClick={handleNodeClick}
            nodeTypes={nodeTypes}
            fitView
            attributionPosition="bottom-right"
            className="bg-slate-900"
            minZoom={0.2}
            maxZoom={4}
          >
            <Background color="#334155" gap={16} />
            <Controls className="bg-white/10 border-white/20" />
            <MiniMap
              className="bg-white/5 border border-white/10"
              nodeColor={(node) => {
                const customNode = node as CustomNodeType;
                const status = customNode.data.event.status;
                return status === "success"
                  ? "#10b981"
                  : status === "error"
                    ? "#ef4444"
                    : "#3b82f6";
              }}
            />

            <Panel
              position="top-left"
              className="bg-black/60 backdrop-blur-sm rounded-lg p-4 border border-white/10"
            >
              <div className="text-white space-y-2">
                <div className="text-xs font-bold text-slate-300 uppercase tracking-wide mb-2">
                  Statistics
                </div>
                <div className="text-xs font-mono text-slate-400 space-y-1">
                  <div className="flex justify-between gap-4">
                    <span>Total:</span>
                    <span className="text-white font-semibold">
                      {stats.total}
                    </span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span>✅ Success:</span>
                    <span className="text-emerald-400 font-semibold">
                      {stats.success}
                    </span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span>❌ Error:</span>
                    <span className="text-red-400 font-semibold">
                      {stats.error}
                    </span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span>⚙️ Running:</span>
                    <span className="text-blue-400 font-semibold">
                      {stats.running}
                    </span>
                  </div>
                  {stats.avgDuration > 0 && (
                    <div className="flex justify-between gap-4 pt-2 border-t border-white/10">
                      <span>⏱️ Avg:</span>
                      <span className="text-slate-200 font-semibold">
                        {formatDuration(stats.avgDuration)}
                      </span>
                    </div>
                  )}
                </div>
                <div className="text-xs font-mono text-slate-500 pt-2 border-t border-white/10">
                  Last: {events[events.length - 1]?.step || "N/A"}
                </div>
              </div>
            </Panel>

            {!isConnected && (
              <Panel
                position="top-center"
                className="bg-red-500/20 backdrop-blur-sm rounded-lg px-6 py-3 border border-red-500/50"
              >
                <div className="flex items-center gap-2 text-red-300">
                  <AlertTriangle className="w-5 h-5" />
                  <span className="font-semibold">
                    Disconnected from stream
                  </span>
                  {reconnectCount > 0 && (
                    <span className="text-sm">
                      (Reconnecting... {reconnectCount}/5)
                    </span>
                  )}
                </div>
              </Panel>
            )}
          </ReactFlow>
        </div>

        {selectedEvent && (
          <div className="w-96 bg-black/60 backdrop-blur-md border-l border-white/10 p-6 overflow-y-auto">
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-lg font-semibold text-white flex items-center gap-2">
                <FileJson className="w-5 h-5 text-indigo-400" />
                Event Details
              </h3>
              <button
                onClick={() => setSelectedEvent(null)}
                className="text-slate-400 hover:text-white transition-colors"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4">
              <div className="bg-white/5 rounded-lg p-4 border border-white/10">
                <div className="text-xs text-slate-400 mb-1">Step</div>
                <div className="text-lg font-bold text-white uppercase flex items-center gap-2">
                  {getStepIcon(selectedEvent.step)} {selectedEvent.step}
                </div>
              </div>

              <div className="bg-white/5 rounded-lg p-4 border border-white/10">
                <div className="text-xs text-slate-400 mb-1">Status</div>
                <div
                  className={`text-lg font-bold capitalize flex items-center gap-2 ${
                    selectedEvent.status === "success"
                      ? "text-emerald-400"
                      : selectedEvent.status === "error"
                        ? "text-red-400"
                        : "text-blue-400"
                  }`}
                >
                  {selectedEvent.status === "success" && (
                    <CheckCircle2 className="w-5 h-5" />
                  )}
                  {selectedEvent.status === "error" && (
                    <XCircle className="w-5 h-5" />
                  )}
                  {selectedEvent.status === "running" && (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  )}
                  {selectedEvent.status}
                </div>
              </div>

              {selectedEvent.duration && (
                <div className="bg-white/5 rounded-lg p-4 border border-white/10">
                  <div className="text-xs text-slate-400 mb-1">Duration</div>
                  <div className="text-lg font-mono text-white flex items-center gap-2">
                    <Clock className="w-4 h-4 text-slate-400" />
                    {formatDuration(selectedEvent.duration)}
                  </div>
                </div>
              )}

              <div className="bg-white/5 rounded-lg p-4 border border-white/10">
                <div className="text-xs text-slate-400 mb-1">Timestamp</div>
                <div className="text-sm font-mono text-white">
                  {new Date(selectedEvent.timestamp).toLocaleString()}
                </div>
              </div>

              {selectedEvent.error_message && (
                <div className="bg-red-500/10 rounded-lg p-4 border border-red-500/30">
                  <div className="text-xs text-red-400 mb-2 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" />
                    Error Message
                  </div>
                  <div className="text-sm text-red-300 font-mono">
                    {selectedEvent.error_message}
                  </div>
                </div>
              )}

              <div className="bg-white/5 rounded-lg p-4 border border-white/10">
                <div className="text-xs text-slate-400 mb-2">
                  Details (JSON)
                </div>
                <pre className="text-xs font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap">
                  {JSON.stringify(selectedEvent.details, null, 2)}
                </pre>
              </div>

              {selectedEvent.namespace && (
                <div className="bg-white/5 rounded-lg p-4 border border-white/10">
                  <div className="text-xs text-slate-400 mb-1">Namespace</div>
                  <div className="text-sm font-mono text-indigo-300">
                    {selectedEvent.namespace}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
