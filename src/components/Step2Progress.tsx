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
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="rounded-[2px] border border-white/[0.08] bg-[#0D1115] p-6 sm:p-8 space-y-6">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-[#E9EEEF]">
              {phaseLabel}
            </h1>
            {diagramName && (
              <span className="font-mono text-xs text-[#78E3F5] truncate max-w-xs">
                {diagramName}
              </span>
            )}
          </div>
          <p className="text-sm text-[#8896A0]">
            The agent pipeline is inspecting your sketch and running deterministic validation tools.
          </p>

          {/* Indeterminate glacial cyan progress rail */}
          <div
            aria-hidden="true"
            className="relative mt-4 h-0.5 w-full overflow-hidden bg-white/[0.08]"
          >
            <div className="animate-subtle-progress h-full w-1/3 bg-[#78E3F5]" />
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
                className={`rounded-[2px] border p-3.5 transition-colors ${
                  isActive
                    ? 'border-[#78E3F5]/60 bg-[#78E3F5]/[0.07]'
                    : isCompleted
                    ? 'border-emerald-500/30 bg-emerald-500/[0.05]'
                    : 'border-white/[0.07] bg-[#0A0D10]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-[2px] shrink-0 text-[11px] font-mono tabular-nums ${
                      isActive
                        ? 'bg-[#78E3F5] text-[#080A0C]'
                        : isCompleted
                        ? 'bg-emerald-500/20 text-emerald-400'
                        : 'border border-white/15 bg-[#0D1115] text-[#8896A0]'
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
                        ? 'text-[#E9EEEF]'
                        : isCompleted
                        ? 'text-emerald-300'
                        : 'text-[#5E6E78]'
                    }`}
                  >
                    {stage.label}
                  </span>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-[#8896A0]">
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
