import { useState } from 'react';
import { ChevronDown, ChevronRight, Terminal } from 'lucide-react';
import type { AgentStepLog } from '../types/workflow';

type AgentTraceLogProps = {
  logs: AgentStepLog[];
  defaultExpanded?: boolean;
  title?: string;
};

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString('en-US', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function AgentTraceLog({
  logs,
  defaultExpanded = false,
  title = 'Agent Decision Log',
}: AgentTraceLogProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left hover:bg-slate-50/80 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 rounded-lg"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Terminal className="h-4 w-4 text-slate-500 shrink-0" />
          <span className="text-sm font-semibold text-slate-900 truncate">
            {title}
          </span>
          <span className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap shrink-0">
            · {logs.length} {logs.length === 1 ? 'event' : 'events'}
          </span>
        </div>
        {expanded ? (
          <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" />
        ) : (
          <ChevronRight className="h-4 w-4 text-slate-500 shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="border-t border-slate-200">
          {logs.length === 0 ? (
            <p className="px-5 py-4 text-sm text-slate-500">
              Waiting for the first agent tool call...
            </p>
          ) : (
            <ol className="divide-y divide-slate-100">
              {logs.map((entry, idx) => (
                <li
                  key={`${entry.timestamp}-${idx}`}
                  className="grid grid-cols-1 gap-1.5 px-5 py-3 text-sm sm:grid-cols-[80px_1fr]"
                >
                  <time
                    dateTime={entry.timestamp}
                    className="font-mono text-xs text-slate-400 tabular-nums pt-0.5"
                  >
                    {formatTime(entry.timestamp)}
                  </time>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="font-medium text-slate-900">
                        {entry.step}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        /
                      </span>
                      <span className="font-mono text-xs text-blue-700">
                        {entry.tool}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-slate-600">
                      {entry.message}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
