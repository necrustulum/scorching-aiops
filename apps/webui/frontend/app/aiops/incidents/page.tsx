"use client";
import { useEffect, useState } from "react";

export default function IncidentsPage() {
  const [incidents, setIncidents] = useState<any[]>([]);

  useEffect(() => {
    fetch("/api/incidents").then(r => r.json()).then(setIncidents);
  }, []);

  return (
    <div>
      <h1>Инциденты</h1>
      <table>
        <thead><tr><th>ID</th><th>Сервис</th><th>Серьезность</th></tr></thead>
        <tbody>
          {incidents.map(i => <tr key={i.id}>
            <td>{i.id}</td><td>{i.service}</td><td>{i.severity}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
  );
}