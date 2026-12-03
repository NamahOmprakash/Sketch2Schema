import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  KeyRound,
  Loader2,
  Pencil,
  Play,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import type { ERModelPayload } from '../types/saas';
import type { NeedsApprovalResponse } from '../types/workflow';
import { analyzeSqlSafety } from '../utils/sqlHelpers';
import { AgentTraceLog } from './AgentTraceLog';
import { SqlCodeBlock } from './SqlCodeBlock';

type Step4ApprovalProps = {
  data: NeedsApprovalResponse;
  onApprove: () => void;
  onCancel: () => void;
  onRecompileErModel?: (erModel: ERModelPayload) => Promise<void>;
};

export function Step4Approval({
  data,
  onApprove,
  onCancel,
  onRecompileErModel,
}: Step4ApprovalProps) {
  const safety = analyzeSqlSafety(data.sql_preview, data.mode, data.warnings);
  const [editingEr, setEditingEr] = useState(false);
  const [draftModel, setDraftModel] = useState<ERModelPayload | null>(data.er_model ?? null);
  const [recompiling, setRecompiling] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const canEditEr = Boolean(data.er_model && data.project_id && onRecompileErModel);

  const handleToggleEdit = () => {
    if (!editingEr && data.er_model) {
      setDraftModel(JSON.parse(JSON.stringify(data.er_model)) as ERModelPayload);
      setEditError(null);
    }
    setEditingEr((prev) => !prev);
  };

  const handleSaveRecompile = async () => {
    if (!draftModel || !onRecompileErModel) return;
    setRecompiling(true);
    setEditError(null);
    try {
      await onRecompileErModel(draftModel);
      setEditingEr(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to recompile SQL preview.');
    } finally {
      setRecompiling(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-white/[0.08] pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1.5 min-w-0">
          <p className="font-mono text-xs tracking-[0.12em] text-[#78E3F5]">
            Mandatory Pre-Execution Review
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-[#E9EEEF] sm:text-3xl">
            SQL Preview &amp; Approval Gate
          </h1>
          <p className="text-sm text-[#8896A0]">
            Review the extracted ER summary and compiled{' '}
            {data.mode === 'update' ? 'migration statements' : 'PostgreSQL DDL'} for schema{' '}
            <span className="font-mono font-medium text-[#E9EEEF]">
              {data.target_schema}
            </span>{' '}
            before executing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 rounded-[2px] border border-white/[0.16] bg-[#0D1115] px-4 py-2.5 font-mono text-xs font-medium text-[#E9EEEF] hover:border-white/35 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Cancel / Start Over</span>
          </button>
          <button
            type="button"
            onClick={onApprove}
            className="inline-flex items-center gap-2 rounded-[2px] bg-[#78E3F5] px-5 py-2.5 font-mono text-xs font-semibold text-[#080A0C] hover:bg-[#9BEBF8] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5] focus-visible:ring-offset-2 focus-visible:ring-offset-[#080A0C]"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>Approve &amp; Execute in PostgreSQL</span>
          </button>
        </div>
      </div>

      {/* Prominent Safety Warning Banner for Update Mode or Destructive SQL */}
      {safety.level !== 'none' && (
        <div
          role="alert"
          data-testid="sql-safety-banner"
          className={`rounded-[2px] border p-4 sm:p-5 ${
            safety.level === 'danger'
              ? 'border-red-500/40 bg-red-950/35 text-red-100'
              : 'border-amber-500/40 bg-amber-950/30 text-amber-100'
          }`}
        >
          <div className="flex items-start gap-3">
            {safety.level === 'danger' ? (
              <ShieldAlert className="mt-0.5 h-5 w-5 text-red-400 shrink-0" />
            ) : (
              <AlertTriangle className="mt-0.5 h-5 w-5 text-amber-400 shrink-0" />
            )}
            <div className="space-y-1.5 min-w-0">
              <h2 className="text-sm font-semibold">
                {safety.level === 'danger'
                  ? 'Destructive SQL Operations Detected — Review Carefully Before Executing'
                  : 'Schema Update Warning — Modifying an Existing PostgreSQL Schema'}
              </h2>
              <ul className="list-disc pl-4 space-y-1 text-xs leading-relaxed opacity-90">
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
        <aside className="lg:col-span-5 rounded-[2px] border border-white/[0.08] bg-[#0D1115] divide-y divide-white/[0.08]">
          <div className="p-5 flex items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-[#E9EEEF]">
                Extracted ER Model
              </h2>
              <p className="text-xs text-[#8896A0] font-mono tabular-nums">
                {data.er_summary.entities.length} entities ·{' '}
                {data.er_summary.relationships.length} relationships ·{' '}
                {data.mode === 'update' ? 'Update mode' : 'Create mode'}
              </p>
            </div>
            {canEditEr && (
              <button
                type="button"
                onClick={handleToggleEdit}
                className="inline-flex items-center gap-1 rounded-[2px] border border-white/[0.14] bg-[#080A0C] px-2.5 py-1 font-mono text-[11px] text-[#78E3F5] hover:border-[#78E3F5]/60 shrink-0"
              >
                <Pencil className="h-3 w-3" />
                <span>{editingEr ? 'Cancel' : 'Edit ER'}</span>
              </button>
            )}
          </div>

          {editingEr && draftModel && (
            <div className="p-5 space-y-4 bg-[#080A0C]/70">
              {editError && (
                <p className="text-xs text-red-400 font-mono">{editError}</p>
              )}
              <div className="space-y-3">
                <h3 className="font-mono text-[11px] uppercase tracking-wider text-[#78E3F5]">
                  Adjust Relationship Cardinalities &amp; Entities
                </h3>
                {draftModel.entities.map((ent, eIdx) => (
                  <div key={eIdx} className="rounded-[2px] border border-white/[0.08] bg-[#0D1115] p-3 space-y-2">
                    <input
                      type="text"
                      value={ent.name}
                      onChange={(e) => {
                        const next = [...draftModel.entities];
                        next[eIdx] = { ...ent, name: e.target.value };
                        setDraftModel({ ...draftModel, entities: next });
                      }}
                      className="w-full rounded-[2px] border border-white/[0.12] bg-[#080A0C] px-2.5 py-1 font-mono text-xs font-semibold text-[#E9EEEF]"
                    />
                    <div className="space-y-1">
                      {ent.attributes.map((attr, aIdx) => (
                        <div key={aIdx} className="flex items-center gap-1.5 text-[11px] font-mono">
                          <input
                            type="text"
                            value={attr.name}
                            onChange={(e) => {
                              const nextEnts = [...draftModel.entities];
                              const nextAttrs = [...ent.attributes];
                              nextAttrs[aIdx] = { ...attr, name: e.target.value };
                              nextEnts[eIdx] = { ...ent, attributes: nextAttrs };
                              setDraftModel({ ...draftModel, entities: nextEnts });
                            }}
                            className="flex-1 min-w-0 rounded-[2px] border border-white/[0.1] bg-[#080A0C] px-2 py-1 text-[#E9EEEF]"
                          />
                          <input
                            type="text"
                            value={attr.type}
                            onChange={(e) => {
                              const nextEnts = [...draftModel.entities];
                              const nextAttrs = [...ent.attributes];
                              nextAttrs[aIdx] = { ...attr, type: e.target.value };
                              nextEnts[eIdx] = { ...ent, attributes: nextAttrs };
                              setDraftModel({ ...draftModel, entities: nextEnts });
                            }}
                            className="w-24 rounded-[2px] border border-white/[0.1] bg-[#080A0C] px-2 py-1 text-[#78E3F5]"
                          />
                          <label className="flex items-center gap-1 text-[#8896A0]">
                            <input
                              type="checkbox"
                              checked={attr.primary_key}
                              onChange={(e) => {
                                const nextEnts = [...draftModel.entities];
                                const nextAttrs = [...ent.attributes];
                                nextAttrs[aIdx] = {
                                  ...attr,
                                  primary_key: e.target.checked,
                                  nullable: e.target.checked ? false : attr.nullable,
                                };
                                nextEnts[eIdx] = { ...ent, attributes: nextAttrs };
                                setDraftModel({ ...draftModel, entities: nextEnts });
                              }}
                              className="accent-[#78E3F5]"
                            />
                            PK
                          </label>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}

                {draftModel.relationships.map((rel, rIdx) => (
                  <div key={rIdx} className="flex items-center justify-between gap-2 rounded-[2px] border border-white/[0.08] bg-[#0D1115] px-3 py-2 font-mono text-xs">
                    <span className="truncate text-[#E9EEEF]">
                      {rel.entity_a} &rarr; {rel.entity_b}
                    </span>
                    <select
                      value={rel.cardinality}
                      onChange={(e) => {
                        const nextRels = [...draftModel.relationships];
                        nextRels[rIdx] = {
                          ...rel,
                          cardinality: e.target.value as typeof rel.cardinality,
                        };
                        setDraftModel({ ...draftModel, relationships: nextRels });
                      }}
                      className="rounded-[2px] border border-white/[0.12] bg-[#080A0C] px-2 py-1 text-xs text-[#78E3F5]"
                    >
                      <option value="1:1">1:1</option>
                      <option value="1:N">1:N</option>
                      <option value="N:1">N:1</option>
                      <option value="M:N">M:N</option>
                    </select>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={handleSaveRecompile}
                disabled={recompiling}
                className="flex w-full items-center justify-center gap-2 rounded-[2px] bg-[#78E3F5] px-3 py-2 font-mono text-xs font-semibold text-[#080A0C] hover:bg-[#9BEBF8] disabled:opacity-60"
              >
                {recompiling && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Save &amp; Recompile SQL Preview</span>
              </button>
            </div>
          )}

          {/* Entities List */}
          <div className="p-5 space-y-4">
            <h3 className="text-xs font-semibold text-[#8896A0]">
              Entities &amp; Primary Keys
            </h3>
            <ul className="divide-y divide-white/[0.06]">
              {data.er_summary.entities.map((entity) => (
                <li key={entity.name} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-semibold text-[#E9EEEF]">
                      {entity.name}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-xs text-[#78E3F5] whitespace-nowrap shrink-0">
                      <KeyRound className="h-3 w-3" />
                      <span>PK: {entity.primary_key}</span>
                    </span>
                  </div>
                  <p className="font-mono text-xs leading-relaxed text-[#8896A0]">
                    {entity.attributes.join(' · ')}
                  </p>
                </li>
              ))}
            </ul>
          </div>

          {/* Relationships List */}
          <div className="p-5 space-y-3">
            <h3 className="text-xs font-semibold text-[#8896A0]">
              Relationships &amp; Cardinalities
            </h3>
            {data.er_summary.relationships.length === 0 ? (
              <p className="text-xs text-[#8896A0]">No foreign key relationships detected.</p>
            ) : (
              <ul className="divide-y divide-white/[0.06]">
                {data.er_summary.relationships.map((rel, idx) => (
                  <li
                    key={`${rel.from}-${rel.to}-${idx}`}
                    className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0 text-xs"
                  >
                    <div className="flex items-center gap-2 font-mono text-[#E9EEEF] min-w-0">
                      <span className="truncate">{rel.from}</span>
                      <ArrowRight className="h-3.5 w-3.5 text-[#5E6E78] shrink-0" />
                      <span className="truncate">{rel.to}</span>
                    </div>
                    <span className="font-mono font-semibold text-[#78E3F5] tabular-nums whitespace-nowrap shrink-0">
                      {rel.cardinality}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>

        {/* Right: Syntax-Highlighted SQL Preview */}
        <section className="lg:col-span-7">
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
