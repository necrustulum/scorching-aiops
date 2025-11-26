// apps/webui/frontend/components/AgentStatusBadge.tsx
import React from "react";
import type { AgentAuditEntry } from "./AgentTimeline";

export type AgentStatus =
  | "not_run"
  | "planned"
  | "attempted"
  | "resolved"
  | "failed";

export function deriveAgentStatus(audit: AgentAuditEntry[]): AgentStatus {
  if (!audit.length) return "not_run";
  const last = audit[audit.length - 1];

  if (last.step === "verify" && last.status === "ok") return "resolved";
  if (last.step === "verify" && last.status === "error") return "failed";
  if (last.step === "plan" && last.status === "ok") return "planned";
  return "attempted";
}

const labelMap: Record<AgentStatus, string> = {
  not_run: "Not run",
  planned: "Planned",
  attempted: "Attempted",
  resolved: "Resolved by agent",
  failed: "Failed",
};

const classMap: Record<AgentStatus, string> = {
  not_run: "bg-gray-100 text-gray-700",
  planned: "bg-blue-100 text-blue-800",
  attempted: "bg-yellow-100 text-yellow-800",
  resolved: "bg-green-100 text-green-800",
  failed: "bg-red-100 text-red-800",
};

type Props = {
  status: AgentStatus;
};

export const AgentStatusBadge: React.FC<Props> = ({ status }) => (
  <span
    className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${classMap[status]}`}
  >
    {labelMap[status]}
  </span>
);
