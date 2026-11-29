import { Check, Loader2 } from 'lucide-react';
import type { AgentStepLog, PipelineStageId } from '../types/workflow';
import { AgentTraceLog } from './AgentTraceLog';

type Step2ProgressProps = {
  activeStage: PipelineStageId;
  phaseLabel: string;
  logs: AgentStepLog[];
  diagramName?: string;
};

const PIPELINE_STAGES: {
  id: PipelineStageId;
  label: string;
  description: string;
}[] = [
  {
    id: 'extracting',
    label: 'Extracting ER Model',
    description: 'Detecting entities, attributes, keys, and relationships',
  },
  {
    id: 'validating',
    label: 'Validating',
    description: 'Checking graph structure and primary key integrity',
  },
  {
    id: 'ambiguities',
    label: 'Checking Ambiguities',
    description: 'Flagging unclear cardinalities or missing keys',
  },
  {
    id: 'compiling',
    label: 'Compiling SQL',
    description: 'Generating deterministic PostgreSQL DDL statements',
  },
  {
    id: 'executing',
    label: 'Executing & Verifying',
    description: 'Running DDL, constraint tests, and self-repair checks',
  },
];

export function Step2Progress({
  activeStage,
  phaseLabel,
  logs,
  diagramName,
}: Step2ProgressProps) {
  const activeIndex = PIPELINE_STAGES.findIndex((s) => s.id === activeStage);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              {phaseLabel}
            </h1>
            {diagramName && (
              <span className="font-mono text-xs text-slate-500 truncate max-w-xs">
                {diagramName}
              </span>
            )}
          </div>
          <p className="text-sm text-slate-600">
            The agent pipeline is inspecting your sketch and running deterministic validation tools.
          </p>

          {/* Indeterminate subtle progress rail */}
          <div
            aria-hidden="true"
            className="relative mt-4 h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
          >
            <div className="animate-subtle-progress h-full w-1/3 rounded-full bg-blue-600" />
          </div>
        </div>

        {/* 5-Stage Pipeline Steps */}
        <ol className="grid grid-cols-1 gap-3 sm:grid-cols-5">
          {PIPELINE_STAGES.map((stage, index) => {
            const isCompleted = index < activeIndex;
            const isActive = index === activeIndex;

            return (
              <li
                key={stage.id}
                aria-current={isActive ? 'step' : undefined}
                className={`rounded-lg border p-3.5 transition-colors ${
                  isActive
                    ? 'border-blue-600 bg-blue-50/50'
                    : isCompleted
                    ? 'border-emerald-200 bg-emerald-50/40'
                    : 'border-slate-200 bg-slate-50/60'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full shrink-0 text-[11px] font-mono tabular-nums ${
                      isActive
                        ? 'bg-blue-600 text-white'
                        : isCompleted
                        ? 'bg-emerald-600 text-white'
                        : 'border border-slate-300 bg-white text-slate-500'
                    }`}
                  >
                    {isActive ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : isCompleted ? (
                      <Check className="h-3 w-3" strokeWidth={3} />
                    ) : (
                      index + 1
                    )}
                  </span>
                  <span
                    className={`text-xs font-semibold leading-tight ${
                      isActive
                        ? 'text-blue-950'
                        : isCompleted
                        ? 'text-emerald-950'
                        : 'text-slate-500'
                    }`}
                  >
                    {stage.label}
                  </span>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-slate-600">
                  {stage.description}
                </p>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Live Collapsible Agent Decision Log */}
      <AgentTraceLog
        logs={logs}
        defaultExpanded={true}
        title="Live Agent Decision Log"
      />
    </div>
  );
}
