import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Database,
  FolderPlus,
  Loader2,
  Plus,
  Trash2,
} from 'lucide-react';
import type { DatabaseConnectionSummary, ProjectSummary } from '../types/saas';
import * as saasApi from '../services/saasApi';
import { Link, useRouter } from '../utils/router';

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    completed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    preview_ready: 'bg-blue-50 text-blue-700 border-blue-200',
    clarification_needed: 'bg-amber-50 text-amber-800 border-amber-200',
    er_review: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    failed: 'bg-red-50 text-red-700 border-red-200',
    draft: 'bg-slate-100 text-slate-700 border-slate-200',
  };
  return (
    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${styles[status] || styles.draft}`}>
      {status.replace(/_/g, ' ')}
    </span>
  );
}

export function resolveProjectStagePath(proj: ProjectSummary): string {
  if (proj.status === 'completed' || proj.execution_status === 'completed') {
    return `/projects/${proj.id}/results`;
  }
  if (proj.status === 'preview_ready') {
    return `/projects/${proj.id}/preview`;
  }
  if (proj.status === 'clarification_needed') {
    return `/projects/${proj.id}/clarify`;
  }
  if (proj.status === 'er_review') {
    return `/projects/${proj.id}/er-review`;
  }
  return `/projects/${proj.id}/upload`;
}

export function DashboardPage() {
  const { navigate } = useRouter();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [connections, setConnections] = useState<DatabaseConnectionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [projs, conns] = await Promise.all([
        saasApi.listProjects(),
        saasApi.listConnections(),
      ]);
      setProjects(projs);
      setConnections(conns);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleDeleteProject = async (id: string, name: string) => {
    if (!window.confirm(`Delete project "${name}" and its uploaded diagram? Target external PostgreSQL tables are untouched.`)) {
      return;
    }
    try {
      await saasApi.deleteProject(id);
      setProjects((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete project.');
    }
  };

  const defaultConn = connections.find((c) => c.is_default) || connections[0] || null;
  const completedCount = projects.filter((p) => p.execution_status === 'completed').length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Workspace Dashboard</h1>
          <p className="text-sm text-slate-600">
            Manage your ER-to-PostgreSQL schema projects and saved external database connections.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link
            to="/connections/new"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Database className="h-3.5 w-3.5" />
            <span>Add DB Connection</span>
          </Link>
          <button
            type="button"
            onClick={() => navigate('/projects/new')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Schema Project</span>
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Metrics Summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Total Projects</p>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900">{projects.length}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Executed Schemas</p>
          <p className="mt-2 font-mono text-2xl font-bold text-emerald-600">{completedCount}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Saved Connections</p>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900">{connections.length}</p>
          {defaultConn ? (
            <p className="mt-1 text-xs text-slate-500 truncate">
              Default: <span className="font-medium text-slate-700">{defaultConn.name}</span> ({defaultConn.database_name})
            </p>
          ) : (
            <Link to="/connections/new" className="mt-1 inline-block text-xs font-semibold text-blue-600 hover:underline">
              Configure your first PostgreSQL DB
            </Link>
          )}
        </div>
      </div>

      {/* Onboarding alert when user has no connections yet */}
      {!loading && connections.length === 0 && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-slate-900">Connect a PostgreSQL Database First</h2>
            <p className="text-xs text-slate-600">
              Add your own Neon, Supabase, RDS, or PostgreSQL database connection so generated DDL executes isolated in your target database.
            </p>
          </div>
          <Link
            to="/connections/new"
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            <span>Add Database Connection</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {/* Projects Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 bg-slate-50 px-5 py-3.5 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Your Schema Projects</h2>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-12 text-sm text-slate-500 gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Loading projects...</span>
          </div>
        ) : projects.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <FolderPlus className="h-8 w-8 text-slate-400 mx-auto" />
            <p className="text-sm font-medium text-slate-700">No projects created yet</p>
            <p className="text-xs text-slate-500">
              Upload an ER diagram image to extract entities, review attributes, and compile PostgreSQL DDL.
            </p>
            <button
              type="button"
              onClick={() => navigate('/projects/new')}
              className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create First Project</span>
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {projects.map((proj) => (
              <div
                key={proj.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 hover:bg-slate-50/70 transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Link
                      to={resolveProjectStagePath(proj)}
                      className="text-sm font-bold text-slate-900 hover:text-blue-600"
                    >
                      {proj.name}
                    </Link>
                    <StatusBadge status={proj.status} />
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 font-mono">
                    <span>schema: {proj.target_schema}</span>
                    {proj.connection_name && (
                      <span>
                        db: {proj.connection_name} ({proj.target_database})
                      </span>
                    )}
                    <span>updated: {new Date(proj.updated_at).toLocaleString()}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Link
                    to={`/projects/${proj.id}/history`}
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
                  >
                    History
                  </Link>
                  <Link
                    to={resolveProjectStagePath(proj)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <span>Open</span>
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => handleDeleteProject(proj.id, proj.name)}
                    aria-label={`Delete project ${proj.name}`}
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
