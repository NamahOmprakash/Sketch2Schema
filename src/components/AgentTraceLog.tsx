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
    <section className="rounded-[2px] border border-white/[0.08] bg-[#0D1115]">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left hover:bg-white/[0.03] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#78E3F5]"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Terminal className="h-4 w-4 text-[#78E3F5] shrink-0" />
          <span className="text-sm font-semibold text-[#E9EEEF] truncate">
            {title}
          </span>
          <span className="text-xs text-[#8896A0] font-mono tabular-nums whitespace-nowrap shrink-0">
            · {logs.length} {logs.length === 1 ? 'event' : 'events'}
          </span>
        </div>
        {expanded ? (
          <ChevronDown className="h-4 w-4 text-[#8896A0] shrink-0" />
        ) : (
          <ChevronRight className="h-4 w-4 text-[#8896A0] shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="border-t border-white/[0.08]">
          {logs.length === 0 ? (
            <p className="px-5 py-4 text-sm text-[#8896A0]">
              Waiting for the first agent tool call...
            </p>
          ) : (
            <ol className="divide-y divide-white/[0.06]">
              {logs.map((entry, idx) => (
                <li
                  key={`${entry.timestamp}-${idx}`}
                  className="grid grid-cols-1 gap-1.5 px-5 py-3 text-sm sm:grid-cols-[84px_1fr]"
                >
                  <time
                    dateTime={entry.timestamp}
                    className="font-mono text-xs text-[#5E6E78] tabular-nums pt-0.5"
                  >
                    {formatTime(entry.timestamp)}
                  </time>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="font-medium text-[#E9EEEF]">
                        {entry.step}
                      </span>
                      <span aria-hidden="true" className="text-white/20">
                        /
                      </span>
                      <span className="font-mono text-xs text-[#78E3F5]">
                        {entry.tool}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-[#8896A0]">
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
