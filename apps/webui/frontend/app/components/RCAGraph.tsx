'use client'

import React, { useEffect, useRef, useState } from 'react'
import cytoscape, { type EventObject, type NodeSingular } from 'cytoscape'

interface GraphNode {
  id: string
  type?: string
  labels: string[]
  properties: Record<string, unknown>
}

interface GraphRelationship {
  id: string
  type: string
  source: string
  target: string
  properties: Record<string, unknown>
}

interface RcaGraphData {
  nodes: GraphNode[]
  relationships: GraphRelationship[]
}

interface RCAGraphProps {
  data: RcaGraphData
}

export default function RCAGraph({ data }: RCAGraphProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const cyRef = useRef<cytoscape.Core | null>(null)
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null)

  useEffect(() => {
    if (!containerRef.current || !data || data.nodes.length === 0) return

    const nodeColorMap: Record<string, string> = {
      Pod: '#3b82f6',
      Service: '#10b981',
      Deployment: '#f59e0b',
      Metric: '#ef4444',
      Incident: '#8b5cf6',
      default: '#64748b',
    }

    const elements = [
      ...data.nodes.map(n => ({
        data: {
          id: n.id,
          label: n.properties.name || n.id,
          type: n.labels[0] || 'Unknown',
          ...n.properties,
        },
      })),
      ...data.relationships.map(r => ({
        data: {
          id: r.id,
          source: r.source,
          target: r.target,
          label: r.type,
          ...r.properties,
        },
      })),
    ]

    const cy = cytoscape({
      container: containerRef.current,
      elements,
      style: [
        {
          selector: 'node',
          style: {
            'background-color': (ele: NodeSingular) => {
              const nodeType = ele.data('type') as string
              return nodeColorMap[nodeType] || nodeColorMap.default
            },
            label: 'data(label)',
            color: '#ffffff',
            'text-valign': 'center',
            'text-halign': 'center',
            'font-size': '12px',
            'font-weight': 'bold',
            width: 80,
            height: 80,
            'border-width': 3,
            'border-color': '#1e293b',
          },
        },
        {
          selector: 'edge',
          style: {
            width: 2,
            'line-color': '#475569',
            'target-arrow-color': '#475569',
            'target-arrow-shape': 'triangle',
            'curve-style': 'bezier',
            label: 'data(label)',
            'font-size': '10px',
            color: '#94a3b8',
            'text-background-color': '#0f172a',
            'text-background-opacity': 0.8,
            'text-background-padding': '3px',
          },
        },
        {
          selector: ':selected',
          style: {
            'border-width': 4,
            'border-color': '#fbbf24',
            'background-color': '#f59e0b',
          },
        },
      ],
      layout: {
        name: 'cose',
        animate: false,
        padding: 30,
        nodeDimensionsIncludeLabels: true,
      },
      minZoom: 0.3,
      maxZoom: 3,
      wheelSensitivity: 0.2,
    })

    // ✅ FIX: Properly type event parameter
    cy.on('tap', 'node', (event: EventObject) => {
      const node = event.target
      const nodeId = node.data('id') as string
      const foundNode = data.nodes.find(n => n.id === nodeId)
      if (foundNode) {
        setSelectedNode(foundNode)
      }
    })

    cyRef.current = cy

    return () => {
      cy.destroy()
      cyRef.current = null
    }
  }, [data])

  return (
    <div className="relative h-full min-h-[500px] w-full overflow-hidden rounded-xl bg-slate-900">
      <div ref={containerRef} className="h-full w-full" />
      {selectedNode && (
        <div className="absolute right-4 top-4 max-w-sm rounded-lg border border-slate-700 bg-slate-800/95 p-4">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-lg font-bold text-white">{selectedNode.labels[0] || 'Node'}</h3>
            <button
              onClick={() => setSelectedNode(null)}
              className="text-white/60 transition hover:text-white"
            >
              ✕
            </button>
          </div>
          <div className="space-y-1 text-sm">
            {Object.entries(selectedNode.properties).map(([key, value]) => (
              <div key={key} className="flex gap-2">
                <span className="text-slate-400">{key}:</span>
                <span className="font-mono text-white">
                  {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
