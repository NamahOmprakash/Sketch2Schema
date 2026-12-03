import { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Database,
  Download,
  Edit3,
  Loader2,
  Play,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { SqlCodeBlock } from '../components/SqlCodeBlock';
import { Step2Progress } from '../components/Step2Progress';
import { ProjectStageHeader } from '../components/saas/ProjectStageHeader';
import * as saasApi from '../services/saasApi';
import { ApiClientError } from '../services/saasApi';
import type { ExecutionResultData, ProjectDetailData } from '../types/saas';
import { Link, useRouter } from '../utils/router';

function downloadSql(filename: string, sql: string) {
  const blob = new Blob([sql], { type: 'application/sql;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ProjectPreviewPage({ projectId }: { projectId: string }) {
  const { navigate } = useRouter();
  const [detail, setDetail] = useState<ProjectDetailData | null>(null);
  const [confirmedTarget, setConfirmedTarget] = useState(false);
  const [loading, setLoading] = useState(true);
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        setDetail(await saasApi.getProjectDetail(projectId));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load SQL preview.');
      } finally {
        setLoading(false);
      }
    })();
  }, [projectId]);

  const handleApproveAndExecute = async () => {
    if (!detail?.latest_preview) return;
    setExecuting(true);
    setError(null);
    try {
      const preview = detail.latest_preview;
      await saasApi.approveProjectSql(projectId, {
        preview_id: preview.preview_id,
        sql_sha256: preview.sql_sha256,
      });
      await saasApi.executeProjectSql(projectId, {
        preview_id: preview.preview_id,
        approved: true,
        connection_id: preview.connection_id,
      });
      navigate(`/projects/${projectId}/results`, true);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'PostgreSQL execution failed.');
    } finally {
      setExecuting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-slate-500 gap-2">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>Loading SQL preview...</span>
      </div>
    );
  }

  if (executing) {
    return (
      <div className="space-y-6">
        {detail && <ProjectStageHeader project={detail.project} activeStage="preview" />}
        <Step2Progress
          activeStage="executing"
          phaseLabel="Executing DDL & Running Constraint Verification"
          logs={[
            {
              step: 'Explicit SQL Hash Approved',
              tool: 'approval_gate',
              message: `Verified SHA-256 ${detail?.latest_preview?.sql_sha256.slice(0, 12)}...`,
              timestamp: new Date().toISOString(),
            },
            {
              step: 'Executing in External PostgreSQL',
              tool: 'sql_executor',
              message: `Creating tables & running constraint probes inside transaction on ${detail?.latest_preview?.target_database}.${detail?.latest_preview?.target_schema}.`,
              timestamp: new Date().toISOString(),
            },
          ]}
        />
      </div>
    );
  }

  const preview = detail?.latest_preview;
  if (!detail || !preview) {
    return (
      <div className="space-y-4">
        {detail && <ProjectStageHeader project={detail.project} activeStage="preview" />}
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-800">No compiled SQL preview yet</p>
          <Link
            to={`/projects/${projectId}/er-review`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white"
          >
            Go to ER Model Review & Compile SQL
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <ProjectStageHeader project={detail.project} activeStage="preview" />

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Bound Target Execution Warning Box */}
      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <ShieldAlert className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs">
            <p className="font-bold text-slate-900">
              Execution Target Bound: {detail.project.connection_name || 'External Connection'} ({preview.target_database}.{preview.target_schema})
            </p>
            <p className="text-slate-700">
              DDL statements will execute in a single atomic transaction against your own PostgreSQL database.
              Preview SHA-256: <span className="font-mono">{preview.sql_sha256.slice(0, 16)}...</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => downloadSql(`${preview.target_schema}_preview.sql`, preview.sql)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download .sql</span>
          </button>
          <Link
            to={`/projects/${projectId}/er-review`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Edit3 className="h-3.5 w-3.5" />
            <span>Edit ER Model</span>
          </Link>
        </div>
      </div>

      {preview.warnings.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-white p-4 space-y-1.5 text-xs text-amber-900">
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <span>Compiler Warnings</span>
          </div>
          <ul className="list-disc pl-5 space-y-0.5">
            {preview.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Compiled Table Badges */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {preview.tables.map((t) => (
          <div key={t.name} className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-1.5">
            <p className="font-mono text-xs font-bold text-slate-900">{t.name}</p>
            <p className="text-[11px] text-slate-500 font-mono truncate">
              {t.columns.map((c) => `${c.name}${c.primary_key ? '*' : ''}`).join(', ')}
            </p>
          </div>
        ))}
      </div>

      <SqlCodeBlock sql={preview.sql} label={`${preview.target_database}.${preview.target_schema}.sql`} />

      {/* Explicit Human Approval Gate */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={confirmedTarget}
            onChange={(e) => setConfirmedTarget(e.target.checked)}
            className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
          />
          <span>
            I have inspected the compiled DDL above and explicitly authorize execution in{' '}
            <strong className="font-mono text-slate-900">
              {preview.target_database}.{preview.target_schema}
            </strong>
            .
          </span>
        </label>

        <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-100">
          <button
            type="button"
            disabled={!confirmedTarget || executing}
            onClick={handleApproveAndExecute}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            <span>Approve & Execute SQL in PostgreSQL</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function ProjectResultsPage({ projectId }: { projectId: string }) {
  const [detail, setDetail] = useState<ProjectDetailData | null>(null);
  const [result, setResult] = useState<ExecutionResultData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [d, r] = await Promise.all([
          saasApi.getProjectDetail(projectId),
          saasApi.getProjectResult(projectId).catch(() => null),
        ]);
        setDetail(d);
        setResult(r || d.latest_result || null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load project results.');
      } finally {
        setLoading(false);
      }
    })();
  }, [projectId]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-slate-500 gap-2">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>Loading results...</span>
      </div>
    );
  }

  if (!detail || !result) {
    return (
      <div className="space-y-4">
        {detail && <ProjectStageHeader project={detail.project} activeStage="results" />}
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-800">No executed SQL result found yet</p>
          <Link
            to={`/projects/${projectId}/preview`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white"
          >
            Review & Approve SQL Preview
          </Link>
        </div>
      </div>
    );
  }

  const scorecardItems = [
    { label: 'Table Creation', value: result.verification.table_creation },
    { label: 'Sample Data Inserts', value: result.verification.valid_inserts },
    { label: 'Duplicate PK Blocked', value: result.verification.duplicate_primary_key_blocked },
    { label: 'Invalid FK Blocked', value: result.verification.invalid_foreign_key_blocked },
    { label: 'NULL PK Blocked', value: result.verification.null_primary_key_blocked },
    { label: 'NOT NULL Enforced', value: result.verification.not_null_enforcement },
    { label: 'Junction Constraints', value: result.verification.junction_table_constraints },
    { label: 'Relationship Fidelity', value: result.verification.relationship_correctness },
  ];

  return (
    <div className="space-y-6">
      <ProjectStageHeader project={detail.project} activeStage="results" />

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Result Banner */}
      <div
        className={`rounded-xl border p-5 flex flex-wrap items-center justify-between gap-4 ${
          result.verification.overall_status === 'passed'
            ? 'border-emerald-200 bg-emerald-50'
            : 'border-amber-200 bg-amber-50'
        }`}
      >
        <div className="flex items-start gap-3">
          <CheckCircle2 className="h-6 w-6 text-emerald-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900">
              Schema Executed & Verified in{' '}
              <span className="font-mono">
                {result.target_database || 'PostgreSQL'}.{result.target_schema}
              </span>
            </h2>
            <p className="text-xs text-slate-600">
              Connection: {result.connection_name || detail.project.connection_name || 'External DB'} · Executed{' '}
              {new Date(result.executed_at).toLocaleString()}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => downloadSql(`${result.target_schema}_executed.sql`, result.sql_final)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
        >
          <Download className="h-3.5 w-3.5" />
          <span>Download Executed .sql</span>
        </button>
      </div>

      {/* Verification Scorecard */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">Database Verification Scorecard</h3>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-bold uppercase ${
              result.verification.overall_status === 'passed'
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-red-100 text-red-800'
            }`}
          >
            {result.verification.overall_status}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {scorecardItems.map((item) => (
            <div
              key={item.label}
              className="flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-2.5 text-xs"
            >
              <span className="font-medium text-slate-700">{item.label}</span>
              {item.value === null || item.value === undefined ? (
                <span className="text-slate-400 font-mono">N/A</span>
              ) : item.value ? (
                <Check className="h-4 w-4 text-emerald-600" />
              ) : (
                <XCircle className="h-4 w-4 text-red-600" />
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Created Tables & Introspected Sample Rows */}
      <section className="space-y-4">
        <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <Database className="h-4 w-4 text-slate-700" />
          <span>Introspected Tables & Sample Rows ({result.tables.length})</span>
        </h3>
        <div className="space-y-4">
          {result.tables.map((tbl) => (
            <div key={tbl.name} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 flex items-center justify-between">
                <span className="font-mono text-sm font-bold text-slate-900">{tbl.name}</span>
                <span className="font-mono text-xs text-slate-500">
                  {tbl.columns.length} cols · {tbl.sample_rows.length} sample rows
                </span>
              </div>
              {tbl.sample_rows.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="border-b border-slate-200 bg-white text-slate-500 font-mono">
                      <tr>
                        {tbl.columns.map((c) => (
                          <th key={c.name} className="px-4 py-2 text-left whitespace-nowrap">
                            {c.name}
                            {c.primary_key ? ' (PK)' : c.foreign_key ? ' (FK)' : ''}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono">
                      {tbl.sample_rows.map((row, idx) => (
                        <tr key={idx}>
                          {tbl.columns.map((c) => (
                            <td key={c.name} className="px-4 py-2 text-slate-700 whitespace-nowrap">
                              {String(row[c.name] ?? '')}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      <SqlCodeBlock sql={result.sql_final} label="Executed PostgreSQL DDL" />
    </div>
  );
}
