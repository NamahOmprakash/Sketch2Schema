import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Download, History, Loader2, LogOut, Shield, User } from 'lucide-react';
import { SqlCodeBlock } from '../components/SqlCodeBlock';
import { useAuth } from '../context/AuthContext';
import * as saasApi from '../services/saasApi';
import { ApiClientError } from '../services/saasApi';
import type { ExecutionHistoryEntry, ProjectSummary } from '../types/saas';
import { Link, useRouter } from '../utils/router';

function downloadSqlFile(filename: string, sql: string) {
  const blob = new Blob([sql], { type: 'application/sql;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ProjectHistoryPage({ projectId }: { projectId: string }) {
  const [executions, setExecutions] = useState<ExecutionHistoryEntry[]>([]);
  const [projectName, setProjectName] = useState(projectId);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [detail, hist] = await Promise.all([
          saasApi.getProjectDetail(projectId),
          saasApi.getProjectHistory(projectId),
        ]);
        setProjectName(detail.project.name);
        setExecutions(hist.executions);
        if (hist.executions[0]) setExpandedId(hist.executions[0].id);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load execution history.');
      } finally {
        setLoading(false);
      }
    })();
  }, [projectId]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">Execution History</p>
          <h1 className="text-2xl font-bold text-slate-900">{projectName}</h1>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to={`/projects/${projectId}/results`}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Latest Result
          </Link>
          <Link
            to="/dashboard"
            className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Dashboard
          </Link>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-12 text-sm text-slate-500 gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Loading history...</span>
        </div>
      ) : executions.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-2">
          <History className="h-8 w-8 text-slate-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-800">No execution runs recorded yet</p>
          <Link to={`/projects/${projectId}/upload`} className="text-xs font-semibold text-blue-600 hover:underline">
            Go to project workflow
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {executions.map((exec) => {
            const isOpen = expandedId === exec.id;
            return (
              <div key={exec.id} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 bg-slate-50/60">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                          exec.status === 'completed'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {exec.status}
                      </span>
                      <span className="font-mono text-xs text-slate-700">
                        db: {exec.target_database || 'default'} · schema: {exec.target_schema} · {exec.tables_count} tables
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      Executed {new Date(exec.executed_at).toLocaleString()}
                      {exec.error_message && ` · Error: ${exec.error_message}`}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => downloadSqlFile(`${exec.target_schema}_${exec.id.slice(0, 8)}.sql`, exec.sql_final)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>.sql</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpandedId(isOpen ? null : exec.id)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {isOpen ? 'Hide SQL' : 'Inspect SQL'}
                    </button>
                  </div>
                </div>
                {isOpen && (
                  <div className="p-4 border-t border-slate-200">
                    <SqlCodeBlock sql={exec.sql_final} label={`${exec.target_schema}.sql`} maxHeightClass="max-h-72" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function GlobalHistoryPage() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        setProjects(await saasApi.listProjects());
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-5">
        <h1 className="text-2xl font-bold text-slate-900">Project & Execution History</h1>
        <p className="text-sm text-slate-600">Audit all schema projects, target databases, and executed PostgreSQL DDL runs.</p>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12 text-sm text-slate-500 gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Loading history...</span>
        </div>
      ) : projects.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-600">
          No projects recorded yet.
        </div>
      ) : (
        <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white overflow-hidden">
          {projects.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-900">{p.name}</p>
                <p className="font-mono text-xs text-slate-500">
                  status={p.status} · execution={p.execution_status} · schema={p.target_schema}
                  {p.target_database ? ` · db=${p.target_database}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Link
                  to={`/projects/${p.id}/history`}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  View Run Logs
                </Link>
                {p.execution_status === 'completed' && (
                  <Link
                    to={`/projects/${p.id}/results`}
                    className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Results
                  </Link>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function SettingsPage() {
  const { user, refreshUser, signOut } = useAuth();
  const { navigate } = useRouter();
  const [fullName, setFullName] = useState(user?.full_name || '');
  const [profileMsg, setProfileMsg] = useState<string | null>(null);

  useEffect(() => {
    if (user?.full_name) setFullName(user.full_name);
  }, [user?.full_name]);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNew, setConfirmNew] = useState('');
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    await saasApi.updateProfile(fullName);
    await refreshUser();
    setProfileMsg('Profile updated.');
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwMsg(null);
    if (newPassword !== confirmNew) {
      setPwError('New passwords do not match.');
      return;
    }
    try {
      const res = await saasApi.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      setPwMsg(res.message);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNew('');
    } catch (err) {
      setPwError(err instanceof ApiClientError ? err.message : 'Failed to change password.');
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="border-b border-slate-200 pb-5">
        <h1 className="text-2xl font-bold text-slate-900">Account & Security Settings</h1>
        <p className="text-sm text-slate-600">Manage your profile identity, password, and active browser session.</p>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <User className="h-4 w-4" />
          <h2>Profile</h2>
        </div>
        <form onSubmit={handleSaveProfile} className="space-y-4 max-w-md">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Email</label>
            <input
              type="email"
              disabled
              value={user?.email || ''}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Full Name</label>
            <input
              type="text"
              required
              minLength={2}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          {profileMsg && (
            <p className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {profileMsg}
            </p>
          )}
          <div>
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Save Profile
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Shield className="h-4 w-4" />
          <h2>Change Password</h2>
        </div>
        <form onSubmit={handleChangePassword} className="space-y-3 max-w-md">
          <input
            type="password"
            required
            placeholder="Current password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
          />
          <input
            type="password"
            required
            minLength={8}
            placeholder="New password (min 8 chars, mixed case, digit, symbol)"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
          />
          <input
            type="password"
            required
            placeholder="Confirm new password"
            value={confirmNew}
            onChange={(e) => setConfirmNew(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
          />
          {pwError && <p className="text-xs text-red-600">{pwError}</p>}
          {pwMsg && <p className="text-xs font-medium text-emerald-700">{pwMsg}</p>}
          <button
            type="submit"
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            Update Password
          </button>
        </form>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-6 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Session Controls</h2>
          <p className="text-xs text-slate-600">HttpOnly access & refresh token cookies are active on this browser.</p>
        </div>
        <button
          type="button"
          onClick={async () => {
            await signOut();
            navigate('/login', true);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign Out</span>
        </button>
      </section>
    </div>
  );
}
