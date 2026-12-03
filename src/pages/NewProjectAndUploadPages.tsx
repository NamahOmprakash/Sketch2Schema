import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Database,
  FileImage,
  Loader2,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { Step2Progress } from '../components/Step2Progress';
import {
  ProjectStageHeader,
  useAuthenticatedDiagramUrl,
} from '../components/saas/ProjectStageHeader';
import { useAIProviderInfo } from '../hooks/useAIProviderInfo';
import * as saasApi from '../services/saasApi';
import {
  ApiClientError,
  formatVisionPhaseLabel,
  getVisionToolId,
} from '../services/saasApi';
import type { DatabaseConnectionSummary, ProjectDetailData } from '../types/saas';
import { Link, useRouter } from '../utils/router';

export function NewProjectPage() {
  const { navigate } = useRouter();
  const [connections, setConnections] = useState<DatabaseConnectionSummary[]>([]);
  const [name, setName] = useState('');
  const [connectionId, setConnectionId] = useState('');
  const [mode, setMode] = useState<'create' | 'update'>('create');
  const [targetSchema, setTargetSchema] = useState('public');
  const [notes, setNotes] = useState('');
  const [availableSchemas, setAvailableSchemas] = useState<string[]>([]);
  const [loadingConns, setLoadingConns] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const list = await saasApi.listConnections();
        setConnections(list);
        const def = list.find((c) => c.is_default) || list[0];
        if (def) {
          setConnectionId(def.id);
          setTargetSchema(def.default_schema || 'public');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load connections.');
      } finally {
        setLoadingConns(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!connectionId) {
      setAvailableSchemas([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await saasApi.listConnectionSchemas(connectionId);
        if (!cancelled) setAvailableSchemas(res.schemas);
      } catch {
        if (!cancelled) setAvailableSchemas([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connectionId]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const proj = await saasApi.createProject({
        name: name.trim(),
        mode,
        connection_id: connectionId || null,
        target_schema: targetSchema.trim() || 'public',
        notes: notes.trim() || undefined,
      });
      navigate(`/projects/${proj.id}/upload`, true);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to create project.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-2xl font-bold text-slate-900">Create Schema Project</h1>
        <p className="text-sm text-slate-600 mt-1">
          Choose your target PostgreSQL connection and schema namespace before uploading your ER diagram.
        </p>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {!loadingConns && connections.length === 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
          <span>You need at least one saved PostgreSQL connection before executing schemas.</span>
          <Link to="/connections/new" className="font-bold underline">
            Add DB Connection
          </Link>
        </div>
      )}

      <form onSubmit={handleCreate} className="space-y-4">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Project Name</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., University Enrollment Schema"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Target PostgreSQL Connection
          </label>
          <select
            value={connectionId}
            onChange={(e) => {
              setConnectionId(e.target.value);
              const found = connections.find((c) => c.id === e.target.value);
              if (found) setTargetSchema(found.default_schema || 'public');
            }}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
          >
            <option value="">Select saved connection later</option>
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} — {c.host}/{c.database_name} {c.is_default ? '(Default)' : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Workflow Mode</label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as 'create' | 'update')}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            >
              <option value="create">Create New Schema / Tables</option>
              <option value="update">Update Existing Schema</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Target Schema</label>
            <input
              type="text"
              required
              list="conn-schemas-list"
              value={targetSchema}
              onChange={(e) => setTargetSchema(e.target.value)}
              placeholder="public"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
            />
            <datalist id="conn-schemas-list">
              {availableSchemas.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Notes (optional)</label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Describe entities, constraints, or schema context..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
          <Link to="/dashboard" className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600">
            Cancel
          </Link>
          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>Continue to Diagram Upload</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </form>
    </div>
  );
}

export function ProjectUploadPage({ projectId }: { projectId: string }) {
  const { navigate } = useRouter();
  const [detail, setDetail] = useState<ProjectDetailData | null>(null);
  const [connections, setConnections] = useState<DatabaseConnectionSummary[]>([]);
  const [schemas, setSchemas] = useState<string[]>([]);
  const [connectionId, setConnectionId] = useState('');
  const [targetSchema, setTargetSchema] = useState('public');
  const [mode, setMode] = useState<'create' | 'update'>('create');
  const [file, setFile] = useState<File | null>(null);
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const aiInfo = useAIProviderInfo();

  const existingDiagramUrl = useAuthenticatedDiagramUrl(projectId, Boolean(detail?.file && !file));

  useEffect(() => {
    (async () => {
      try {
        const [d, conns] = await Promise.all([
          saasApi.getProjectDetail(projectId),
          saasApi.listConnections(),
        ]);
        setDetail(d);
        setConnections(conns);
        setConnectionId(d.project.connection_id || conns.find((c) => c.is_default)?.id || '');
        setTargetSchema(d.project.target_schema || 'public');
        setMode((d.project.mode as 'create' | 'update') || 'create');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load project.');
      } finally {
        setLoading(false);
      }
    })();
  }, [projectId]);

  useEffect(() => {
    if (!connectionId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await saasApi.listConnectionSchemas(connectionId);
        if (!cancelled) setSchemas(res.schemas);
      } catch {
        if (!cancelled) setSchemas([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connectionId]);

  const handleFilePick = (picked: File | null) => {
    if (!picked) return;
    if (previewSrc) URL.revokeObjectURL(previewSrc);
    setFile(picked);
    setPreviewSrc(URL.createObjectURL(picked));
    setError(null);
  };

  const handleAnalyze = async (e: FormEvent) => {
    e.preventDefault();
    if (!file && !detail?.file) {
      setError('Please select a PNG, JPG, or WEBP ER diagram image.');
      return;
    }
    setAnalyzing(true);
    setError(null);
    try {
      const updated = await saasApi.analyzeProjectDiagram(projectId, {
        file,
        mode,
        target_schema: targetSchema.trim(),
        connection_id: connectionId || null,
      });
      if ((updated.er_model_state?.pending_questions?.length || 0) > 0) {
        navigate(`/projects/${projectId}/clarify`, true);
      } else {
        navigate(`/projects/${projectId}/er-review`, true);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Diagram analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-slate-500 gap-2">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>Loading project...</span>
      </div>
    );
  }

  if (analyzing) {
    return (
      <div className="space-y-6">
        {detail && <ProjectStageHeader project={detail.project} activeStage="upload" />}
        <Step2Progress
          activeStage="extracting"
          phaseLabel={formatVisionPhaseLabel(aiInfo)}
          diagramName={file?.name || detail?.file?.original_filename}
          logs={[
            {
              step: 'Diagram Upload Validated',
              tool: 'private_storage',
              message: 'Image verified securely via magic bytes & isolated storage.',
              timestamp: new Date().toISOString(),
            },
            {
              step: 'Vision Extraction Running',
              tool: getVisionToolId(aiInfo),
              message: 'Detecting entities, attributes, primary keys, and relationships.',
              timestamp: new Date().toISOString(),
            },
          ]}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {detail && <ProjectStageHeader project={detail.project} activeStage="upload" />}

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleAnalyze} className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Upload Area */}
        <section className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <h2 className="text-base font-bold text-slate-900">Upload Hand-Drawn or Digital ER Diagram</h2>
          <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-8 text-center cursor-pointer hover:border-blue-500 hover:bg-blue-50/30 transition-colors">
            <UploadCloud className="h-9 w-9 text-blue-600 mb-3" />
            <span className="text-sm font-semibold text-slate-800">
              {file ? file.name : 'Click to select PNG, JPEG, or WEBP diagram'}
            </span>
            <span className="text-xs text-slate-500 mt-1">Max 10 MB · Stored privately per user</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => handleFilePick(e.target.files?.[0] || null)}
              className="hidden"
            />
          </label>

          {(previewSrc || existingDiagramUrl) ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
              <p className="text-xs font-medium text-slate-600 flex items-center gap-1.5">
                <FileImage className="h-3.5 w-3.5" />
                <span>{file ? `Selected: ${file.name}` : `Current stored file: ${detail?.file?.original_filename}`}</span>
              </p>
              <img
                src={previewSrc || existingDiagramUrl || ''}
                alt="ER diagram preview"
                className="max-h-72 mx-auto rounded border border-slate-200 bg-white object-contain"
              />
            </div>
          ) : null}
        </section>

        {/* Target Connection & Schema Configuration */}
        <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Database className="h-4 w-4 text-slate-700" />
            <h2>Target Database Binding</h2>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Database Connection</label>
            <select
              value={connectionId}
              onChange={(e) => setConnectionId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            >
              <option value="">-- Select PostgreSQL Connection --</option>
              {connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.database_name})
                </option>
              ))}
            </select>
            {connections.length === 0 && (
              <Link to="/connections/new" className="mt-1 inline-block text-xs font-semibold text-blue-600 hover:underline">
                + Add a PostgreSQL connection
              </Link>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Mode</label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as 'create' | 'update')}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            >
              <option value="create">Create New Schema</option>
              <option value="update">Update Existing Schema</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Target Schema Name</label>
            <input
              type="text"
              required
              list="upload-schemas-list"
              value={targetSchema}
              onChange={(e) => setTargetSchema(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
            />
            <datalist id="upload-schemas-list">
              {schemas.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>

          <button
            type="submit"
            disabled={!file && !detail?.file}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4" />
            <span>{detail?.file && !file ? 'Re-Analyze Stored Diagram' : 'Analyze Diagram with AI'}</span>
          </button>
        </section>
      </form>
    </div>
  );
}
