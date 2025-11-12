'use client';

import React, { useState, useEffect } from 'react';
import axios from 'axios';
import {
  LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, Legend, ResponsiveContainer, PieChart, Pie, Cell
} from 'recharts';

interface PlatformMetrics {
  mttr_minutes: number;
  rca_accuracy: number;
  autonomous_remediations: number;
  total_incidents: number;
  active_incidents: number;
}

interface TimeSeriesData {
  timestamp: string;
  mttr: number;
  incidents: number;
  accuracy: number;
}

const COLORS = ['#0088FE', '#00C49F', '#FFBB28', '#FF8042', '#8884D8'];

export default function MetricsPage() {
  const [metrics, setMetrics] = useState<PlatformMetrics | null>(null);
  const [timeSeriesData, setTimeSeriesData] = useState<TimeSeriesData[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchMetrics();
    fetchTimeSeriesData();
    const interval = setInterval(fetchMetrics, 30000);
    return () => clearInterval(interval);
  }, []);

  const fetchMetrics = async () => {
    try {
      const response = await axios.get('/api/metrics');
      setMetrics(response.data);
    } catch (error) {
      console.error('Failed to fetch metrics:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchTimeSeriesData = async () => {
    // Mock time series data - in real app, this would come from API
    const mockData: TimeSeriesData[] = [
      { timestamp: '2024-01-15T10:00:00Z', mttr: 18.5, incidents: 5, accuracy: 0.82 },
      { timestamp: '2024-01-15T11:00:00Z', mttr: 16.2, incidents: 3, accuracy: 0.85 },
      { timestamp: '2024-01-15T12:00:00Z', mttr: 14.8, incidents: 2, accuracy: 0.87 },
      { timestamp: '2024-01-15T13:00:00Z', mttr: 13.5, incidents: 4, accuracy: 0.84 },
      { timestamp: '2024-01-15T14:00:00Z', mttr: 12.1, incidents: 1, accuracy: 0.89 },
    ];
    setTimeSeriesData(mockData);
  };

  const kpiData = metrics ? [
    { name: 'MTTR', value: metrics.mttr_minutes, target: 15, unit: 'min' },
    { name: 'RCA Accuracy', value: metrics.rca_accuracy * 100, target: 85, unit: '%' },
    { name: 'Autonomous Remediations', value: metrics.autonomous_remediations, target: 70, unit: '' },
    { name: 'Active Incidents', value: metrics.active_incidents, target: 5, unit: '' },
  ] : [];

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-xl">Loading metrics...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900">Platform Metrics & KPIs</h1>
          <p className="text-gray-600">Real-time monitoring of AIOps platform performance</p>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
          {kpiData.map((kpi, index) => (
            <div key={kpi.name} className="bg-white rounded-lg shadow p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-gray-600">{kpi.name}</p>
                  <p className="text-2xl font-bold text-gray-900 mt-2">
                    {kpi.value.toFixed(1)}{kpi.unit}
                  </p>
                </div>
                <div className={`w-12 h-12 rounded-full flex items-center justify-center ${
                  kpi.value <= kpi.target ? 'bg-green-100 text-green-600' : 'bg-red-100 text-red-600'
                }`}>
                  {kpi.value <= kpi.target ? '✓' : '⚠'}
                </div>
              </div>
              <div className="mt-4">
                <div className="flex justify-between text-sm text-gray-600">
                  <span>Target: {kpi.target}{kpi.unit}</span>
                  <span>{((kpi.value / kpi.target) * 100).toFixed(0)}%</span>
                </div>
                <div className="w-full bg-gray-200 rounded-full h-2 mt-1">
                  <div
                    className={`h-2 rounded-full ${
                      kpi.value <= kpi.target ? 'bg-green-600' : 'bg-red-600'
                    }`}
                    style={{ width: `${Math.min((kpi.value / kpi.target) * 100, 100)}%` }}
                  ></div>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Charts Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* MTTR Trend */}
          <div className="bg-white rounded-lg shadow p-6">
            <h3 className="text-lg font-medium text-gray-900 mb-4">MTTR Trend (Last 5 Hours)</h3>
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={timeSeriesData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis 
                  dataKey="timestamp" 
                  tickFormatter={(value) => new Date(value).toLocaleTimeString()}
                />
                <YAxis />
                <Tooltip />
                <Legend />
                <Line 
                  type="monotone" 
                  dataKey="mttr" 
                  stroke="#0088FE" 
                  name="MTTR (minutes)"
                  strokeWidth={2}
                />
                <Line 
                  type="monotone" 
                  dataKey={15} 
                  stroke="#FF6B6B" 
                  name="Target MTTR"
                  strokeDasharray="5 5"
                  strokeWidth={1}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>

          {/* Incident Volume */}
          <div className="bg-white rounded-lg shadow p-6">
            <h3 className="text-lg font-medium text-gray-900 mb-4">Incident Volume</h3>
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={timeSeriesData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis 
                  dataKey="timestamp"
                  tickFormatter={(value) => new Date(value).toLocaleTimeString()}
                />
                <YAxis />
                <Tooltip />
                <Legend />
                <Bar dataKey="incidents" name="Incidents" fill="#00C49F" />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* RCA Accuracy */}
          <div className="bg-white rounded-lg shadow p-6">
            <h3 className="text-lg font-medium text-gray-900 mb-4">RCA Accuracy</h3>
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={timeSeriesData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis 
                  dataKey="timestamp"
                  tickFormatter={(value) => new Date(value).toLocaleTimeString()}
                />
                <YAxis tickFormatter={(value) => `${(value * 100).toFixed(0)}%`} />
                <Tooltip formatter={(value) => [`${(Number(value) * 100).toFixed(1)}%`, 'Accuracy']} />
                <Legend />
                <Line 
                  type="monotone" 
                  dataKey="accuracy" 
                  stroke="#FFBB28" 
                  name="RCA Accuracy"
                  strokeWidth={2}
                />
                <Line 
                  type="monotone" 
                  dataKey={0.85} 
                  stroke="#FF6B6B" 
                  name="Target Accuracy"
                  strokeDasharray="5 5"
                  strokeWidth={1}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>

          {/* Incident Severity Distribution */}
          <div className="bg-white rounded-lg shadow p-6">
            <h3 className="text-lg font-medium text-gray-900 mb-4">Incident Severity Distribution</h3>
            <ResponsiveContainer width="100%" height={300}>
              <PieChart>
                <Pie
                  data={[
                    { name: 'Critical', value: 2 },
                    { name: 'High', value: 5 },
                    { name: 'Medium', value: 8 },
                    { name: 'Low', value: 12 }
                  ]}
                  cx="50%"
                  cy="50%"
                  labelLine={false}
                  label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}
                  outerRadius={80}
                  fill="#8884d8"
                  dataKey="value"
                >
                  {[
                    { name: 'Critical', value: 2 },
                    { name: 'High', value: 5 },
                    { name: 'Medium', value: 8 },
                    { name: 'Low', value: 12 }
                  ].map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip formatter={(value) => [value, 'Count']} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Platform Health Status */}
        <div className="mt-8 bg-white rounded-lg shadow p-6">
          <h3 className="text-lg font-medium text-gray-900 mb-4">Platform Health Status</h3>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="text-center p-4 bg-green-50 rounded-lg">
              <div className="text-2xl font-bold text-green-600">✓</div>
              <p className="text-sm font-medium text-green-800 mt-2">Correlator</p>
              <p className="text-xs text-green-600">Healthy</p>
            </div>
            <div className="text-center p-4 bg-green-50 rounded-lg">
              <div className="text-2xl font-bold text-green-600">✓</div>
              <p className="text-sm font-medium text-green-800 mt-2">Neo4j</p>
              <p className="text-xs text-green-600">Connected</p>
            </div>
            <div className="text-center p-4 bg-green-50 rounded-lg">
              <div className="text-2xl font-bold text-green-600">✓</div>
              <p className="text-sm font-medium text-green-800 mt-2">Tetragon</p>
              <p className="text-xs text-green-600">Streaming</p>
            </div>
            <div className="text-center p-4 bg-green-50 rounded-lg">
              <div className="text-2xl font-bold text-green-600">✓</div>
              <p className="text-sm font-medium text-green-800 mt-2">Remediation</p>
              <p className="text-xs text-green-600">Active</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}