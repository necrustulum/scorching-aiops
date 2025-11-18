// apps/webui/frontend/app/components/RCAGraph.tsx
"use client";

import React, { useEffect, useRef } from "react";
import { DataSet, Network } from "vis-network/standalone";

interface RCANode {
  id: string;
  labels: string[];
  properties: Record<string, any>;
}

interface RCARelationship {
  id: string;
  type: string;
  source: string;
  target: string;
  properties: Record<string, any>;
}

interface RCAGraphProps {
  nodes: RCANode[];
  relationships: RCARelationship[];
  height?: string;
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-1 text-[11px] text-slate-200/85">
      <span
        className="inline-block h-2 w-2 rounded-full"
        style={{ backgroundColor: color }}
      />
      <span>{label}</span>
    </div>
  );
}

export default function RCAGraph({
  nodes,
  relationships,
  height = "420px",
}: RCAGraphProps) {
  const graphRef = useRef<HTMLDivElement | null>(null);
  const networkRef = useRef<Network | null>(null);

  useEffect(() => {
    if (!graphRef.current) return;

    const visNodes = new DataSet(
      nodes.map((node) => ({
        id: node.id,
        label:
          node.properties?.name ??
          node.properties?.id ??
          node.labels?.[0] ??
          node.id,
        title: JSON.stringify(node.properties, null, 2),
        shape: "dot",
        size: node.labels.includes("RootCause")
          ? 26
          : node.labels.includes("Service")
          ? 20
          : 14,
        color: node.labels.includes("RootCause")
          ? "#fb7185"
          : node.labels.includes("Service")
          ? "#22c55e"
          : node.labels.includes("Process")
          ? "#38bdf8"
          : "#e5e7eb",
      })),
    );

    const visEdges = new DataSet(
      relationships.map((rel) => ({
        id: rel.id,
        from: rel.source,
        to: rel.target,
        label: rel.type,
        arrows: "to",
        color: {
          color: "rgba(148, 163, 184, 0.7)",
        },
        font: {
          color: "#cbd5f5",
          size: 10,
          align: "horizontal",
        },
        smooth: {
          enabled: true,
          type: "dynamic",
        },
      })),
    );

    const data = { nodes: visNodes, edges: visEdges };
    const options = {
      autoResize: true,
      layout: {
        improvedLayout: true,
      },
      physics: {
        enabled: true,
        stabilization: {
          iterations: 120,
        },
        barnesHut: {
          gravitationalConstant: -3000,
          springLength: 130,
          damping: 0.35,
        },
      },
      interaction: {
        hover: true,
        navigationButtons: false,
        keyboard: false,
        zoomView: true,
        dragView: true,
      },
      nodes: {
        font: {
          color: "#e5e7eb",
          size: 12,
          face: "system-ui",
        },
        borderWidth: 1,
      },
      edges: {
        width: 1,
        smooth: true,
      },
    };

    if (!networkRef.current) {
      networkRef.current = new Network(graphRef.current, data, options);
    } else {
      networkRef.current.setData(data);
      networkRef.current.setOptions(options);
    }

    networkRef.current.fit({ animation: true });

    return () => {
      networkRef.current?.destroy();
      networkRef.current = null;
    };
  }, [nodes, relationships]);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 px-3 pt-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-50">
            Root Cause Analysis — Neo4j
          </h3>
          <p className="text-11px text-slate-300/85">
            Визуализация каузального графа: RCA‑узел, сервисы, ресурсы и зависимости.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-200/85">
          <LegendDot color="#fb7185" label="RCA" />
          <LegendDot color="#22c55e" label="Service" />
          <LegendDot color="#38bdf8" label="Process" />
          <LegendDot color="#e5e7eb" label="Resource" />
        </div>
      </div>

      <div
        ref={graphRef}
        style={{ height, width: "100%" }}
        className="overflow-hidden rounded-2xl border border-white/15 bg-slate-950/90"
      />

      <p className="mt-2 px-3 pb-3 text-11px text-slate-400">
        Потяни за фон, чтобы перемещаться по графу; крути колесо для зума;
        клик по узлу или ребру покажет подробности из Neo4j.
      </p>
    </div>
  );
}
