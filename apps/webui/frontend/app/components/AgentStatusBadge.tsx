// apps/webui/frontend/app/components/AgentStatusBadge.tsx
import React from 'react';

export type AgentStatus =
  | 'not_run'
  | 'planned'
  | 'attempted'
  | 'resolved'
  | 'failed';

const labelMap: Record<AgentStatus, string> = {
  not_run: 'Not run',
  planned: 'Planned',
  attempted: 'Attempted',
  resolved: 'Resolved by agent',
  failed: 'Failed',
};

const classMap: Record<AgentStatus, string> = {
  not_run: 'bg-zinc-500/15 text-zinc-200 border border-zinc-500/40',
  planned: 'bg-blue-500/15 text-blue-200 border border-blue-500/40',
  attempted: 'bg-amber-500/15 text-amber-200 border border-amber-500/40',
  resolved: 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/40',
  failed: 'bg-red-500/15 text-red-200 border border-red-500/40',
};

type Props = {
  status: AgentStatus;
};

export const AgentStatusBadge: React.FC<Props> = ({ status }) => (
  <span
    className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium ${classMap[status]}`}
  >
    {labelMap[status]}
  </span>
);
