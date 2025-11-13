'use client';

import React, { useEffect, useRef } from 'react';
import { DataSet, Network } from 'vis-network/standalone';
import 'vis-network/styles/vis-network.css';

interface RCAGraphProps {
  nodes: Array<{
    id: string;
    type: string;
    labels: string[];
    properties: any;
  }>;
  relationships: Array<{
    id: string;
    type: string;
    source: string;
    target: string;
    properties: any;
  }>;
  height?: string;
}

export default function RCAGraph({ nodes, relationships, height = '600px' }: RCAGraphProps) {
  const graphRef = useRef<HTMLDivElement>(null);
  const networkRef = useRef<Network | null>(null);

  useEffect(() => {
    if (!graphRef.current) return;

    // Create nodes for vis.js
    const visNodes = new DataSet(
      nodes.map(node => ({
        id: node.id,
        label: node.properties.name || node.properties.type || node.labels[0],
        title: `
          Type: ${node.type}
          Labels: ${node.labels.join(', ')}
          ${Object.entries(node.properties)
            .map(([key, value]) => `${key}: ${value}`)
            .join('\n')}
        `,
        color: getNodeColor(node.type),
        shape: getNodeShape(node.type),
        font: { size: 14 },
        margin: 10
      }))
    );

    // Create edges for vis.js
    const visEdges = new DataSet(
      relationships.map(rel => ({
        id: rel.id,
        from: rel.source,
        to: rel.target,
        label: rel.type,
        title: `
          Type: ${rel.type}
          ${Object.entries(rel.properties)
            .map(([key, value]) => `${key}: ${value}`)
            .join('\n')}
        `,
        color: getEdgeColor(rel.type),
        arrows: 'to',
        font: { size: 12, align: 'middle' }
      }))
    );

    // Create network
    const data = {
      nodes: visNodes,
      edges: visEdges
    };

    const options = {
      layout: {
        improvedLayout: true,
        hierarchical: {
          enabled: true,
          direction: 'UD',
          sortMethod: 'directed'
        }
      },
      physics: {
        enabled: true,
        stabilization: { iterations: 100 }
      },
      interaction: {
        dragNodes: true,
        dragView: true,
        zoomView: true
      },
      nodes: {
        shape: 'box',
        shadow: true
      },
      edges: {
        smooth: true,
        shadow: true
      }
    };

    networkRef.current = new Network(graphRef.current, data, options);

    return () => {
      networkRef.current?.destroy();
    };
  }, [nodes, relationships]);

  const getNodeColor = (type: string): string => {
    const colors = {
      rca: '#ff6b6b',
      service: '#4ecdc4',
      process: '#45b7d1',
      resource: '#96ceb4',
      default: '#feca57'
    };
    return colors[type as keyof typeof colors] || colors.default;
  };

  const getNodeShape = (type: string): string => {
    const shapes = {
      rca: 'diamond',
      service: 'box',
      process: 'ellipse',
      resource: 'database',
      default: 'box'
    };
    return shapes[type as keyof typeof shapes] || shapes.default;
  };

  const getEdgeColor = (type: string): string => {
    const colors = {
      ROOT_CAUSE: '#ff6b6b',
      AFFECTS: '#ff9ff3',
      CALLS: '#54a0ff',
      DEPENDS_ON: '#48dbfb',
      default: '#c8d6e5'
    };
    return colors[type as keyof typeof colors] || colors.default;
  };

  return (
    <div className="bg-white rounded-lg border border-gray-200 p-4">
      <div className="flex justify-between items-center mb-4">
        <h3 className="text-lg font-semibold text-gray-900">RCA Graph Visualization</h3>
        <div className="flex space-x-2 text-sm">
          <div className="flex items-center">
            <div className="w-3 h-3 rounded-full bg-red-500 mr-1"></div>
            <span>RCA Finding</span>
          </div>
          <div className="flex items-center">
            <div className="w-3 h-3 rounded-full bg-teal-500 mr-1"></div>
            <span>Service</span>
          </div>
          <div className="flex items-center">
            <div className="w-3 h-3 rounded-full bg-blue-500 mr-1"></div>
            <span>Process</span>
          </div>
        </div>
      </div>
      <div 
        ref={graphRef} 
        style={{ height, width: '100%' }}
        className="border border-gray-300 rounded"
      />
      <div className="mt-3 text-sm text-gray-600">
        <p>• Click and drag to navigate • Scroll to zoom • Click nodes/edges for details</p>
      </div>
    </div>
  );
}