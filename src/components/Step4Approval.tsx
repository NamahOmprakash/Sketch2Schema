import {
  AlertTriangle,
  ArrowRight,
  KeyRound,
  Play,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import type { NeedsApprovalResponse } from '../types/workflow';
import { analyzeSqlSafety } from '../utils/sqlHelpers';
import { AgentTraceLog } from './AgentTraceLog';
import { SqlCodeBlock } from './SqlCodeBlock';

type Step4ApprovalProps = {
  data: NeedsApprovalResponse;
  onApprove: () => void;
  onCancel: () => void;
};

export function Step4Approval({ data, onApprove, onCancel }: Step4ApprovalProps) {
  const safety = analyzeSqlSafety(data.sql_preview, data.mode, data.warnings);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            SQL Preview &amp; Approval Gate
          </h1>
          <p className="text-sm text-slate-600">
            Review the extracted ER summary and compiled{' '}
            {data.mode === 'update' ? 'migration statements' : 'PostgreSQL DDL'} for schema{' '}
            <span className="font-mono font-medium text-slate-900">
              {data.target_schema}
            </span>{' '}
            before executing.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Cancel / Start Over</span>
          </button>
          <button
            type="button"
            onClick={onApprove}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            <Play className="h-4 w-4 fill-current" />
            <span>Approve &amp; Execute in PostgreSQL</span>
          </button>
        </div>
      </div>

      {/* Prominent Safety Warning Banner for Update Mode or Destructive SQL */}
      {safety.level !== 'none' && (
        <div
          role="alert"
          data-testid="sql-safety-banner"
          className={`rounded-xl border p-4 sm:p-5 ${
            safety.level === 'danger'
              ? 'border-red-300 bg-red-50 text-red-950'
              : 'border-amber-300 bg-amber-50 text-amber-950'
          }`}
        >
          <div className="flex items-start gap-3">
            {safety.level === 'danger' ? (
              <ShieldAlert className="mt-0.5 h-5 w-5 text-red-600 shrink-0" />
            ) : (
              <AlertTriangle className="mt-0.5 h-5 w-5 text-amber-600 shrink-0" />
            )}
            <div className="space-y-1.5 min-w-0">
              <h2 className="text-sm font-semibold">
                {safety.level === 'danger'
                  ? 'Destructive SQL Operations Detected — Review Carefully Before Executing'
                  : 'Schema Update Warning — Modifying an Existing PostgreSQL Schema'}
              </h2>
              <ul className="list-disc pl-4 space-y-1 text-xs leading-relaxed">
                {safety.reasons.map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Split Layout: Left Extracted ER Summary, Right SQL Preview */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left: Structured ER Summary */}
        <aside className="lg:col-span-5 rounded-xl border border-slate-200 bg-white divide-y divide-slate-200">
          <div className="p-5 space-y-1">
            <h2 className="text-base font-semibold text-slate-900">
              Extracted ER Model
            </h2>
            <p className="text-xs text-slate-500 font-mono tabular-nums">
              {data.er_summary.entities.length} entities ·{' '}
              {data.er_summary.relationships.length} relationships ·{' '}
              {data.mode === 'update' ? 'Update mode' : 'Create mode'}
            </p>
          </div>

          {/* Entities List */}
          <div className="p-5 space-y-4">
            <h3 className="text-xs font-semibold text-slate-500">
              Entities &amp; Primary Keys
            </h3>
            <ul className="divide-y divide-slate-100">
              {data.er_summary.entities.map((entity) => (
                <li key={entity.name} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-semibold text-slate-900">
                      {entity.name}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-xs text-blue-700 whitespace-nowrap shrink-0">
                      <KeyRound className="h-3 w-3" />
                      <span>PK: {entity.primary_key}</span>
                    </span>
                  </div>
                  <p className="font-mono text-xs leading-relaxed text-slate-500">
                    {entity.attributes.join(' · ')}
                  </p>
                </li>
              ))}
            </ul>
          </div>

          {/* Relationships List */}
          <div className="p-5 space-y-3">
            <h3 className="text-xs font-semibold text-slate-500">
              Relationships &amp; Cardinalities
            </h3>
            {data.er_summary.relationships.length === 0 ? (
              <p className="text-xs text-slate-500">No foreign key relationships detected.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.er_summary.relationships.map((rel, idx) => (
                  <li
                    key={`${rel.from}-${rel.to}-${idx}`}
                    className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0 text-xs"
                  >
                    <div className="flex items-center gap-2 font-mono text-slate-800 min-w-0">
                      <span className="truncate">{rel.from}</span>
                      <ArrowRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{rel.to}</span>
                    </div>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap shrink-0">
                      {rel.cardinality}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>

        {/* Right: Syntax-Highlighted SQL Preview */}
        <section className="lg:col-span-7 space-y-4">
          <SqlCodeBlock
            sql={data.sql_preview}
            label={
              data.mode === 'update'
                ? `${data.target_schema} · Migration SQL Preview`
                : `${data.target_schema} · CREATE DDL Preview`
            }
          />
        </section>
      </div>

      <AgentTraceLog logs={data.logs} defaultExpanded={false} />
    </div>
  );
}
