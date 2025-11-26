// apps/webui/frontend/components/AgentTimeline.tsx
import React from "react";

export type AgentAuditEntry = {
  timestamp: string;
  incident_id: string;
  step: string;
  status: string;
  details: string;
};

type Props = {
  items: AgentAuditEntry[];
};

export const AgentTimeline: React.FC<Props> = ({ items }) => {
  if (!items.length) {
    return (
      <div className="text-sm text-gray-500">
        Agent Timeline: нет записей (агент ещё не запускался).
      </div>
    );
  }

  return (
    <div className="mt-4">
      <h3 className="text-sm font-semibold mb-2">Agent Timeline</h3>
      <div className="border rounded bg-gray-50 max-h-64 overflow-auto text-sm">
        <table className="min-w-full text-left">
          <thead className="bg-gray-100 sticky top-0">
            <tr>
              <th className="px-2 py-1 w-40">Время</th>
              <th className="px-2 py-1 w-32">Шаг</th>
              <th className="px-2 py-1 w-24">Статус</th>
              <th className="px-2 py-1">Детали</th>
            </tr>
          </thead>
          <tbody>
            {items.map((e, idx) => (
              <tr key={idx} className="border-t">
                <td className="px-2 py-1 text-xs text-gray-500">
                  {e.timestamp}
                </td>
                <td className="px-2 py-1">{e.step}</td>
                <td
                  className={`px-2 py-1 ${
                    e.status === "ok" ? "text-green-600" : "text-red-600"
                  }`}
                >
                  {e.status}
                </td>
                <td className="px-2 py-1">{e.details}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
