'use client';

import React, { useEffect, useRef } from 'react';
import { DataSet, Network } from 'vis-network/standalone';
import type { Data, Node, Edge } from 'vis-network';
import 'vis-network/styles/vis-network.css';

interface RCANode {
  id: string;
  type?: string;
  labels: string[];
  properties: Record<string, any>;
}

interface RCARelationship {
  id: string;
  type: string;
  // backend может прислать либо source/target, либо start/end
  source?: string;
  target?: string;
  start?: string;
  end?: string;
  properties: Record<string, any>;
}

interface RCAGraphProps {
  nodes: RCANode[];
  relationships: RCARelationship[];
  height?: string;
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-slate-200/85">
      <span
        className="inline-block h-2.5 w-2.5 rounded-full shadow"
        style={{ backgroundColor: color }}
      />
      <span>{label}</span>
    </span>
  );
}

function getNodeColor(type?: string): string {
  const normalized = (type ?? '').toLowerCase();
  const colors: Record<string, string> = {
    rca: '#fb7185',
    rcafinding: '#fb7185',
    service: '#34d399',
    process: '#38bdf8',
    resource: '#e5e7eb',
  };
  return colors[normalized] ?? '#f97316';
}

function getNodeShape(type?: string): string {
  const normalized = (type ?? '').toLowerCase();
  const shapes: Record<string, string> = {
    rca: 'diamond',
    rcafinding: 'diamond',
    service: 'box',
    process: 'ellipse',
    resource: 'database',
  };
  return shapes[normalized] ?? 'box';
}

function getEdgeColor(etype: string): string {
  const normalized = (etype ?? '').toUpperCase();
  const colors: Record<string, string> = {
    ROOTCAUSE: '#fb7185',
    AFFECTS: '#fb923c',
    CALLS: '#38bdf8',
    DEPENDSON: '#22c55e',
  };
  return colors[normalized] ?? '#cbd5f5';
}

export default function RCAGraph({
  nodes,
  relationships,
  height = '420px',
}: RCAGraphProps) {
  const graphRef = useRef<HTMLDivElement | null>(null);
  const networkRef = useRef<Network | null>(null);

  useEffect(() => {
    if (!graphRef.current) return;

    // --- ДЕДУПЛИКАЦИЯ узлов по id, чтобы vis DataSet не падал с "item with id already exists" ---
    const uniqueNodesMap = new Map<string, RCANode>();
    for (const n of nodes) {
      if (!uniqueNodesMap.has(n.id)) {
        uniqueNodesMap.set(n.id, n);
      }
    }
    const uniqueNodes = Array.from(uniqueNodesMap.values());

    const visNodes = new DataSet<Node>(
      uniqueNodes.map((node) => ({
        id: node.id,
        label:
          node.properties?.name ??
          node.properties?.service ??
          node.properties?.pod ??
          node.labels?.[0] ??
          'node',
        title: [
          `Type: ${node.type ?? node.labels?.[0] ?? 'unknown'}`,
          node.labels?.length ? `Labels: ${node.labels.join(', ')}` : '',
          ...Object.entries(node.properties ?? {}).map(
            ([key, value]) => `${key}: ${value}`,
          ),
        ]
          .filter(Boolean)
          .join('\n'),
        color: getNodeColor(node.type ?? node.labels?.[0]),
        shape: getNodeShape(node.type ?? node.labels?.[0]),
        font: {
          size: 13,
          color: '#e5e7eb',
        },
        margin: { top: 8, right: 10, bottom: 8, left: 10 },
      })),
    );

    // --- ДЕДУПЛИКАЦИЯ рёбер + поддержка start/end ---
    const edgeKey = (from: string, to: string, type: string) =>
      `${from}::${to}::${type}`;
    const uniqueEdgesMap = new Map<string, RCARelationship>();

    for (const rel of relationships) {
      const from = rel.source ?? rel.start ?? '';
      const to = rel.target ?? rel.end ?? '';
      if (!from || !to) continue;
      const key = edgeKey(from, to, rel.type);
      if (!uniqueEdgesMap.has(key)) {
        uniqueEdgesMap.set(key, { ...rel, source: from, target: to });
      }
    }

    const uniqueEdges = Array.from(uniqueEdgesMap.values());

    const visEdges = new DataSet<Edge>(
      uniqueEdges.map((rel) => ({
        id: rel.id,
        from: rel.source!,
        to: rel.target!,
        label: rel.type,
        title: [
          `Type: ${rel.type}`,
          ...Object.entries(rel.properties ?? {}).map(
            ([key, value]) => `${key}: ${value}`,
          ),
        ]
          .filter(Boolean)
          .join('\n'),
        color: getEdgeColor(rel.type),
        arrows: 'to',
        font: {
          size: 11,
          color: '#e5e7eb',
          align: 'horizontal',
        },
        smooth: {
          enabled: true,
          type: 'dynamic',
          roundness: 0.5,
        },
      })),
    );

    const data: Data = {
      nodes: visNodes,
      edges: visEdges,
    };

    const options: any = {
      layout: {
        improvedLayout: true,
        hierarchical: {
          enabled: true,
          direction: 'UD',
          sortMethod: 'directed',
          levelSeparation: 120,
          nodeSpacing: 120,
        },
      },
      physics: {
        enabled: true,
        stabilization: {
          iterations: 120,
        },
      },
      interaction: {
        dragNodes: true,
        dragView: true,
        zoomView: true,
        tooltipDelay: 120,
        hover: true,
      },
      nodes: {
        borderWidth: 1,
        shadow: {
          enabled: true,
          color: 'rgba(15,23,42,0.85)',
          size: 18,
          x: 0,
          y: 6,
        },
      },
      edges: {
        shadow: {
          enabled: true,
          color: 'rgba(15,23,42,0.85)',
          size: 12,
          x: 0,
          y: 4,
        },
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
          <p className="text-[11px] text-slate-300/85">
            Визуализация каузального графа: RCA‑узел, сервисы, ресурсы и зависимости.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <LegendDot color="#fb7185" label="RCA" />
          <LegendDot color="#34d399" label="Service" />
          <LegendDot color="#38bdf8" label="Process" />
          <LegendDot color="#e5e7eb" label="Resource" />
        </div>
      </div>

      <div
        ref={graphRef}
        style={{ height, width: '100%' }}
        className="overflow-hidden rounded-2xl border border-white/15 bg-slate-950/90"
      />

      <p className="mt-2 px-3 pb-3 text-[11px] text-slate-400">
        Потяни за фон, чтобы перемещаться по графу; крути колесо для зума; клик по узлу
        или ребру покажет подробности из Neo4j.
      </p>
    </div>
  );
}
