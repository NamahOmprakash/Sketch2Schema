import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { Step3Clarification } from '../components/Step3Clarification';
import {
  ProjectStageHeader,
  useAuthenticatedDiagramUrl,
} from '../components/saas/ProjectStageHeader';
import * as saasApi from '../services/saasApi';
import { ApiClientError } from '../services/saasApi';
import type {
  DatabaseConnectionSummary,
  EREntity,
  ERModelPayload,
  ERRelationship,
  ProjectDetailData,
} from '../types/saas';
import { useRouter } from '../utils/router';

const PG_TYPE_OPTIONS = [
  'SERIAL',
  'BIGSERIAL',
  'INTEGER',
  'BIGINT',
  'VARCHAR(100)',
  'VARCHAR(255)',
  'TEXT',
  'BOOLEAN',
  'DATE',
  'TIMESTAMP',
  'TIMESTAMPTZ',
  'NUMERIC(10, 2)',
  'DOUBLE PRECISION',
  'UUID',
];

export function ProjectClarifyPage({ projectId }: { projectId: string }) {
  const { navigate } = useRouter();
  const [detail, setDetail] = useState<ProjectDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const diagramUrl = useAuthenticatedDiagramUrl(projectId, Boolean(detail?.file));

  useEffect(() => {
    (async () => {
      try {
        const d = await saasApi.getProjectDetail(projectId);
        setDetail(d);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load clarification state.');
      } finally {
        setLoading(false);
      }
    })();
  }, [projectId]);

  const handleSubmit = async (answers: Record<string, string>) => {
    setSubmitting(true);
    setError(null);
    try {
      const updated = await saasApi.submitProjectClarifications(projectId, answers);
      setDetail(updated);
      if ((updated.er_model_state?.pending_questions?.length || 0) === 0) {
        navigate(`/projects/${projectId}/er-review`, true);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to submit clarifications.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading || submitting) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-slate-500 gap-2">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>{submitting ? 'Applying clarification answers...' : 'Loading clarification stage...'}</span>
      </div>
    );
  }

  const state = detail?.er_model_state;
  if (!detail || !state) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        No extracted ER model available yet. Upload a diagram first.
      </div>
    );
  }

  const mappedQuestions = state.pending_questions.map((q) => ({
    id: q.id,
    question: q.question,
    type: q.options.length > 0 ? ('choice' as const) : ('text' as const),
    options: q.options,
  }));

  const mappedLogs = state.logs.map((msg, i) => ({
    step: `Stage ${i + 1}`,
    tool: state.source_provider,
    message: msg,
    timestamp: state.updated_at,
  }));

  return (
    <div className="space-y-6">
      <ProjectStageHeader project={detail.project} activeStage="clarify" />

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {mappedQuestions.length === 0 ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-emerald-900">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            <span>No remaining ambiguities require clarification. Ready for ER Model Review.</span>
          </div>
          <button
            type="button"
            onClick={() => navigate(`/projects/${projectId}/er-review`)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            <span>Open ER Model Review</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <Step3Clarification
          previewUrl={diagramUrl}
          fileName={detail.file?.original_filename}
          questions={mappedQuestions}
          logs={mappedLogs}
          onSubmitClarifications={handleSubmit}
        />
      )}
    </div>
  );
}

export function ProjectERReviewPage({ projectId }: { projectId: string }) {
  const { navigate } = useRouter();
  const [detail, setDetail] = useState<ProjectDetailData | null>(null);
  const [connections, setConnections] = useState<DatabaseConnectionSummary[]>([]);
  const [erModel, setErModel] = useState<ERModelPayload>({ entities: [], relationships: [] });
  const [connectionId, setConnectionId] = useState('');
  const [targetSchema, setTargetSchema] = useState('public');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [compiling, setCompiling] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const diagramUrl = useAuthenticatedDiagramUrl(projectId, Boolean(detail?.file));

  useEffect(() => {
    (async () => {
      try {
        const [d, conns] = await Promise.all([
          saasApi.getProjectDetail(projectId),
          saasApi.listConnections(),
        ]);
        setDetail(d);
        setConnections(conns);
        if (d.er_model_state?.er_model) {
          setErModel(d.er_model_state.er_model);
        }
        setConnectionId(d.project.connection_id || conns.find((c) => c.is_default)?.id || '');
        setTargetSchema(d.project.target_schema || 'public');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load ER model.');
      } finally {
        setLoading(false);
      }
    })();
  }, [projectId]);

  const updateEntity = (idx: number, updater: (e: EREntity) => EREntity) => {
    setErModel((prev) => ({
      ...prev,
      entities: prev.entities.map((e, i) => (i === idx ? updater(e) : e)),
    }));
  };

  const addEntity = () => {
    setErModel((prev) => ({
      ...prev,
      entities: [
        ...prev.entities,
        {
          name: `Entity_${prev.entities.length + 1}`,
          attributes: [
            { name: 'id', type: 'SERIAL', primary_key: true, nullable: false, unique: false },
          ],
        },
      ],
    }));
  };

  const removeEntity = (idx: number) => {
    setErModel((prev) => ({
      ...prev,
      entities: prev.entities.filter((_, i) => i !== idx),
    }));
  };

  const updateRelationship = (idx: number, patch: Partial<ERRelationship>) => {
    setErModel((prev) => ({
      ...prev,
      relationships: prev.relationships.map((r, i) => (i === idx ? { ...r, ...patch } : r)),
    }));
  };

  const addRelationship = () => {
    const first = erModel.entities[0]?.name || '';
    const second = erModel.entities[1]?.name || first;
    setErModel((prev) => ({
      ...prev,
      relationships: [
        ...prev.relationships,
        { name: 'relates_to', entity_a: first, entity_b: second, cardinality: '1:N' },
      ],
    }));
  };

  const handleSaveOnly = async () => {
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const updated = await saasApi.saveProjectERModel(projectId, erModel);
      setDetail(updated);
      setSavedNotice(`Saved ER model version ${updated.er_model_state?.version}.`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Validation failed while saving ER model.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAndCompile = async () => {
    if (!connectionId) {
      setError('Select a saved PostgreSQL database connection first.');
      return;
    }
    setCompiling(true);
    setError(null);
    try {
      await saasApi.saveProjectERModel(projectId, erModel);
      await saasApi.generateProjectPreview(projectId, {
        connection_id: connectionId,
        target_schema: targetSchema.trim(),
      });
      navigate(`/projects/${projectId}/preview`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to compile SQL preview.');
    } finally {
      setCompiling(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-slate-500 gap-2">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>Loading ER Model Review...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {detail && <ProjectStageHeader project={detail.project} activeStage="er-review" />}

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {savedNotice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4" />
          <span>{savedNotice}</span>
        </div>
      )}

      {/* Diagram reference + Target compile bar */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {diagramUrl && (
          <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-2">
            <p className="text-xs font-bold text-slate-700 uppercase tracking-wide">Reference Sketch</p>
            <img
              src={diagramUrl}
              alt="Uploaded ER reference"
              className="max-h-64 w-full object-contain rounded border border-slate-100"
            />
          </div>
        )}

        <div className={`${diagramUrl ? 'lg:col-span-8' : 'lg:col-span-12'} rounded-xl border border-slate-200 bg-white p-5 space-y-4`}>
          <h2 className="text-sm font-bold text-slate-900">SQL Compilation Target</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Target Connection</label>
              <select
                value={connectionId}
                onChange={(e) => setConnectionId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                <option value="">-- Choose PostgreSQL Connection --</option>
                {connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.database_name})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Target Schema</label>
              <input
                type="text"
                value={targetSchema}
                onChange={(e) => setTargetSchema(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveOnly}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              <span>Save ER Draft</span>
            </button>
            <button
              type="button"
              disabled={compiling}
              onClick={handleSaveAndCompile}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              {compiling && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Compile SQL Preview</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Entities Editor */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">Entities & Attributes ({erModel.entities.length})</h2>
          <button
            type="button"
            onClick={addEntity}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Entity</span>
          </button>
        </div>

        <div className="space-y-4">
          {erModel.entities.map((entity, entIdx) => (
            <div key={entIdx} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
                <input
                  type="text"
                  value={entity.name}
                  onChange={(e) => updateEntity(entIdx, (prev) => ({ ...prev, name: e.target.value }))}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-sm font-bold text-slate-900"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      updateEntity(entIdx, (prev) => ({
                        ...prev,
                        attributes: [
                          ...prev.attributes,
                          { name: 'new_col', type: 'VARCHAR(100)', primary_key: false, nullable: true, unique: false },
                        ],
                      }))
                    }
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Attribute</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => removeEntity(entIdx)}
                    aria-label={`Remove ${entity.name}`}
                    className="rounded border border-slate-200 p-1 text-slate-500 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="border-b border-slate-200 bg-white text-slate-500 uppercase">
                    <tr>
                      <th className="px-4 py-2 text-left">Column Name</th>
                      <th className="px-4 py-2 text-left">PostgreSQL Type</th>
                      <th className="px-3 py-2 text-center">PK</th>
                      <th className="px-3 py-2 text-center">Nullable</th>
                      <th className="px-3 py-2 text-center">Unique</th>
                      <th className="px-3 py-2"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {entity.attributes.map((attr, attrIdx) => (
                      <tr key={attrIdx}>
                        <td className="px-4 py-2">
                          <input
                            type="text"
                            value={attr.name}
                            onChange={(e) =>
                              updateEntity(entIdx, (prev) => ({
                                ...prev,
                                attributes: prev.attributes.map((a, i) =>
                                  i === attrIdx ? { ...a, name: e.target.value } : a,
                                ),
                              }))
                            }
                            className="w-full rounded border border-slate-300 px-2 py-1 font-mono text-xs"
                          />
                        </td>
                        <td className="px-4 py-2">
                          <input
                            type="text"
                            list={`pg-types-${entIdx}-${attrIdx}`}
                            value={attr.type}
                            onChange={(e) =>
                              updateEntity(entIdx, (prev) => ({
                                ...prev,
                                attributes: prev.attributes.map((a, i) =>
                                  i === attrIdx ? { ...a, type: e.target.value } : a,
                                ),
                              }))
                            }
                            className="w-full rounded border border-slate-300 px-2 py-1 font-mono text-xs"
                          />
                          <datalist id={`pg-types-${entIdx}-${attrIdx}`}>
                            {PG_TYPE_OPTIONS.map((t) => (
                              <option key={t} value={t} />
                            ))}
                          </datalist>
                        </td>
                        <td className="px-3 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={attr.primary_key}
                            onChange={(e) =>
                              updateEntity(entIdx, (prev) => ({
                                ...prev,
                                attributes: prev.attributes.map((a, i) =>
                                  i === attrIdx
                                    ? { ...a, primary_key: e.target.checked, nullable: e.target.checked ? false : a.nullable }
                                    : a,
                                ),
                              }))
                            }
                          />
                        </td>
                        <td className="px-3 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={attr.nullable}
                            disabled={attr.primary_key}
                            onChange={(e) =>
                              updateEntity(entIdx, (prev) => ({
                                ...prev,
                                attributes: prev.attributes.map((a, i) =>
                                  i === attrIdx ? { ...a, nullable: e.target.checked } : a,
                                ),
                              }))
                            }
                          />
                        </td>
                        <td className="px-3 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={attr.unique}
                            onChange={(e) =>
                              updateEntity(entIdx, (prev) => ({
                                ...prev,
                                attributes: prev.attributes.map((a, i) =>
                                  i === attrIdx ? { ...a, unique: e.target.checked } : a,
                                ),
                              }))
                            }
                          />
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              updateEntity(entIdx, (prev) => ({
                                ...prev,
                                attributes: prev.attributes.filter((_, i) => i !== attrIdx),
                              }))
                            }
                            className="text-slate-400 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Relationships Editor */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">Relationships ({erModel.relationships.length})</h2>
          <button
            type="button"
            onClick={addRelationship}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Relationship</span>
          </button>
        </div>

        <div className="space-y-2.5">
          {erModel.relationships.map((rel, relIdx) => (
            <div
              key={relIdx}
              className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 gap-3 sm:grid-cols-5 items-center"
            >
              <input
                type="text"
                value={rel.name}
                onChange={(e) => updateRelationship(relIdx, { name: e.target.value })}
                placeholder="Relationship name"
                className="rounded border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
              />
              <select
                value={rel.entity_a}
                onChange={(e) => updateRelationship(relIdx, { entity_a: e.target.value })}
                className="rounded border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
              >
                {erModel.entities.map((ent) => (
                  <option key={ent.name} value={ent.name}>
                    {ent.name}
                  </option>
                ))}
              </select>
              <select
                value={rel.cardinality}
                onChange={(e) =>
                  updateRelationship(relIdx, {
                    cardinality: e.target.value as ERRelationship['cardinality'],
                  })
                }
                className="rounded border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
              >
                <option value="1:N">1:N</option>
                <option value="N:1">N:1</option>
                <option value="M:N">M:N (junction table)</option>
                <option value="1:1">1:1</option>
              </select>
              <select
                value={rel.entity_b}
                onChange={(e) => updateRelationship(relIdx, { entity_b: e.target.value })}
                className="rounded border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
              >
                {erModel.entities.map((ent) => (
                  <option key={ent.name} value={ent.name}>
                    {ent.name}
                  </option>
                ))}
              </select>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    setErModel((prev) => ({
                      ...prev,
                      relationships: prev.relationships.filter((_, i) => i !== relIdx),
                    }))
                  }
                  className="rounded border border-slate-200 p-1.5 text-slate-500 hover:text-red-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
