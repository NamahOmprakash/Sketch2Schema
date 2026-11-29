import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Database,
  FileImage,
  ImagePlus,
  Loader2,
  Trash2,
  Upload,
} from 'lucide-react';
import { SAMPLE_DIAGRAMS, type SampleDiagram } from '../data/sampleDiagrams';
import { listSchemas } from '../services/api';
import type { WorkflowMode } from '../types/workflow';
import { formatFileSize, validateUploadForm } from '../utils/sqlHelpers';

type Step1UploadProps = {
  mode: WorkflowMode;
  onModeChange: (mode: WorkflowMode) => void;
  file: File | null;
  previewUrl: string | null;
  onFileSelect: (file: File | null, previewUrl: string | null) => void;
  targetSchema: string;
  onTargetSchemaChange: (value: string) => void;
  notes: string;
  onNotesChange: (value: string) => void;
  dbConnectionUrl: string;
  onDbConnectionUrlChange: (value: string) => void;
  onSubmit: () => void;
};

export function Step1Upload({
  mode,
  onModeChange,
  file,
  previewUrl,
  onFileSelect,
  targetSchema,
  onTargetSchemaChange,
  notes,
  onNotesChange,
  dbConnectionUrl,
  onDbConnectionUrlChange,
  onSubmit,
}: Step1UploadProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [schemas, setSchemas] = useState<string[]>([]);
  const [schemasLoading, setSchemasLoading] = useState(false);
  const [schemasFailed, setSchemasFailed] = useState(false);
  const [manualSchemaInput, setManualSchemaInput] = useState(false);
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (mode !== 'update') return;
    let cancelled = false;

    const load = async () => {
      setSchemasLoading(true);
      setSchemasFailed(false);
      try {
        const res = await listSchemas();
        if (cancelled) return;
        setSchemas(res.schemas);
        if (res.schemas.length > 0 && !targetSchema.trim()) {
          onTargetSchemaChange(res.schemas[0]);
        }
        if (res.schemas.length === 0) {
          setManualSchemaInput(true);
        }
      } catch {
        if (cancelled) return;
        setSchemasFailed(true);
        setManualSchemaInput(true);
      } finally {
        if (!cancelled) {
          setSchemasLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const attachFile = (nextFile: File) => {
    const objectUrl = URL.createObjectURL(nextFile);
    onFileSelect(nextFile, objectUrl);
    setFormErrors((prev) => {
      const next = { ...prev };
      delete next.file;
      return next;
    });
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    if (picked) {
      attachFile(picked);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      attachFile(dropped);
    }
  };

  const handleLoadSample = async (sample: SampleDiagram) => {
    setLoadingSampleId(sample.id);
    try {
      const response = await fetch(sample.imageUrl);
      const blob = await response.blob();
      const sampleFile = new File([blob], sample.filename, {
        type: blob.type || 'image/jpeg',
      });
      onFileSelect(sampleFile, sample.imageUrl);
      if (mode === 'create' && !targetSchema.trim()) {
        onTargetSchemaChange(sample.defaultSchema);
      } else if (mode === 'update') {
        if (schemas.includes(sample.defaultSchema)) {
          onTargetSchemaChange(sample.defaultSchema);
        }
        if (sample.defaultNotes && !notes.trim()) {
          onNotesChange(sample.defaultNotes);
        }
      }
      setFormErrors((prev) => {
        const next = { ...prev };
        delete next.file;
        return next;
      });
    } catch {
      const fallbackFile = new File(['sample'], sample.filename, {
        type: 'image/jpeg',
      });
      onFileSelect(fallbackFile, sample.imageUrl);
    } finally {
      setLoadingSampleId(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateUploadForm({
      file,
      mode,
      targetSchema,
      dbConnectionUrl,
    });
    if (!validation.valid) {
      setFormErrors(validation.errors);
      return;
    }
    setFormErrors({});
    onSubmit();
  };

  const showSchemaDropdown =
    mode === 'update' && !manualSchemaInput && !schemasFailed && schemas.length > 0;

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-8">
      {/* Page Title & 2-Mode Segmented Control */}
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between border-b border-slate-200 pb-6">
        <div className="space-y-1.5 max-w-2xl">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Upload Hand-Drawn ER Diagram
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Upload a Chen notation sketch to extract entities, resolve ambiguities, approve
            PostgreSQL DDL, and verify constraints automatically.
          </p>
        </div>

        {/* 2-Mode Toggle */}
        <div
          role="tablist"
          aria-label="Database operation mode"
          className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1 shrink-0 self-start sm:self-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'create'}
            onClick={() => {
              onModeChange('create');
              setFormErrors({});
            }}
            className={`rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
              mode === 'create'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Create New Database
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'update'}
            onClick={() => {
              onModeChange('update');
              setFormErrors({});
            }}
            className={`rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
              mode === 'update'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Update Existing Database
          </button>
        </div>
      </div>

      {/* Main 2-Column Workspace Grid */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
        {/* Left Column: Diagram Dropzone & Sample Sketches */}
        <div className="lg:col-span-7 space-y-6">
          <div className="space-y-2">
            <label
              htmlFor="er-diagram-input"
              className="block text-sm font-semibold text-slate-900"
            >
              ER Diagram Photo (JPG or PNG)
            </label>

            <input
              ref={fileInputRef}
              id="er-diagram-input"
              type="file"
              accept="image/jpeg,image/png,.jpg,.jpeg,.png"
              onChange={handleFileInputChange}
              className="sr-only"
            />

            {!file || !previewUrl ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`rounded-xl border-2 border-dashed p-8 text-center transition-colors ${
                  isDragging
                    ? 'border-blue-600 bg-blue-50/50'
                    : formErrors.file
                    ? 'border-red-400 bg-red-50/30'
                    : 'border-slate-300 bg-white hover:border-slate-400'
                }`}
              >
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                  <Upload className="h-5 w-5" />
                </div>
                <p className="mt-4 text-sm font-semibold text-slate-900">
                  Drag and drop your Chen ER diagram photo here
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Clear top-down notebook or whiteboard photos work best · JPG or PNG
                </p>
                <div className="mt-5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    <ImagePlus className="h-4 w-4 text-slate-500" />
                    <span>Browse Image File</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="relative flex aspect-[4/3] w-full items-center justify-center bg-slate-100 overflow-hidden">
                  {brokenImages[previewUrl] ? (
                    <div className="flex flex-col items-center gap-2 text-slate-500 p-6">
                      <FileImage className="h-8 w-8" />
                      <span className="text-xs font-medium">{file.name}</span>
                    </div>
                  ) : (
                    <img
                      src={previewUrl}
                      alt={`Uploaded ER diagram preview: ${file.name}`}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setBrokenImages((prev) => ({ ...prev, [previewUrl]: true }))
                      }
                      className="h-full w-full object-contain"
                    />
                  )}
                </div>
                <div className="flex items-center justify-between gap-4 border-t border-slate-200 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">
                      {file.name}
                    </p>
                    <p className="text-xs text-slate-500 font-mono tabular-nums">
                      {formatFileSize(file.size)} · Ready for extraction
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      onClick={() => onFileSelect(null, null)}
                      aria-label={`Remove ${file.name}`}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {formErrors.file && (
              <p role="alert" className="flex items-center gap-1.5 text-xs font-medium text-red-600">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{formErrors.file}</span>
              </p>
            )}
          </div>

          {/* Sample Sketches for 1-Click Demo / Viva */}
          <div className="space-y-3 pt-2">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-xs font-semibold text-slate-700">
                Or load a sample hand-drawn diagram
              </h2>
              <span className="text-xs text-slate-500">
                Click any sketch to populate uploader
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {SAMPLE_DIAGRAMS.map((sample) => {
                const isSelected = file?.name === sample.filename;
                const isLoading = loadingSampleId === sample.id;

                return (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => handleLoadSample(sample)}
                    disabled={isLoading}
                    className={`group flex flex-col overflow-hidden rounded-lg border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/40'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-100">
                      {brokenImages[sample.imageUrl] ? (
                        <div className="flex h-full w-full items-center justify-center text-slate-400">
                          <FileImage className="h-6 w-6" />
                        </div>
                      ) : (
                        <img
                          src={sample.imageUrl}
                          alt={sample.title}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setBrokenImages((prev) => ({
                              ...prev,
                              [sample.imageUrl]: true,
                            }))
                          }
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                        />
                      )}
                    </div>
                    <div className="p-3 space-y-1">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {isLoading ? 'Loading sample...' : sample.title}
                      </p>
                      <p className="text-[11px] leading-snug text-slate-500">
                        {sample.subtitle}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Column: Schema Configuration & Submit */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6 space-y-6">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">
              {mode === 'create' ? 'New Schema Settings' : 'Target Migration Settings'}
            </h2>
            <p className="text-xs text-slate-500">
              {mode === 'create'
                ? 'Compiles fresh CREATE SCHEMA and CREATE TABLE statements.'
                : 'Compares your sketch against an existing PostgreSQL schema to emit migration DDL.'}
            </p>
          </div>

          {/* Target Schema Field */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="target-schema-input"
                className="block text-sm font-medium text-slate-900"
              >
                {mode === 'create' ? (
                  <>
                    Target Schema / Project Name{' '}
                    <span className="font-normal text-slate-400">(optional)</span>
                  </>
                ) : (
                  'Target Schema'
                )}
              </label>

              {mode === 'update' && schemas.length > 0 && !schemasFailed && (
                <button
                  type="button"
                  onClick={() => setManualSchemaInput((prev) => !prev)}
                  className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap shrink-0"
                >
                  {manualSchemaInput ? 'Choose from list' : 'Type manually'}
                </button>
              )}
            </div>

            {mode === 'update' && schemasLoading ? (
              <div className="flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Loading existing schemas from /api/schemas...</span>
              </div>
            ) : showSchemaDropdown ? (
              <div className="relative">
                <Database className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <select
                  id="target-schema-input"
                  value={targetSchema}
                  onChange={(e) => {
                    onTargetSchemaChange(e.target.value);
                    setFormErrors((prev) => {
                      const next = { ...prev };
                      delete next.targetSchema;
                      return next;
                    });
                  }}
                  className="w-full appearance-none rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-9 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                >
                  {schemas.map((schema) => (
                    <option key={schema} value={schema}>
                      {schema}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              </div>
            ) : (
              <input
                id="target-schema-input"
                type="text"
                value={targetSchema}
                onChange={(e) => {
                  onTargetSchemaChange(e.target.value);
                  setFormErrors((prev) => {
                    const next = { ...prev };
                    delete next.targetSchema;
                    return next;
                  });
                }}
                placeholder={mode === 'create' ? 'e.g. college_db' : 'Enter existing schema name'}
                className={`w-full rounded-lg border bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                  formErrors.targetSchema
                    ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20'
                    : 'border-slate-300 focus:border-blue-600 focus:ring-blue-600/20'
                }`}
              />
            )}

            {mode === 'update' && schemasFailed && (
              <p className="text-xs text-amber-700">
                Could not reach GET /api/schemas. Enter the target schema name manually.
              </p>
            )}

            {formErrors.targetSchema && (
              <p role="alert" className="flex items-center gap-1.5 text-xs font-medium text-red-600">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{formErrors.targetSchema}</span>
              </p>
            )}
          </div>

          {/* Update Mode Change Notes */}
          {mode === 'update' && (
            <div className="space-y-2">
              <label
                htmlFor="change-notes-input"
                className="block text-sm font-medium text-slate-900"
              >
                Change Notes <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <textarea
                id="change-notes-input"
                rows={3}
                value={notes}
                onChange={(e) => onNotesChange(e.target.value)}
                placeholder="e.g. Add Department table linked to Student"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
          )}

          {/* Collapsible Advanced: Custom DB Connection */}
          <div className="border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => setShowAdvanced((prev) => !prev)}
              aria-expanded={showAdvanced}
              className="flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
            >
              {showAdvanced ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <span>Advanced: Custom DB Connection</span>
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-2">
                <label
                  htmlFor="db-connection-url"
                  className="block text-xs font-medium text-slate-700"
                >
                  PostgreSQL Connection URL{' '}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="db-connection-url"
                  type="text"
                  value={dbConnectionUrl}
                  onChange={(e) => {
                    onDbConnectionUrlChange(e.target.value);
                    setFormErrors((prev) => {
                      const next = { ...prev };
                      delete next.dbConnectionUrl;
                      return next;
                    });
                  }}
                  placeholder="postgresql://user:password@localhost:5432/postgres"
                  className={`w-full rounded-lg border bg-white px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                    formErrors.dbConnectionUrl
                      ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20'
                      : 'border-slate-300 focus:border-blue-600 focus:ring-blue-600/20'
                  }`}
                />
                {formErrors.dbConnectionUrl && (
                  <p role="alert" className="text-xs font-medium text-red-600">
                    {formErrors.dbConnectionUrl}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Primary CTA */}
          <div className="pt-2 space-y-2.5">
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
            >
              <span>Analyze Diagram</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            <p className="text-center text-xs text-slate-500">
              No SQL is executed until you review and approve the generated DDL.
            </p>
          </div>
        </div>
      </div>
    </form>
  );
}
