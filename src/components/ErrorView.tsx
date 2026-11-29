import { AlertOctagon, RefreshCw, RotateCcw } from 'lucide-react';
import type { AgentStepLog } from '../types/workflow';
import { AgentTraceLog } from './AgentTraceLog';

type ErrorViewProps = {
  message: string;
  logs: AgentStepLog[];
  onRetry: () => void;
  onStartOver: () => void;
};

export function ErrorView({
  message,
  logs,
  onRetry,
  onStartOver,
}: ErrorViewProps) {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div
        role="alert"
        className="rounded-xl border border-red-200 bg-white p-6 sm:p-8 space-y-5"
      >
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-50 text-red-600 shrink-0">
            <AlertOctagon className="h-5 w-5" />
          </div>
          <div className="space-y-1.5 min-w-0">
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              Workflow Could Not Complete
            </h1>
            <p className="text-sm leading-relaxed text-slate-700">{message}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            <RefreshCw className="h-4 w-4" />
            <span>Retry Analysis</span>
          </button>
          <button
            type="button"
            onClick={onStartOver}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Upload Different Diagram</span>
          </button>
        </div>
      </div>

      <AgentTraceLog
        logs={logs}
        defaultExpanded={true}
        title="Agent Failure Log"
      />
    </div>
  );
}
