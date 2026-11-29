import { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  PlusCircle,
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

  return (
    <div className="space-y-8">
      {/* Header & Export Actions */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-emerald-700 text-xs font-semibold">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              Execution Completed · {passedCount}/{scorecardItems.length} constraint checks passed
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Schema Verified:{' '}
            <span className="font-mono text-blue-700">{data.target_schema}</span>
          </h1>
          <p className="text-sm text-slate-600">
            Compiled tables are live in PostgreSQL with verified primary key and referential
            integrity constraints.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleDownloadSql}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            <Download className="h-4 w-4" />
            <span>Download .sql File</span>
          </button>
          <button
            type="button"
            onClick={onRunAnother}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <PlusCircle className="h-4 w-4" />
            <span>Run Another Diagram</span>
          </button>
        </div>
      </div>

      {/* Verification Scorecard */}
      <section aria-labelledby="scorecard-heading" className="space-y-3">
        <h2 id="scorecard-heading" className="text-base font-semibold text-slate-900">
          Verification Scorecard
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {scorecardItems.map((item) => (
            <div
              key={item.id}
              className={`rounded-xl border p-4 space-y-2 ${
                item.passed
                  ? 'border-emerald-200 bg-white'
                  : 'border-red-200 bg-red-50/40'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                    item.passed ? 'text-emerald-700' : 'text-red-700'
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
              <p className="text-sm font-semibold text-slate-900 leading-snug">
                {item.label}
              </p>
              <p className="text-xs text-slate-500 leading-relaxed">
                {item.description}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Self-Repair Loop Trace (Conditional) */}
      {data.repair_attempts.length > 0 && (
        <section
          aria-labelledby="repair-trace-heading"
          className="rounded-xl border border-amber-200 bg-white overflow-hidden"
        >
          <div className="flex items-center justify-between gap-3 border-b border-amber-200 bg-amber-50/70 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-amber-700 shrink-0" />
              <h2
                id="repair-trace-heading"
                className="text-sm font-semibold text-amber-950"
              >
                Autonomous Self-Repair Loop Trace
              </h2>
            </div>
            <span className="font-mono text-xs text-amber-800 tabular-nums">
              {data.repair_attempts.length}{' '}
              {data.repair_attempts.length === 1 ? 'repair cycle' : 'repair cycles'}
            </span>
          </div>

          <ol className="divide-y divide-slate-100">
            {data.repair_attempts.map((attempt) => (
              <li key={attempt.attempt} className="p-5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900 tabular-nums">
                    Attempt {attempt.attempt} Failed → Agent Self-Repair Applied
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-semibold ${
                      attempt.resolved ? 'text-emerald-700' : 'text-red-700'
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
                <div className="rounded-lg border border-red-100 bg-red-50/60 px-3.5 py-2 font-mono text-xs text-red-900">
                  {attempt.error}
                </div>
                <p className="text-xs leading-relaxed text-slate-700">
                  <span className="font-semibold text-slate-900">Remediation: </span>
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
          <h2 id="tables-heading" className="text-base font-semibold text-slate-900">
            Database Tables Preview
          </h2>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {data.tables.length} {data.tables.length === 1 ? 'table' : 'tables'} created
          </span>
        </div>

        {data.tables.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No table previews were returned for this execution.
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            {/* Table Selector Tabs */}
            <div
              role="tablist"
              aria-label="Generated database tables"
              className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50 px-3 pt-2.5"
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
                    className={`rounded-t-md border-b-2 px-3.5 py-2 font-mono text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                      isSelected
                        ? 'border-blue-600 bg-white text-slate-900'
                        : 'border-transparent text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {table.name}{' '}
                    <span className="text-slate-400 tabular-nums">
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
                    <tr className="border-b border-slate-200 bg-slate-50/50">
                      {activeTable.columns.map((col) => (
                        <th
                          key={col}
                          scope="col"
                          className="px-4 py-3 font-mono font-semibold text-slate-700 whitespace-nowrap"
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeTable.sample_rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={activeTable.columns.length}
                          className="px-4 py-6 text-center text-slate-500"
                        >
                          Table created with 0 sample rows inserted.
                        </td>
                      </tr>
                    ) : (
                      activeTable.sample_rows.map((row, rowIdx) => (
                        <tr
                          key={rowIdx}
                          className="hover:bg-slate-50/80 transition-colors"
                        >
                          {activeTable.columns.map((col) => {
                            const value = row[col];
                            const isNumeric = typeof value === 'number';
                            return (
                              <td
                                key={col}
                                className={`px-4 py-3 text-slate-700 whitespace-nowrap ${
                                  isNumeric ? 'font-mono tabular-nums' : ''
                                }`}
                              >
                                {value === undefined || value === null ? (
                                  <span className="font-mono text-slate-400">NULL</span>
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
      <section className="rounded-lg border border-slate-200 bg-white">
        <button
          type="button"
          onClick={() => setShowFinalSql((prev) => !prev)}
          aria-expanded={showFinalSql}
          className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left hover:bg-slate-50/80 transition-colors rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600"
        >
          <div className="flex items-center gap-2.5">
            <Code2 className="h-4 w-4 text-slate-500 shrink-0" />
            <span className="text-sm font-semibold text-slate-900">
              Final Executed SQL
            </span>
            <span className="font-mono text-xs text-slate-500">
              · {buildSqlFilename(data.target_schema)}
            </span>
          </div>
          {showFinalSql ? (
            <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" />
          ) : (
            <ChevronRight className="h-4 w-4 text-slate-500 shrink-0" />
          )}
        </button>

        {showFinalSql && (
          <div className="border-t border-slate-200 p-4">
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
