"use client";

/**
 * Real-time DevInfra Agent Monitor
 * Использует SSE (Server-Sent Events) для потоковой передачи событий
 * React Flow для визуализации графа шагов агента
 * Современный подход 2026 [web:256][web:257][web:261]
 */

import React, { useState, useEffect, useCallback, useRef } from "react";
import ReactFlow, {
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
  type OnNodesChange,
  type OnEdgesChange,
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
  Terminal,
  FileJson,
  Play,
  Pause,
  RotateCcw,
} from "lucide-react";

// ============================================================
// TYPES (TypeScript best practices 2026)
// ============================================================

interface DevInfraEvent {
  id: string;
  step: "observe" | "analyze" | "plan" | "apply" | "verify";
  status: "running" | "success" | "error";
  timestamp: string;
  details: any;
  namespace?: string;
}

type CustomNodeType = Node<{
  label: React.ReactNode;
  event: DevInfraEvent;
}>;

// ============================================================
// CUSTOM NODE COMPONENT
// ============================================================

const CustomNode: React.FC<{ data: CustomNodeType["data"] }> = ({ data }) => {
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
// MAIN COMPONENT
// ============================================================

export default function DevInfraLivePage() {
  const [nodes, setNodes, onNodesChange] = useNodesState<CustomNodeType>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [events, setEvents] = useState<DevInfraEvent[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<DevInfraEvent | null>(
    null,
  );
  const [isConnected, setIsConnected] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [namespace, setNamespace] = useState("default");

  const eventSourceRef = useRef<EventSource | null>(null);

  // ============================================================
  // SSE CONNECTION (Modern 2026 approach with useEventSource pattern)
  // ============================================================

  useEffect(() => {
    if (isPaused) return;

    const connectSSE = () => {
      // Close existing connection
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }

      const url = `http://localhost:8000/api/devinfra/stream?namespace=${namespace}`;
      const eventSource = new EventSource(url);
      eventSourceRef.current = eventSource;

      eventSource.onopen = () => {
        setIsConnected(true);
        toast.success("🔗 Connected to DevInfra Agent stream", {
          duration: 3000,
          position: "top-right",
        });
      };

      // Named event: devinfra_update
      eventSource.addEventListener("devinfra_update", (e: MessageEvent) => {
        try {
          const event: DevInfraEvent = JSON.parse(e.data);

          setEvents((prev) => [...prev, event].slice(-100)); // Keep last 100 events

          // Update graph
          updateFlowGraph(event);

          // Toast notifications for important events
          if (event.status === "error") {
            toast.error(`❌ Step ${event.step} failed!`, {
              duration: 5000,
            });
          } else if (event.status === "success" && event.step === "apply") {
            toast.success("✅ Changes applied successfully!", {
              duration: 4000,
              icon: "🚀",
            });
          } else if (event.status === "running") {
            toast(`⚙️ Running ${event.step}...`, {
              duration: 2000,
              icon: "⚡",
            });
          }
        } catch (err) {
          console.error("Failed to parse event:", err);
        }
      });

      // Named event: heartbeat
      eventSource.addEventListener("heartbeat", () => {
        console.log("💓 Heartbeat received");
      });

      // Named event: connected
      eventSource.addEventListener("connected", (e: MessageEvent) => {
        const data = JSON.parse(e.data);
        console.log("✅ Connected:", data);
      });

      eventSource.onerror = (err) => {
        console.error("SSE error:", err);
        setIsConnected(false);
        toast.error("❌ Connection lost. Reconnecting...", {
          duration: 3000,
        });

        // Auto-reconnect after 5 seconds
        setTimeout(() => {
          if (!isPaused) {
            connectSSE();
          }
        }, 5000);
      };
    };

    connectSSE();

    return () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }
    };
  }, [namespace, isPaused]);

  // ============================================================
  // UPDATE FLOW GRAPH (React Flow best practices 2026)
  // ============================================================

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
                <Loader2 className="w-4 h-4 animate-spin" />
              )}
              {event.status === "success" && (
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              )}
              {event.status === "error" && (
                <XCircle className="w-4 h-4 text-red-600" />
              )}
              <span className="font-semibold text-sm">
                {event.step.toUpperCase()}
              </span>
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

      // Add edge between steps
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
            style: { stroke: colors.border, strokeWidth: 2 },
            markerEnd: {
              type: MarkerType.ArrowClosed,
              color: colors.border,
            },
          };

          setEdges((prevEdges) => {
            const exists = prevEdges.some((e) => e.id === newEdge.id);
            return exists ? prevEdges : [...prevEdges, newEdge];
          });
        }
      }
    },
    [events, setNodes, setEdges],
  );

  // ============================================================
  // HANDLERS
  // ============================================================

  const handleNodeClick = useCallback((event: React.MouseEvent, node: Node) => {
    const customNode = node as CustomNodeType;
    setSelectedEvent(customNode.data.event);
  }, []);

  const handleReset = () => {
    setNodes([]);
    setEdges([]);
    setEvents([]);
    setSelectedEvent(null);
    toast.success("🔄 Graph reset");
  };

  const handleTogglePause = () => {
    setIsPaused((prev) => !prev);
    if (isPaused) {
      toast.success("▶️ Stream resumed");
    } else {
      toast("⏸️ Stream paused");
    }
  };

  // ============================================================
  // RENDER
  // ============================================================

  return (
    <div className="h-screen w-full flex flex-col bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900">
      <Toaster position="top-right" />

      {/* Header */}
      <header className="bg-black/40 backdrop-blur-md border-b border-white/10 px-6 py-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Activity className="w-8 h-8 text-indigo-400" />
            <div>
              <h1 className="text-2xl font-bold text-white">
                DevInfra Agent Live Monitor
              </h1>
              <p className="text-sm text-slate-400">
                Real-time OODA loop visualization
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4">
            {/* Connection Status */}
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
                  </span>
                </>
              )}
            </div>

            {/* Namespace Selector */}
            <select
              value={namespace}
              onChange={(e) => setNamespace(e.target.value)}
              className="px-3 py-1.5 bg-white/5 border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="default">default</option>
              <option value="production">production</option>
              <option value="staging">staging</option>
            </select>

            {/* Controls */}
            <button
              onClick={handleTogglePause}
              className="p-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg transition-colors"
              title={isPaused ? "Resume" : "Pause"}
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

      {/* Main Content: Graph + Inspector */}
      <div className="flex-1 flex overflow-hidden">
        {/* React Flow Graph */}
        <div className="flex-1 relative">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange as OnNodesChange}
            onEdgesChange={onEdgesChange as OnEdgesChange}
            onNodeClick={handleNodeClick}
            nodeTypes={nodeTypes}
            fitView
            attributionPosition="bottom-right"
            className="bg-slate-900"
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
                <div className="text-xs font-mono text-slate-400">
                  Events: {events.length}
                </div>
                <div className="text-xs font-mono text-slate-400">
                  Nodes: {nodes.length}
                </div>
                <div className="text-xs font-mono text-slate-400">
                  Last: {events[events.length - 1]?.step || "N/A"}
                </div>
              </div>
            </Panel>
          </ReactFlow>
        </div>

        {/* Event Inspector Sidebar */}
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
                <div className="text-lg font-bold text-white uppercase">
                  {selectedEvent.step}
                </div>
              </div>

              <div className="bg-white/5 rounded-lg p-4 border border-white/10">
                <div className="text-xs text-slate-400 mb-1">Status</div>
                <div
                  className={`text-lg font-bold capitalize ${
                    selectedEvent.status === "success"
                      ? "text-emerald-400"
                      : selectedEvent.status === "error"
                        ? "text-red-400"
                        : "text-blue-400"
                  }`}
                >
                  {selectedEvent.status}
                </div>
              </div>

              <div className="bg-white/5 rounded-lg p-4 border border-white/10">
                <div className="text-xs text-slate-400 mb-1">Timestamp</div>
                <div className="text-sm font-mono text-white">
                  {new Date(selectedEvent.timestamp).toLocaleString()}
                </div>
              </div>

              <div className="bg-white/5 rounded-lg p-4 border border-white/10">
                <div className="text-xs text-slate-400 mb-2">Details</div>
                <pre className="text-xs font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap">
                  {JSON.stringify(selectedEvent.details, null, 2)}
                </pre>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
