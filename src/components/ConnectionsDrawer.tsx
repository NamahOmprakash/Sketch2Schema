import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  Loader2,
  Plus,
  Star,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import * as saasApi from '../services/saasApi';
import { ApiClientError } from '../services/saasApi';
import type { DatabaseConnectionSummary } from '../types/saas';

type ConnectionsDrawerProps = {
  open: boolean;
  selectedConnectionId: string;
  onSelectConnection: (connectionId: string) => void;
  onConnectionsUpdated: (connections: DatabaseConnectionSummary[]) => void;
  onClose: () => void;
};

export function ConnectionsDrawer({
  open,
  selectedConnectionId,
  onSelectConnection,
  onConnectionsUpdated,
  onClose,
}: ConnectionsDrawerProps) {
  const [connections, setConnections] = useState<DatabaseConnectionSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Form fields
  const [name, setName] = useState('Local Postgres');
  const [host, setHost] = useState('localhost');
  const [port, setPort] = useState('5433');
  const [databaseName, setDatabaseName] = useState('sketch2schema');
  const [username, setUsername] = useState('postgres');
  const [password, setPassword] = useState('');
  const [defaultSchema, setDefaultSchema] = useState('public');
  const [sslMode, setSslMode] = useState('disable');
  const [isDefault, setIsDefault] = useState(true);

  const loadConnections = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await saasApi.listConnections();
      setConnections(list);
      onConnectionsUpdated(list);
      if (list.length === 0) {
        setShowForm(true);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load connections.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void loadConnections();
    }
  }, [open]);

  if (!open) return null;

  const handleTestUnsaved = async () => {
    setError(null);
    setNotice(null);
    setTestingId('unsaved');
    try {
      const res = await saasApi.testUnsavedConnection({
        host: host.trim(),
        port: Number(port) || 5432,
        database_name: databaseName.trim(),
        username: username.trim(),
        password,
        ssl_mode: sslMode,
      });
      if (res.status === 'connected') {
        setNotice(`Connected (${res.latency_ms ?? 0}ms) · ${res.schemas.length} schemas discovered.`);
      } else {
        setError(res.message);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Connection test failed.');
    } finally {
      setTestingId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const created = await saasApi.createConnection({
        name: name.trim(),
        host: host.trim(),
        port: Number(port) || 5432,
        database_name: databaseName.trim(),
        username: username.trim(),
        password,
        default_schema: defaultSchema.trim() || 'public',
        ssl_mode: sslMode,
        is_default: isDefault,
      });
      setPassword('');
      setShowForm(false);
      onSelectConnection(created.id);
      setNotice(`Saved encrypted connection "${created.name}".`);
      await loadConnections();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to save connection.');
    } finally {
      setSaving(false);
    }
  };

  const handleTestSaved = async (id: string) => {
    setError(null);
    setNotice(null);
    setTestingId(id);
    try {
      const res = await saasApi.testSavedConnection(id);
      if (res.status === 'connected') {
        setNotice(`Connection healthy (${res.latency_ms ?? 0}ms) · ${res.schemas.length} schemas.`);
      } else {
        setError(res.message);
      }
      await loadConnections();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Test failed.');
    } finally {
      setTestingId(null);
    }
  };

  const handleSetDefault = async (id: string) => {
    setError(null);
    try {
      await saasApi.updateConnection(id, { is_default: true });
      onSelectConnection(id);
      await loadConnections();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not update default.');
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await saasApi.deleteConnection(id);
      if (selectedConnectionId === id) {
        onSelectConnection('');
      }
      await loadConnections();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not delete connection.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vacua-connections-title"
    >
      <div className="flex h-full w-full max-w-lg flex-col border-l border-white/[0.1] bg-[#0D1115] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-[2px] border border-[#78E3F5]/35 bg-[#78E3F5]/10 text-[#78E3F5]">
              <Database className="h-3.5 w-3.5" />
            </span>
            <div>
              <h2 id="vacua-connections-title" className="text-sm font-semibold text-[#E9EEEF]">
                PostgreSQL Connections
              </h2>
              <p className="font-mono text-[11px] text-[#8896A0]">
                AES-256-GCM encrypted per-user credential vault
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close connections drawer"
            className="rounded-[2px] p-1.5 text-[#8896A0] hover:bg-white/[0.06] hover:text-[#E9EEEF]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[2px] border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="flex items-start gap-2 rounded-[2px] border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          <div className="flex items-center justify-between">
            <span className="font-mono text-xs text-[#8896A0]">
              {connections.length} saved {connections.length === 1 ? 'profile' : 'profiles'}
            </span>
            <button
              type="button"
              onClick={() => setShowForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#78E3F5]/40 bg-[#78E3F5]/10 px-3 py-1.5 font-mono text-xs font-medium text-[#78E3F5] hover:bg-[#78E3F5]/20"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{showForm ? 'Cancel' : 'New Connection'}</span>
            </button>
          </div>

          {showForm && (
            <form
              onSubmit={handleCreate}
              className="space-y-3 rounded-[2px] border border-white/[0.1] bg-[#080A0C] p-4"
            >
              <h3 className="font-mono text-xs font-semibold text-[#E9EEEF]">
                Add PostgreSQL Profile
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-[11px] text-[#8896A0]">Profile Name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-[2px] border border-white/[0.12] bg-[#0D1115] px-3 py-1.5 text-xs text-[#E9EEEF] focus:border-[#78E3F5] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-[#8896A0]">Host</label>
                  <input
                    type="text"
                    required
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    className="w-full rounded-[2px] border border-white/[0.12] bg-[#0D1115] px-3 py-1.5 font-mono text-xs text-[#E9EEEF] focus:border-[#78E3F5] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-[#8896A0]">Port</label>
                  <input
                    type="number"
                    required
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    className="w-full rounded-[2px] border border-white/[0.12] bg-[#0D1115] px-3 py-1.5 font-mono text-xs text-[#E9EEEF] focus:border-[#78E3F5] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-[#8896A0]">Database Name</label>
                  <input
                    type="text"
                    required
                    value={databaseName}
                    onChange={(e) => setDatabaseName(e.target.value)}
                    className="w-full rounded-[2px] border border-white/[0.12] bg-[#0D1115] px-3 py-1.5 font-mono text-xs text-[#E9EEEF] focus:border-[#78E3F5] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-[#8896A0]">Username</label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full rounded-[2px] border border-white/[0.12] bg-[#0D1115] px-3 py-1.5 font-mono text-xs text-[#E9EEEF] focus:border-[#78E3F5] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-[#8896A0]">Password</label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-[2px] border border-white/[0.12] bg-[#0D1115] px-3 py-1.5 font-mono text-xs text-[#E9EEEF] focus:border-[#78E3F5] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-[#8896A0]">SSL Mode</label>
                  <select
                    value={sslMode}
                    onChange={(e) => setSslMode(e.target.value)}
                    className="w-full rounded-[2px] border border-white/[0.12] bg-[#0D1115] px-3 py-1.5 font-mono text-xs text-[#E9EEEF] focus:border-[#78E3F5] focus:outline-none"
                  >
                    <option value="disable">disable</option>
                    <option value="prefer">prefer</option>
                    <option value="require">require</option>
                  </select>
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-[11px] text-[#8896A0]">Default Schema</label>
                  <input
                    type="text"
                    value={defaultSchema}
                    onChange={(e) => setDefaultSchema(e.target.value)}
                    className="w-full rounded-[2px] border border-white/[0.12] bg-[#0D1115] px-3 py-1.5 font-mono text-xs text-[#E9EEEF] focus:border-[#78E3F5] focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-[#8896A0]">
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#78E3F5]"
                />
                <span>Set as default connection</span>
              </label>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleTestUnsaved}
                  disabled={testingId === 'unsaved'}
                  className="inline-flex items-center gap-1.5 rounded-[2px] border border-white/[0.14] bg-[#0D1115] px-3 py-2 font-mono text-xs text-[#E9EEEF] hover:border-[#78E3F5]/50"
                >
                  {testingId === 'unsaved' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wifi className="h-3.5 w-3.5" />
                  )}
                  <span>Test</span>
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex flex-1 items-center justify-center gap-2 rounded-[2px] bg-[#78E3F5] px-4 py-2 font-mono text-xs font-semibold text-[#080A0C] hover:bg-[#9BEBF8] disabled:opacity-60"
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Save Encrypted Connection</span>
                </button>
              </div>
            </form>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#8896A0]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading connections...</span>
            </div>
          ) : (
            <ul className="space-y-3">
              {connections.map((conn) => {
                const isSelected = conn.id === selectedConnectionId;
                return (
                  <li
                    key={conn.id}
                    className={`rounded-[2px] border p-4 space-y-3 transition-colors ${
                      isSelected
                        ? 'border-[#78E3F5]/60 bg-[#0A1820]/60'
                        : 'border-white/[0.08] bg-[#080A0C]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-[#E9EEEF] truncate">
                            {conn.name}
                          </span>
                          {conn.is_default && (
                            <span className="rounded-[2px] border border-[#78E3F5]/40 bg-[#78E3F5]/10 px-1.5 py-0.5 font-mono text-[10px] text-[#78E3F5]">
                              DEFAULT
                            </span>
                          )}
                        </div>
                        <p className="mt-1 font-mono text-[11px] text-[#8896A0] truncate">
                          postgresql://{conn.username}@{conn.host}:{conn.port}/{conn.database_name}
                        </p>
                      </div>
                      <span
                        className={`font-mono text-[11px] ${
                          conn.last_tested_status === 'connected'
                            ? 'text-emerald-400'
                            : 'text-[#8896A0]'
                        }`}
                      >
                        {conn.last_tested_status ?? 'untested'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectConnection(conn.id);
                          onClose();
                        }}
                        className="rounded-[2px] bg-[#78E3F5] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#080A0C] hover:bg-[#9BEBF8]"
                      >
                        {isSelected ? 'Selected' : 'Use Connection'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTestSaved(conn.id)}
                        disabled={testingId === conn.id}
                        className="inline-flex items-center gap-1 rounded-[2px] border border-white/[0.12] px-2.5 py-1 font-mono text-[11px] text-[#C8D2D8] hover:border-[#78E3F5]/45"
                      >
                        {testingId === conn.id && <Loader2 className="h-3 w-3 animate-spin" />}
                        <span>Test</span>
                      </button>
                      {!conn.is_default && (
                        <button
                          type="button"
                          onClick={() => handleSetDefault(conn.id)}
                          className="inline-flex items-center gap-1 rounded-[2px] border border-white/[0.12] px-2.5 py-1 font-mono text-[11px] text-[#C8D2D8] hover:border-[#78E3F5]/45"
                        >
                          <Star className="h-3 w-3" />
                          <span>Default</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDelete(conn.id)}
                        aria-label={`Delete ${conn.name}`}
                        className="ml-auto inline-flex items-center gap-1 rounded-[2px] border border-white/[0.1] px-2 py-1 font-mono text-[11px] text-red-400 hover:bg-red-500/10"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
