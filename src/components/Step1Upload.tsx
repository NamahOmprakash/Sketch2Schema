import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Database,
  Eye,
  EyeOff,
  FileImage,
  ImagePlus,
  KeyRound,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';
import { SAMPLE_DIAGRAMS, type SampleDiagram } from '../data/sampleDiagrams';
import { listSchemas } from '../services/api';
import type { DatabaseConnectionSummary } from '../types/saas';
import type { AIModelConfig, WorkflowMode } from '../types/workflow';
import {
  formatFileSize,
  generateStrongPassword,
  validateUploadForm,
} from '../utils/sqlHelpers';
import { SecurityCamera3D } from './SecurityCamera3D';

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
  createDbUser: boolean;
  onCreateDbUserChange: (enabled: boolean) => void;
  dbUsername: string;
  onDbUsernameChange: (value: string) => void;
  dbPassword: string;
  onDbPasswordChange: (value: string) => void;
  dbConnectionUrl: string;
  onDbConnectionUrlChange: (value: string) => void;
  isLiveBackend?: boolean;
  isAuthenticated?: boolean;
  connections?: DatabaseConnectionSummary[];
  selectedConnectionId?: string;
  onSelectConnectionId?: (id: string) => void;
  onOpenConnections?: () => void;
  aiConfig?: AIModelConfig;
  serverAiLabel?: string;
  needsUserAiKey?: boolean;
  onOpenAIModal?: () => void;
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
  createDbUser,
  onCreateDbUserChange,
  dbUsername,
  onDbUsernameChange,
  dbPassword,
  onDbPasswordChange,
  dbConnectionUrl,
  onDbConnectionUrlChange,
  isLiveBackend = false,
  isAuthenticated = false,
  connections = [],
  selectedConnectionId = '',
  onSelectConnectionId,
  onOpenConnections,
  aiConfig,
  serverAiLabel,
  needsUserAiKey = false,
  onOpenAIModal,
  onSubmit,
}: Step1UploadProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [copiedPassword, setCopiedPassword] = useState(false);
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
        const res = await listSchemas(selectedConnectionId || undefined);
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
  }, [mode, selectedConnectionId]);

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

  const handleGeneratePassword = () => {
    const generated = generateStrongPassword(16);
    onDbPasswordChange(generated);
    setShowPassword(true);
    setFormErrors((prev) => {
      const next = { ...prev };
      delete next.dbPassword;
      return next;
    });
  };

  const handleCopyPassword = async () => {
    if (!dbPassword) return;
    try {
      await navigator.clipboard.writeText(dbPassword);
      setCopiedPassword(true);
      window.setTimeout(() => setCopiedPassword(false), 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateUploadForm({
      file,
      mode,
      targetSchema,
      dbConnectionUrl,
      createDbUser,
      dbUsername,
      dbPassword,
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
    <form onSubmit={handleSubmit} noValidate className="space-y-6">
      {/* Vacua-inspired Minimalist Sculptural Hero Header with Cursor-Tracking 3D Security Camera */}
      <section className="grid grid-cols-1 gap-6 border-b border-white/[0.08] pb-6 md:grid-cols-12 md:items-center">
        <div className="md:col-span-7 space-y-4">
          <div className="space-y-3 max-w-2xl">
            <p className="font-mono text-xs tracking-[0.14em] text-[#78E3F5]">
              Chen ER Notation · Deterministic PostgreSQL Compiler
            </p>
            <h1 className="text-3xl font-semibold tracking-[-0.035em] sm:text-4xl lg:text-[3.1rem] leading-[1.04]">
              <span className="block text-[#E9EEEF]">Hand-drawn sketch,</span>
              <span className="block text-[#7E8D97]">made relational.</span>
            </h1>
            <p className="text-sm text-[#8896A0] leading-relaxed max-w-xl">
              Upload a notebook or whiteboard ER diagram to extract entities, resolve ambiguities
              interactively, review PostgreSQL DDL, and verify constraints with autonomous self-repair.
            </p>
          </div>

          {/* 2-Mode Precision Segmented Control */}
          <div className="space-y-1.5">
            <span className="block font-mono text-[11px] tracking-[0.08em] text-[#7E8D97]">
              Operation Mode
            </span>
            <div
              role="tablist"
              aria-label="Database operation mode"
              className="inline-flex w-full sm:w-auto rounded-[2px] border border-white/[0.12] bg-[#0D1115] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'create'}
                onClick={() => {
                  onModeChange('create');
                  setFormErrors({});
                }}
                className={`flex-1 sm:flex-none rounded-[2px] px-2.5 sm:px-4 py-1.5 sm:py-2 font-mono text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5] ${
                  mode === 'create'
                    ? 'bg-[#78E3F5] text-[#080A0C]'
                    : 'text-[#8896A0] hover:text-[#E9EEEF]'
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
                className={`flex-1 sm:flex-none rounded-[2px] px-2.5 sm:px-4 py-1.5 sm:py-2 font-mono text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5] ${
                  mode === 'update'
                    ? 'bg-[#78E3F5] text-[#080A0C]'
                    : 'text-[#8896A0] hover:text-[#E9EEEF]'
                }`}
              >
                Update Existing Database
              </button>
            </div>
          </div>
        </div>

        {/* Right Hero Flank: Interactive Cursor-Tracking 3D Sci-Fi Security Camera */}
        <div className="md:col-span-5 flex items-center justify-center md:justify-end">
          <SecurityCamera3D className="h-[190px] w-full max-w-[320px] sm:h-[215px] sm:max-w-[350px] md:h-[240px] md:max-w-[380px] lg:h-[260px] lg:max-w-[420px]" />
        </div>
      </section>

      {/* Main 2-Column Upload & Configuration Workbench */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-12 items-start">
        {/* Left Column: Diagram Dropzone & Sample Sketches */}
        <div className="md:col-span-7 space-y-5">
          <div className="space-y-2.5">
            <label
              htmlFor="er-diagram-input"
              className="block text-sm font-semibold text-[#E9EEEF]"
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
                className={`rounded-[2px] border border-dashed p-6 sm:p-7 text-center transition-colors ${
                  isDragging
                    ? 'border-[#78E3F5] bg-[#78E3F5]/[0.06]'
                    : formErrors.file
                    ? 'border-red-500/70 bg-red-500/[0.04]'
                    : 'border-white/[0.16] bg-[#0D1115] hover:border-[#78E3F5]/45'
                }`}
              >
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[2px] border border-white/[0.1] bg-[#12181F] text-[#78E3F5]">
                  <Upload className="h-5 w-5" />
                </div>
                <p className="mt-4 text-sm font-semibold text-[#E9EEEF]">
                  Drag and drop your Chen ER diagram photo here
                </p>
                <p className="mt-1 text-xs text-[#8896A0]">
                  Clear top-down notebook or whiteboard photos work best · JPG or PNG
                </p>
                <div className="mt-5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-[2px] border border-white/[0.16] bg-[#12181F] px-4 py-2 font-mono text-xs font-medium text-[#E9EEEF] hover:border-[#78E3F5]/60 hover:text-[#78E3F5] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5]"
                  >
                    <ImagePlus className="h-4 w-4 text-[#78E3F5]" />
                    <span>Browse Image File</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-hidden rounded-[2px] border border-white/[0.1] bg-[#0D1115]">
                <div className="relative flex aspect-[4/3] w-full items-center justify-center bg-[#080A0C] overflow-hidden">
                  {brokenImages[previewUrl] ? (
                    <div className="flex flex-col items-center gap-2 text-[#8896A0] p-6">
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
                <div className="flex items-center justify-between gap-4 border-t border-white/[0.08] px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#E9EEEF] truncate">
                      {file.name}
                    </p>
                    <p className="text-xs text-[#8896A0] font-mono tabular-nums">
                      {formatFileSize(file.size)} · Ready for extraction
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="rounded-[2px] border border-white/[0.14] bg-[#12181F] px-3 py-1.5 font-mono text-xs font-medium text-[#E9EEEF] hover:border-[#78E3F5]/55 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5]"
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      onClick={() => onFileSelect(null, null)}
                      aria-label={`Remove ${file.name}`}
                      className="inline-flex items-center gap-1 rounded-[2px] border border-red-500/35 bg-red-500/10 px-2.5 py-1.5 font-mono text-xs font-medium text-red-400 hover:bg-red-500/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {formErrors.file && (
              <p role="alert" className="flex items-center gap-1.5 text-xs font-medium text-red-400">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{formErrors.file}</span>
              </p>
            )}
          </div>

          {/* Sample Sketches for 1-Click Demo / Viva */}
          <div className="space-y-3 pt-1">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#E9EEEF]">
                Or load a sample hand-drawn diagram
              </h2>
              <span className="text-xs text-[#8896A0]">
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
                    className={`group flex flex-col overflow-hidden rounded-[2px] border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5] ${
                      isSelected
                        ? 'border-[#78E3F5] bg-[#12181F]'
                        : 'border-white/[0.08] bg-[#0D1115] hover:border-white/25'
                    }`}
                  >
                    <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#080A0C]">
                      {brokenImages[sample.imageUrl] ? (
                        <div className="flex h-full w-full items-center justify-center text-[#5E6E78]">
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
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                        />
                      )}
                    </div>
                    <div className="p-3 space-y-1">
                      <p className="text-xs font-semibold text-[#E9EEEF] truncate">
                        {isLoading ? 'Loading sample...' : sample.title}
                      </p>
                      <p className="text-[11px] leading-snug text-[#8896A0]">
                        {sample.subtitle}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Column: Schema, PostgreSQL User & Password Configuration, and Submit */}
        <div className="md:col-span-5 rounded-[2px] border border-white/[0.08] bg-[#0D1115] p-5 sm:p-6 space-y-5">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#E9EEEF]">
              {mode === 'create' ? 'New Schema Settings' : 'Target Migration Settings'}
            </h2>
            <p className="text-xs text-[#8896A0]">
              {mode === 'create'
                ? 'Compiles fresh CREATE SCHEMA and CREATE TABLE statements.'
                : 'Compares your sketch against an existing PostgreSQL schema to emit migration DDL.'}
            </p>
          </div>

          {/* AI Engine Quick Selector (Local Qwen / BYOK / Server Default) */}
          {onOpenAIModal && (
            <div
              className={`space-y-2 rounded-[2px] border px-3 py-2.5 ${
                needsUserAiKey
                  ? 'border-amber-500/40 bg-amber-500/10'
                  : 'border-white/[0.08] bg-[#0A0D10]'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <Cpu
                    className={`h-3.5 w-3.5 shrink-0 ${
                      needsUserAiKey ? 'text-amber-300' : 'text-[#78E3F5]'
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-[#8896A0]">
                      AI Engine
                    </p>
                    <p className="font-mono text-xs text-[#E9EEEF] truncate">
                      {aiConfig?.mode === 'local_ollama'
                        ? `Local · ${aiConfig.vision_model} + ${aiConfig.reasoning_model}`
                        : aiConfig?.mode === 'byok'
                        ? `BYOK (${aiConfig.vision_provider}) · ${aiConfig.vision_model}`
                        : needsUserAiKey
                        ? 'Your API Key or Local Endpoint Required'
                        : serverAiLabel || 'Server Default'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onOpenAIModal}
                  className={`rounded-[2px] px-2.5 py-1 font-mono text-[11px] shrink-0 ${
                    needsUserAiKey
                      ? 'bg-[#78E3F5] text-[#080A0C] font-semibold hover:bg-[#9BEBF8]'
                      : 'border border-white/[0.14] bg-[#0D1115] text-[#78E3F5] hover:border-[#78E3F5]/60'
                  }`}
                >
                  {needsUserAiKey ? 'Add Key / Local' : 'Local / BYOK'}
                </button>
              </div>
              {needsUserAiKey && (
                <p className="text-[11px] leading-snug text-amber-200/90">
                  Add your own Gemini / Claude / OpenAI key or connect your local Ollama endpoint to analyze diagrams.
                </p>
              )}
            </div>
          )}

          {/* Saved Target Connection Selector (Live Backend when signed in) */}
          {isLiveBackend && isAuthenticated && (
            <div className="space-y-2 border-b border-white/[0.08] pb-4">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="saved-connection-select"
                  className="block text-xs font-medium text-[#E9EEEF]"
                >
                  Target Database Connection
                </label>
                {onOpenConnections && (
                  <button
                    type="button"
                    onClick={onOpenConnections}
                    className="font-mono text-[11px] text-[#78E3F5] hover:text-[#A3EEFA]"
                  >
                    {connections.length === 0 ? '+ Add Connection' : 'Manage DBs'}
                  </button>
                )}
              </div>
              {connections.length > 0 ? (
                <div className="relative">
                  <Database className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#78E3F5]" />
                  <select
                    id="saved-connection-select"
                    value={selectedConnectionId}
                    onChange={(e) => onSelectConnectionId?.(e.target.value)}
                    className="w-full appearance-none rounded-[2px] border border-white/[0.14] bg-[#0A0D10] py-2 pl-8 pr-8 font-mono text-xs text-[#E9EEEF] focus:border-[#78E3F5] focus:outline-none"
                  >
                    {connections.map((c) => (
                      <option key={c.id} value={c.id} className="bg-[#0D1115]">
                        {c.name} ({c.database_name}@{c.host}:{c.port})
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8896A0]" />
                </div>
              ) : (
                <p className="font-mono text-[11px] text-[#8896A0]">
                  No saved connection yet. Add one above or paste a URL under Advanced below.
                </p>
              )}
            </div>
          )}

          {/* Target Schema Field */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="target-schema-input"
                className="block text-sm font-medium text-[#E9EEEF]"
              >
                {mode === 'create' ? (
                  <>
                    Target Schema / Project Name{' '}
                    <span className="font-normal text-[#5E6E78]">(optional)</span>
                  </>
                ) : (
                  'Target Schema'
                )}
              </label>

              {mode === 'update' && schemas.length > 0 && !schemasFailed && (
                <button
                  type="button"
                  onClick={() => setManualSchemaInput((prev) => !prev)}
                  className="font-mono text-xs font-medium text-[#78E3F5] hover:text-[#A3EEFA] whitespace-nowrap shrink-0"
                >
                  {manualSchemaInput ? 'Choose from list' : 'Type manually'}
                </button>
              )}
            </div>

            {mode === 'update' && schemasLoading ? (
              <div className="flex h-10 items-center gap-2 rounded-[2px] border border-white/[0.08] bg-[#0A0D10] px-3 text-xs text-[#8896A0]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#78E3F5]" />
                <span>Loading existing schemas from /api/schemas...</span>
              </div>
            ) : showSchemaDropdown ? (
              <div className="relative">
                <Database className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#78E3F5]" />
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
                  className="w-full appearance-none rounded-[2px] border border-white/[0.14] bg-[#0A0D10] py-2.5 pl-9 pr-9 font-mono text-sm text-[#E9EEEF] focus:border-[#78E3F5] focus:outline-none focus:ring-2 focus:ring-[#78E3F5]/25"
                >
                  {schemas.map((schema) => (
                    <option key={schema} value={schema} className="bg-[#0D1115] text-[#E9EEEF]">
                      {schema}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8896A0]" />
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
                className={`w-full rounded-[2px] border bg-[#0A0D10] px-3.5 py-2.5 font-mono text-sm text-[#E9EEEF] placeholder:font-sans placeholder:text-[#5E6E78] focus:outline-none focus:ring-2 ${
                  formErrors.targetSchema
                    ? 'border-red-500/70 focus:border-red-400 focus:ring-red-400/20'
                    : 'border-white/[0.14] focus:border-[#78E3F5] focus:ring-[#78E3F5]/25'
                }`}
              />
            )}

            {mode === 'update' && schemasFailed && (
              <p className="text-xs text-amber-400">
                Could not reach GET /api/schemas. Enter the target schema name manually.
              </p>
            )}

            {formErrors.targetSchema && (
              <p role="alert" className="flex items-center gap-1.5 text-xs font-medium text-red-400">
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
                className="block text-sm font-medium text-[#E9EEEF]"
              >
                Change Notes <span className="font-normal text-[#5E6E78]">(optional)</span>
              </label>
              <textarea
                id="change-notes-input"
                rows={3}
                value={notes}
                onChange={(e) => onNotesChange(e.target.value)}
                placeholder="e.g. Add Department table linked to Student"
                className="w-full rounded-[2px] border border-white/[0.14] bg-[#0A0D10] px-3.5 py-2.5 text-sm text-[#E9EEEF] placeholder:text-[#5E6E78] focus:border-[#78E3F5] focus:outline-none focus:ring-2 focus:ring-[#78E3F5]/25"
              />
            </div>
          )}

          {/* PostgreSQL User & Password Provisioning Option */}
          <div className="border-t border-white/[0.08] pt-5 space-y-4">
            <label className="flex items-start gap-3 cursor-pointer select-none">
              <input
                id="create-pg-user-checkbox"
                type="checkbox"
                checked={createDbUser}
                onChange={(e) => {
                  const next = e.target.checked;
                  onCreateDbUserChange(next);
                  if (!next) {
                    setFormErrors((prev) => {
                      const copy = { ...prev };
                      delete copy.dbUsername;
                      delete copy.dbPassword;
                      return copy;
                    });
                  }
                }}
                className="mt-0.5 h-4 w-4 rounded-[2px] border-white/25 bg-[#0A0D10] accent-[#78E3F5]"
              />
              <span className="space-y-0.5">
                <span className="flex items-center gap-1.5 text-sm font-medium text-[#E9EEEF]">
                  <UserPlus className="h-3.5 w-3.5 text-[#78E3F5]" />
                  <span>Create New PostgreSQL User &amp; Password</span>
                </span>
                <span className="block text-xs text-[#8896A0]">
                  Provision a dedicated PostgreSQL login role with least-privilege grants on this schema.
                </span>
              </span>
            </label>

            {createDbUser && (
              <div className="space-y-3.5 border-t border-white/[0.06] pt-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="pg-username-input"
                    className="block text-xs font-medium text-[#E9EEEF]"
                  >
                    PostgreSQL Username
                  </label>
                  <input
                    id="pg-username-input"
                    type="text"
                    autoComplete="off"
                    value={dbUsername}
                    onChange={(e) => {
                      onDbUsernameChange(e.target.value);
                      setFormErrors((prev) => {
                        const next = { ...prev };
                        delete next.dbUsername;
                        return next;
                      });
                    }}
                    placeholder="e.g. college_app_user"
                    className={`w-full rounded-[2px] border bg-[#0A0D10] px-3 py-2 font-mono text-xs text-[#E9EEEF] placeholder:font-sans placeholder:text-[#5E6E78] focus:outline-none focus:ring-2 ${
                      formErrors.dbUsername
                        ? 'border-red-500/70 focus:border-red-400 focus:ring-red-400/20'
                        : 'border-white/[0.14] focus:border-[#78E3F5] focus:ring-[#78E3F5]/25'
                    }`}
                  />
                  {formErrors.dbUsername && (
                    <p role="alert" className="flex items-center gap-1.5 text-xs font-medium text-red-400">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>{formErrors.dbUsername}</span>
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="pg-password-input"
                      className="block text-xs font-medium text-[#E9EEEF]"
                    >
                      PostgreSQL Password
                    </label>
                    <button
                      type="button"
                      onClick={handleGeneratePassword}
                      className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-[#78E3F5] hover:text-[#A3EEFA] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5] rounded-[2px]"
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>Generate strong password</span>
                    </button>
                  </div>

                  <div className="flex items-stretch gap-1.5">
                    <div className="relative flex-1">
                      <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5E6E78]" />
                      <input
                        id="pg-password-input"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={dbPassword}
                        onChange={(e) => {
                          onDbPasswordChange(e.target.value);
                          setFormErrors((prev) => {
                            const next = { ...prev };
                            delete next.dbPassword;
                            return next;
                          });
                        }}
                        placeholder="Minimum 8 characters"
                        className={`w-full rounded-[2px] border bg-[#0A0D10] py-2 pl-8 pr-9 font-mono text-xs text-[#E9EEEF] placeholder:font-sans placeholder:text-[#5E6E78] focus:outline-none focus:ring-2 ${
                          formErrors.dbPassword
                            ? 'border-red-500/70 focus:border-red-400 focus:ring-red-400/20'
                            : 'border-white/[0.14] focus:border-[#78E3F5] focus:ring-[#78E3F5]/25'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide PostgreSQL password' : 'Show PostgreSQL password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#8896A0] hover:text-[#E9EEEF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5] rounded-[2px]"
                      >
                        {showPassword ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyPassword}
                      disabled={!dbPassword}
                      aria-label="Copy PostgreSQL password"
                      className="inline-flex items-center justify-center rounded-[2px] border border-white/[0.14] bg-[#12181F] px-2.5 text-[#E9EEEF] hover:border-[#78E3F5]/55 hover:text-[#78E3F5] disabled:opacity-40 disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5]"
                    >
                      {copiedPassword ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>

                  {formErrors.dbPassword && (
                    <p role="alert" className="flex items-center gap-1.5 text-xs font-medium text-red-400">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>{formErrors.dbPassword}</span>
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Collapsible Advanced: Custom DB Connection */}
          <div className="border-t border-white/[0.08] pt-4">
            <button
              type="button"
              onClick={() => setShowAdvanced((prev) => !prev)}
              aria-expanded={showAdvanced}
              className="flex items-center gap-1.5 text-xs font-medium text-[#8896A0] hover:text-[#E9EEEF] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5] rounded-[2px]"
            >
              {showAdvanced ? (
                <ChevronDown className="h-3.5 w-3.5 text-[#78E3F5]" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-[#78E3F5]" />
              )}
              <span>Advanced: Custom DB Connection</span>
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-2">
                <label
                  htmlFor="db-connection-url"
                  className="block text-xs font-medium text-[#E9EEEF]"
                >
                  PostgreSQL Connection URL{' '}
                  <span className="font-normal text-[#5E6E78]">(optional)</span>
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
                  className={`w-full rounded-[2px] border bg-[#0A0D10] px-3 py-2 font-mono text-xs text-[#E9EEEF] placeholder:text-[#5E6E78] focus:outline-none focus:ring-2 ${
                    formErrors.dbConnectionUrl
                      ? 'border-red-500/70 focus:border-red-400 focus:ring-red-400/20'
                      : 'border-white/[0.14] focus:border-[#78E3F5] focus:ring-[#78E3F5]/25'
                  }`}
                />
                {formErrors.dbConnectionUrl && (
                  <p role="alert" className="text-xs font-medium text-red-400">
                    {formErrors.dbConnectionUrl}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Primary Vacua Ice-Cyan CTA */}
          <div className="pt-2 space-y-2.5">
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-2 rounded-[2px] bg-[#78E3F5] px-5 py-3 font-mono text-xs font-semibold tracking-[0.04em] text-[#080A0C] hover:bg-[#9BEBF8] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0D1115]"
            >
              <span>Analyze Diagram</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            <p className="text-center text-xs text-[#8896A0]">
              No SQL is executed until you review and approve the generated DDL.
            </p>
          </div>
        </div>
      </div>
    </form>
  );
}
