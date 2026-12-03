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
        className="rounded-[2px] border border-red-500/35 bg-[#0D1115] p-6 sm:p-8 space-y-5"
      >
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-[2px] border border-red-500/35 bg-red-500/10 text-red-400 shrink-0">
            <AlertOctagon className="h-5 w-5" />
          </div>
          <div className="space-y-1.5 min-w-0">
            <h1 className="text-xl font-bold tracking-tight text-[#E9EEEF]">
              Workflow Could Not Complete
            </h1>
            <p className="text-sm leading-relaxed text-[#B6C2CA]">{message}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-white/[0.08]">
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-2 rounded-[2px] bg-[#78E3F5] px-4 py-2.5 font-mono text-xs font-semibold text-[#080A0C] hover:bg-[#9BEBF8] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0D1115]"
          >
            <RefreshCw className="h-4 w-4" />
            <span>Retry Analysis</span>
          </button>
          <button
            type="button"
            onClick={onStartOver}
            className="inline-flex items-center gap-2 rounded-[2px] border border-white/[0.16] bg-[#12181F] px-4 py-2.5 font-mono text-xs font-medium text-[#E9EEEF] hover:border-[#78E3F5]/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5]"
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
