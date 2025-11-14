import React, { useEffect, useState } from 'react';
import axios from 'axios';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';

type MttrPoint = {
  date: string;
  mttr: number;
};

type Incident = {
  id: string;
  title: string;
  mttr_seconds: number;
  status: string;
  root_cause: string;
};

export default function Home() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [mttrData, setMttrData] = useState<MttrPoint[]>([]);

  useEffect(() => {
    axios.get<Incident[]>('/api/incidents').then((res) => setIncidents(res.data));

    // Mock MTTR trend
    setMttrData([
      { date: '2024-01-01', mttr: 900 },
      { date: '2024-01-02', mttr: 420 },
      { date: '2024-01-03', mttr: 180 },
    ]);
  }, []);

  return (
    <div style={{ padding: '2rem' }}>
      <h1>AIOps Platform</h1>

      <h2>Временная шкала инцидентов</h2>
      <LineChart width={800} height={300} data={mttrData}>
        <CartesianGrid strokeDasharray="3 3" />
        <XAxis dataKey="date" />
        <YAxis />
        <Tooltip />
        <Legend />
        <Line
          type="monotone"
          dataKey="mttr"
          stroke="#8884d8"
          name="MTTR (секунды)"
        />
      </LineChart>

      <h2>Инциденты</h2>
      <ul>
        {incidents.map((inc) => (
          <li key={inc.id}>
            <strong>{inc.title}</strong> - MTTR: {inc.mttr_seconds}s
            <br />
            Статус: {inc.status}
            <br />
            Коренная причина: {inc.root_cause}
          </li>
        ))}
      </ul>
    </div>
  );
}
