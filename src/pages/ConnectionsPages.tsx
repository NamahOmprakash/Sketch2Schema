import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  Edit3,
  Loader2,
  Plus,
  ShieldCheck,
  Star,
  Trash2,
} from 'lucide-react';
import type { ConnectionTestResult, DatabaseConnectionSummary } from '../types/saas';
import * as saasApi from '../services/saasApi';
import { ApiClientError } from '../services/saasApi';
import { Link, useRouter } from '../utils/router';

export function ConnectionsPage() {
  const [connections, setConnections] = useState<DatabaseConnectionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testBanner, setTestBanner] = useState<{ name: string; res: ConnectionTestResult } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      setConnections(await saasApi.listConnections());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load connections.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleTest = async (conn: DatabaseConnectionSummary) => {
    setTestingId(conn.id);
    setTestBanner(null);
    setError(null);
    try {
      const res = await saasApi.testSavedConnection(conn.id);
      setTestBanner({ name: conn.name, res });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Connection test error.');
    } finally {
      setTestingId(null);
    }
  };

  const handleSetDefault = async (id: string) => {
    try {
      await saasApi.updateConnection(id, { is_default: true });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to set default.');
    }
  };

  const handleDelete = async (conn: DatabaseConnectionSummary) => {
    if (!window.confirm(`Remove saved connection "${conn.name}" (${conn.database_name})? Your external database will NOT be dropped.`)) {
      return;
    }
    try {
      await saasApi.deleteConnection(conn.id);
      setConnections((prev) => prev.filter((c) => c.id !== conn.id));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to delete connection.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">My Database Connections</h1>
          <p className="text-sm text-slate-600">
            Encrypted PostgreSQL connection profiles. Passwords are stored with AES-256-GCM and never sent back to your browser or AI models.
          </p>
        </div>
        <Link
          to="/connections/new"
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add Connection</span>
        </Link>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {testBanner && (
        <div
          className={`rounded-xl border p-4 text-sm space-y-1 ${
            testBanner.res.status === 'connected'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {testBanner.res.status === 'connected' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            ) : (
              <AlertCircle className="h-4 w-4 text-red-600" />
            )}
            <span>
              {testBanner.name}: {testBanner.res.message}
            </span>
          </div>
          {testBanner.res.database_version && (
            <p className="text-xs font-mono opacity-90">
              {testBanner.res.database_version} · latency {testBanner.res.latency_ms}ms · schemas:{' '}
              {testBanner.res.schemas.join(', ') || 'none'}
            </p>
          )}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-12 text-sm text-slate-500 gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Loading connections...</span>
        </div>
      ) : connections.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-3">
          <Database className="h-8 w-8 text-slate-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-800">No saved PostgreSQL connections</p>
          <p className="text-xs text-slate-500">
            Add your external database to inspect existing schemas and execute DDL securely.
          </p>
          <Link
            to="/connections/new"
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add PostgreSQL Connection</span>
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {connections.map((conn) => (
            <div
              key={conn.id}
              className="rounded-xl border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-slate-900">{conn.name}</h2>
                  {conn.is_default && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 border border-blue-200 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                      <Star className="h-2.5 w-2.5 fill-current" />
                      Default
                    </span>
                  )}
                  {conn.last_tested_status === 'connected' && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                      <ShieldCheck className="h-2.5 w-2.5" />
                      Verified
                    </span>
                  )}
                </div>
                <p className="font-mono text-xs text-slate-600 truncate">
                  {conn.username}@{conn.host}:{conn.port}/{conn.database_name} · schema={conn.default_schema} · ssl={conn.ssl_mode}
                </p>
                <p className="text-xs text-slate-500">
                  Password: <span className="font-mono">{conn.masked_password}</span>
                  {conn.last_tested_version && ` · ${conn.last_tested_version}`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={testingId === conn.id}
                  onClick={() => handleTest(conn)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  {testingId === conn.id && <Loader2 className="h-3 w-3 animate-spin" />}
                  <span>Test Connection</span>
                </button>
                {!conn.is_default && (
                  <button
                    type="button"
                    onClick={() => handleSetDefault(conn.id)}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Set Default
                  </button>
                )}
                <Link
                  to={`/connections/${conn.id}/edit`}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>Edit</span>
                </Link>
                <button
                  type="button"
                  onClick={() => handleDelete(conn)}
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
  );
}

export function ConnectionFormPage({ connectionId }: { connectionId?: string }) {
  const { navigate } = useRouter();
  const isEdit = Boolean(connectionId);

  const [name, setName] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState(5432);
  const [databaseName, setDatabaseName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [defaultSchema, setDefaultSchema] = useState('public');
  const [sslMode, setSslMode] = useState('require');
  const [isDefault, setIsDefault] = useState(true);

  const [loading, setLoading] = useState(isEdit);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!connectionId) return;
    let cancelled = false;
    (async () => {
      try {
        const c = await saasApi.getConnection(connectionId);
        if (cancelled) return;
        setName(c.name);
        setHost(c.host);
        setPort(c.port);
        setDatabaseName(c.database_name);
        setUsername(c.username);
        setDefaultSchema(c.default_schema);
        setSslMode(c.ssl_mode);
        setIsDefault(c.is_default);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load connection.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connectionId]);

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    setError(null);
    try {
      const res = await saasApi.testUnsavedConnection({
        connection_id: connectionId,
        host,
        port,
        database_name: databaseName,
        username,
        password: password || undefined,
        ssl_mode: sslMode,
      });
      setTestResult(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Connection test failed.');
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (isEdit && connectionId) {
        await saasApi.updateConnection(connectionId, {
          name,
          host,
          port,
          database_name: databaseName,
          username,
          password: password || undefined,
          default_schema: defaultSchema,
          ssl_mode: sslMode,
          is_default: isDefault,
        });
      } else {
        await saasApi.createConnection({
          name,
          host,
          port,
          database_name: databaseName,
          username,
          password,
          default_schema: defaultSchema,
          ssl_mode: sslMode,
          is_default: isDefault,
        });
      }
      navigate('/connections', true);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save connection.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-slate-500 gap-2">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>Loading connection...</span>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold text-slate-900">
          {isEdit ? 'Edit PostgreSQL Connection' : 'Add PostgreSQL Connection'}
        </h1>
        <p className="text-xs text-slate-600 mt-1">
          Private/metadata IPs are blocked in hosted mode. Credentials are encrypted with AES-256-GCM.
        </p>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {testResult && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs space-y-1 ${
            testResult.status === 'connected'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <p className="font-semibold">
            {testResult.status === 'connected' ? 'Connected' : `Failed (${testResult.error_category})`}: {testResult.message}
          </p>
          {testResult.database_version && <p className="font-mono">{testResult.database_version}</p>}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Connection Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Production Neon Analytics"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Host</label>
            <input
              type="text"
              required
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="db.example.com"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Port</label>
            <input
              type="number"
              required
              min={1}
              max={65535}
              value={port}
              onChange={(e) => setPort(Number(e.target.value) || 5432)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Database Name</label>
            <input
              type="text"
              required
              value={databaseName}
              onChange={(e) => setDatabaseName(e.target.value)}
              placeholder="app_db"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Username</label>
            <input
              type="text"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="pg_user"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Password {isEdit && <span className="font-normal text-slate-500">(leave blank to keep stored)</span>}
            </label>
            <input
              type="password"
              required={!isEdit}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={isEdit ? '••••••••' : 'Database password'}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Default Schema</label>
            <input
              type="text"
              required
              value={defaultSchema}
              onChange={(e) => setDefaultSchema(e.target.value)}
              placeholder="public"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">SSL Mode</label>
            <select
              value={sslMode}
              onChange={(e) => setSslMode(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            >
              <option value="require">require (recommended for hosted DBs)</option>
              <option value="verify-full">verify-full</option>
              <option value="verify-ca">verify-ca</option>
              <option value="prefer">prefer</option>
              <option value="disable">disable (dev only)</option>
            </select>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={isDefault}
            onChange={(e) => setIsDefault(e.target.checked)}
            className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
          />
          <span>Set as default PostgreSQL connection for new projects</span>
        </label>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200">
          <button
            type="button"
            disabled={testing || !host || !databaseName || !username || (!isEdit && !password)}
            onClick={handleTest}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>Test Connection</span>
          </button>

          <div className="flex items-center gap-2">
            <Link
              to="/connections"
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{isEdit ? 'Save Changes' : 'Save Connection'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
