'use client';

import React, { useState, useEffect } from 'react';
import axios from 'axios';

interface Incident {
  id: string;
  type: string;
  confidence: number;
  timestamp: string;
  description: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  status: 'new' | 'investigating' | 'remediating' | 'resolved' | 'failed';
  remediation_playbook?: string;
  remediation_success?: boolean;
}

interface RCAGraph {
  nodes: Array<{
    id: string;
    labels: string[];
    properties: Record<string, any>;
  }>;
  relationships: Array<{
    id: string;
    type: string;
    start: string;
    end: string;
    properties: Record<string, any>;
  }>;
}

export default function IncidentsPage() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [selectedIncident, setSelectedIncident] = useState<Incident | null>(null);
  const [rcaGraph, setRcaGraph] = useState<RCAGraph | null>(null);
  const [loading, setLoading] = useState(true);
  const [remediating, setRemediating] = useState<string | null>(null);

  useEffect(() => {
    fetchIncidents();
    const interval = setInterval(fetchIncidents, 10000);
    return () => clearInterval(interval);
  }, []);

  const fetchIncidents = async () => {
    try {
      const response = await axios.get('/api/incidents');
      setIncidents(response.data.incidents);
    } catch (error) {
      console.error('Failed to fetch incidents:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchRCA = async (incidentId: string) => {
    try {
      const response = await axios.get(`/api/incidents/${incidentId}/rca`);
      setRcaGraph(response.data);
    } catch (error) {
      console.error('Failed to fetch RCA:', error);
    }
  };

  const triggerRemediation = async (incidentId: string) => {
    setRemediating(incidentId);
    try {
      await axios.post(`/api/remediate/${incidentId}`);
      await fetchIncidents();
    } catch (error) {
      console.error('Failed to trigger remediation:', error);
    } finally {
      setRemediating(null);
    }
  };

  const selectIncident = (incident: Incident) => {
    setSelectedIncident(incident);
    fetchRCA(incident.id);
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'new': return 'bg-red-100 text-red-800';
      case 'investigating': return 'bg-yellow-100 text-yellow-800';
      case 'remediating': return 'bg-blue-100 text-blue-800';
      case 'resolved': return 'bg-green-100 text-green-800';
      default: return 'bg-gray-100 text-gray-800';
    }
  };

  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'critical': return 'bg-red-500';
      case 'high': return 'bg-orange-500';
      case 'medium': return 'bg-yellow-500';
      case 'low': return 'bg-green-500';
      default: return 'bg-gray-500';
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-xl">Loading incidents...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900">AIOps Platform</h1>
          <p className="text-gray-600">Incident Management & Root Cause Analysis</p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Incidents List */}
          <div className="lg:col-span-1">
            <div className="bg-white rounded-lg shadow">
              <div className="px-4 py-5 sm:px-6 border-b border-gray-200">
                <h3 className="text-lg font-medium text-gray-900">Recent Incidents</h3>
              </div>
              <div className="divide-y divide-gray-200">
                {incidents.map((incident) => (
                  <div
                    key={incident.id}
                    className={`p-4 hover:bg-gray-50 cursor-pointer transition-colors ${
                      selectedIncident?.id === incident.id ? 'bg-blue-50' : ''
                    }`}
                    onClick={() => selectIncident(incident)}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${getStatusColor(incident.status)}`}>
                        {incident.status}
                      </span>
                      <span className={`w-3 h-3 rounded-full ${getSeverityColor(incident.severity)}`}></span>
                    </div>
                    <h4 className="text-sm font-medium text-gray-900 mb-1">
                      {incident.type}
                    </h4>
                    <p className="text-sm text-gray-600 mb-2">
                      {incident.description}
                    </p>
                    <div className="flex justify-between items-center text-xs text-gray-500">
                      <span>{(incident.confidence * 100).toFixed(1)}% confidence</span>
                      <span>{new Date(incident.timestamp).toLocaleString()}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Incident Details */}
          <div className="lg:col-span-2">
            {selectedIncident ? (
              <div className="bg-white rounded-lg shadow">
                <div className="px-4 py-5 sm:px-6 border-b border-gray-200">
                  <div className="flex justify-between items-center">
                    <h3 className="text-lg font-medium text-gray-900">
                      Incident Details
                    </h3>
                    <div className="flex space-x-2">
                      {selectedIncident.status === 'new' && (
                        <button
                          onClick={() => triggerRemediation(selectedIncident.id)}
                          disabled={remediating === selectedIncident.id}
                          className="inline-flex items-center px-3 py-1.5 border border-transparent text-xs font-medium rounded text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50"
                        >
                          {remediating === selectedIncident.id ? 'Remediating...' : 'Auto-Remediate'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="px-4 py-5 sm:p-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
                    <div>
                      <h4 className="text-sm font-medium text-gray-900 mb-2">Basic Information</h4>
                      <dl className="space-y-2">
                        <div>
                          <dt className="text-sm text-gray-600">Type</dt>
                          <dd className="text-sm text-gray-900">{selectedIncident.type}</dd>
                        </div>
                        <div>
                          <dt className="text-sm text-gray-600">Severity</dt>
                          <dd className="text-sm text-gray-900 capitalize">{selectedIncident.severity}</dd>
                        </div>
                        <div>
                          <dt className="text-sm text-gray-600">Confidence</dt>
                          <dd className="text-sm text-gray-900">{(selectedIncident.confidence * 100).toFixed(1)}%</dd>
                        </div>
                      </dl>
                    </div>

                    <div>
                      <h4 className="text-sm font-medium text-gray-900 mb-2">Timeline</h4>
                      <dl className="space-y-2">
                        <div>
                          <dt className="text-sm text-gray-600">Detected</dt>
                          <dd className="text-sm text-gray-900">
                            {new Date(selectedIncident.timestamp).toLocaleString()}
                          </dd>
                        </div>
                        {selectedIncident.remediation_playbook && (
                          <div>
                            <dt className="text-sm text-gray-600">Playbook</dt>
                            <dd className="text-sm text-gray-900">{selectedIncident.remediation_playbook}</dd>
                          </div>
                        )}
                      </dl>
                    </div>
                  </div>

                  <div>
                    <h4 className="text-sm font-medium text-gray-900 mb-4">Root Cause Analysis</h4>
                    {rcaGraph ? (
                      <div className="bg-gray-50 rounded-lg p-4">
                        <div className="text-sm text-gray-600">
                          {rcaGraph.nodes.length} nodes, {rcaGraph.relationships.length} relationships
                        </div>
                        {/* Graph visualization would be implemented with a library like vis-network */}
                        <div className="mt-2 h-64 bg-white border rounded flex items-center justify-center">
                          <span className="text-gray-500">RCA Graph Visualization</span>
                        </div>
                      </div>
                    ) : (
                      <div className="text-center py-8 text-gray-500">
                        No RCA data available
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-white rounded-lg shadow p-8 text-center">
                <div className="text-gray-500">
                  Select an incident to view details
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}