import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  PlusCircle,
  UserCheck,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { CompletedResponse } from '../types/workflow';
import { buildSqlFilename } from '../utils/sqlHelpers';
import { AgentTraceLog } from './AgentTraceLog';
import { SqlCodeBlock } from './SqlCodeBlock';

type Step5ResultsProps = {
  data: CompletedResponse;
  onRunAnother: () => void;
};

export function Step5Results({ data, onRunAnother }: Step5ResultsProps) {
  const [selectedTableIndex, setSelectedTableIndex] = useState(0);
  const [showFinalSql, setShowFinalSql] = useState(false);
  const [copiedUri, setCopiedUri] = useState(false);

  const scorecardItems = [
    {
      id: 'valid_inserts',
      label: 'Valid inserts passed',
      description: 'Sample domain records committed cleanly',
      passed: data.verification.valid_inserts,
    },
    {
      id: 'duplicate_pk_blocked',
      label: 'Duplicate Primary Key blocked',
      description: 'UNIQUE / PK violation rejected by Postgres',
      passed: data.verification.duplicate_pk_blocked,
    },
    {
      id: 'bad_fk_blocked',
      label: 'Invalid Foreign Key blocked',
      description: 'Orphaned foreign reference rejected',
      passed: data.verification.bad_fk_blocked,
    },
    {
      id: 'null_pk_blocked',
      label: 'Null Primary Key blocked',
      description: 'NOT NULL primary key invariant enforced',
      passed: data.verification.null_pk_blocked,
    },
  ];

  const passedCount = scorecardItems.filter((item) => item.passed).length;
  const activeTable = data.tables[selectedTableIndex] ?? data.tables[0];

  const handleDownloadSql = () => {
    const blob = new Blob([data.sql_final], {
      type: 'application/sql;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = buildSqlFilename(data.target_schema);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleCopyConnectionSnippet = async () => {
    if (!data.created_role) return;
    try {
      await navigator.clipboard.writeText(data.created_role.connection_snippet);
      setCopiedUri(true);
      window.setTimeout(() => setCopiedUri(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <div className="space-y-8">
      {/* Header & Export Actions */}
      <div className="flex flex-col gap-4 border-b border-white/[0.08] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-emerald-400 font-mono text-xs font-medium">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              Execution Completed · {passedCount}/{scorecardItems.length} constraint checks passed
            </span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#E9EEEF] sm:text-3xl">
            Schema Verified:{' '}
            <span className="font-mono text-[#78E3F5]">{data.target_schema}</span>
          </h1>
          <p className="text-sm text-[#8896A0]">
            Compiled tables are live in PostgreSQL with verified primary key and referential
            integrity constraints.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleDownloadSql}
            className="inline-flex items-center gap-2 rounded-[2px] bg-[#78E3F5] px-4 py-2.5 font-mono text-xs font-semibold text-[#080A0C] hover:bg-[#9BEBF8] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5] focus-visible:ring-offset-2 focus-visible:ring-offset-[#080A0C]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download .sql File</span>
          </button>
          <button
            type="button"
            onClick={onRunAnother}
            className="inline-flex items-center gap-2 rounded-[2px] border border-white/[0.16] bg-[#0D1115] px-4 py-2.5 font-mono text-xs font-medium text-[#E9EEEF] hover:border-[#78E3F5]/55 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5]"
          >
            <PlusCircle className="h-3.5 w-3.5" />
            <span>Run Another Diagram</span>
          </button>
        </div>
      </div>

      {/* Verification Scorecard */}
      <section aria-labelledby="scorecard-heading" className="space-y-3">
        <h2 id="scorecard-heading" className="text-base font-semibold text-[#E9EEEF]">
          Verification Scorecard
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {scorecardItems.map((item) => (
            <div
              key={item.id}
              className={`rounded-[2px] border p-4 space-y-2 ${
                item.passed
                  ? 'border-emerald-500/25 bg-[#0D1115]'
                  : 'border-red-500/35 bg-red-950/25'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 font-mono text-xs font-semibold ${
                    item.passed ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {item.passed ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <XCircle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{item.passed ? 'Passed' : 'Failed'}</span>
                </span>
              </div>
              <p className="text-sm font-semibold text-[#E9EEEF] leading-snug">
                {item.label}
              </p>
              <p className="text-xs text-[#8896A0] leading-relaxed">
                {item.description}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Provisioned PostgreSQL Role Summary (Conditional) */}
      {data.created_role && (
        <section
          aria-labelledby="role-heading"
          data-testid="provisioned-role-card"
          className="rounded-[2px] border border-[#78E3F5]/30 bg-[#0D1115] p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-[#78E3F5] shrink-0" />
              <h2 id="role-heading" className="text-sm font-semibold text-[#E9EEEF]">
                Provisioned PostgreSQL User
              </h2>
            </div>
            <span className="font-mono text-xs text-[#78E3F5]">
              {data.created_role.privileges}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-t border-white/[0.08] pt-4 text-xs">
            <div className="space-y-1">
              <span className="block text-[#8896A0]">Role / Username</span>
              <span className="font-mono text-sm font-semibold text-[#E9EEEF]">
                {data.created_role.username}
              </span>
            </div>
            <div className="space-y-1">
              <span className="block text-[#8896A0]">Scoped Schema</span>
              <span className="font-mono text-sm font-semibold text-[#E9EEEF]">
                {data.created_role.schema}
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs text-[#8896A0]">
              Connection URI Template (substitute your configured password)
            </span>
            <div className="flex items-center justify-between gap-3 rounded-[2px] border border-white/[0.1] bg-[#0A0D10] px-3.5 py-2.5">
              <code className="font-mono text-xs text-[#E9EEEF] overflow-x-auto whitespace-nowrap">
                {data.created_role.connection_snippet}
              </code>
              <button
                type="button"
                onClick={handleCopyConnectionSnippet}
                className="inline-flex items-center gap-1.5 rounded-[2px] border border-white/[0.14] bg-[#12181F] px-2.5 py-1 font-mono text-xs font-medium text-[#E9EEEF] hover:border-[#78E3F5]/60 hover:text-[#78E3F5] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5]"
              >
                {copiedUri ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy URI</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Self-Repair Loop Trace (Conditional) */}
      {data.repair_attempts.length > 0 && (
        <section
          aria-labelledby="repair-trace-heading"
          className="rounded-[2px] border border-amber-500/35 bg-[#0D1115] overflow-hidden"
        >
          <div className="flex items-center justify-between gap-3 border-b border-amber-500/25 bg-amber-950/25 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-amber-400 shrink-0" />
              <h2
                id="repair-trace-heading"
                className="text-sm font-semibold text-amber-100"
              >
                Autonomous Self-Repair Loop Trace
              </h2>
            </div>
            <span className="font-mono text-xs text-amber-300 tabular-nums">
              {data.repair_attempts.length}{' '}
              {data.repair_attempts.length === 1 ? 'repair cycle' : 'repair cycles'}
            </span>
          </div>

          <ol className="divide-y divide-white/[0.06]">
            {data.repair_attempts.map((attempt) => (
              <li key={attempt.attempt} className="p-5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#E9EEEF] tabular-nums">
                    Attempt {attempt.attempt} Failed → Agent Self-Repair Applied
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 font-mono text-xs font-semibold ${
                      attempt.resolved ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {attempt.resolved ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Resolved on retry</span>
                      </>
                    ) : (
                      <>
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Unresolved</span>
                      </>
                    )}
                  </span>
                </div>
                <div className="rounded-[2px] border border-red-500/25 bg-red-950/30 px-3.5 py-2 font-mono text-xs text-red-200">
                  {attempt.error}
                </div>
                <p className="text-xs leading-relaxed text-[#B6C2CA]">
                  <span className="font-semibold text-[#E9EEEF]">Remediation: </span>
                  {attempt.action_taken}
                </p>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Database Tables Preview */}
      <section aria-labelledby="tables-heading" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="tables-heading" className="text-base font-semibold text-[#E9EEEF]">
            Database Tables Preview
          </h2>
          <span className="font-mono text-xs text-[#8896A0] tabular-nums">
            {data.tables.length} {data.tables.length === 1 ? 'table' : 'tables'} created
          </span>
        </div>

        {data.tables.length === 0 ? (
          <div className="rounded-[2px] border border-white/[0.08] bg-[#0D1115] p-8 text-center text-sm text-[#8896A0]">
            No table previews were returned for this execution.
          </div>
        ) : (
          <div className="overflow-hidden rounded-[2px] border border-white/[0.08] bg-[#0D1115]">
            {/* Table Selector Tabs */}
            <div
              role="tablist"
              aria-label="Generated database tables"
              className="flex items-center gap-1 overflow-x-auto border-b border-white/[0.08] bg-[#0A0D10] px-3 pt-2.5"
            >
              {data.tables.map((table, idx) => {
                const isSelected = idx === selectedTableIndex;
                return (
                  <button
                    key={table.name}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setSelectedTableIndex(idx)}
                    className={`border-b-2 px-3.5 py-2 font-mono text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5] ${
                      isSelected
                        ? 'border-[#78E3F5] bg-[#0D1115] text-[#E9EEEF]'
                        : 'border-transparent text-[#8896A0] hover:text-[#E9EEEF]'
                    }`}
                  >
                    {table.name}{' '}
                    <span className="text-[#5E6E78] tabular-nums">
                      ({table.sample_rows.length})
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Active Table Grid */}
            {activeTable && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] bg-[#0A0D10]">
                      {activeTable.columns.map((col) => (
                        <th
                          key={col}
                          scope="col"
                          className="px-4 py-3 font-mono font-semibold text-[#78E3F5] whitespace-nowrap"
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {activeTable.sample_rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={activeTable.columns.length}
                          className="px-4 py-6 text-center text-[#8896A0]"
                        >
                          Table created with 0 sample rows inserted.
                        </td>
                      </tr>
                    ) : (
                      activeTable.sample_rows.map((row, rowIdx) => (
                        <tr
                          key={rowIdx}
                          className="hover:bg-white/[0.03] transition-colors"
                        >
                          {activeTable.columns.map((col) => {
                            const value = row[col];
                            const isNumeric = typeof value === 'number';
                            return (
                              <td
                                key={col}
                                className={`px-4 py-3 text-[#E9EEEF] whitespace-nowrap ${
                                  isNumeric ? 'font-mono tabular-nums' : ''
                                }`}
                              >
                                {value === undefined || value === null ? (
                                  <span className="font-mono text-[#5E6E78]">NULL</span>
                                ) : (
                                  String(value)
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Collapsible Final Executed SQL */}
      <section className="rounded-[2px] border border-white/[0.08] bg-[#0D1115]">
        <button
          type="button"
          onClick={() => setShowFinalSql((prev) => !prev)}
          aria-expanded={showFinalSql}
          className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left hover:bg-white/[0.03] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#78E3F5]"
        >
          <div className="flex items-center gap-2.5">
            <Code2 className="h-4 w-4 text-[#78E3F5] shrink-0" />
            <span className="text-sm font-semibold text-[#E9EEEF]">
              Final Executed SQL
            </span>
            <span className="font-mono text-xs text-[#8896A0]">
              · {buildSqlFilename(data.target_schema)}
            </span>
          </div>
          {showFinalSql ? (
            <ChevronDown className="h-4 w-4 text-[#8896A0] shrink-0" />
          ) : (
            <ChevronRight className="h-4 w-4 text-[#8896A0] shrink-0" />
          )}
        </button>

        {showFinalSql && (
          <div className="border-t border-white/[0.08] p-4">
            <SqlCodeBlock
              sql={data.sql_final}
              label={`${data.target_schema} · Final Verified DDL`}
            />
          </div>
        )}
      </section>

      {/* Complete Agent Audit Trail */}
      <AgentTraceLog
        logs={data.logs}
        defaultExpanded={false}
        title="Full Agent Decision Log"
      />
    </div>
  );
}
