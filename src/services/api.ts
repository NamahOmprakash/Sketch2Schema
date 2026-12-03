import type {
  ERModelPayload,
  ExecutionResultData,
  ProjectDetailData,
  SqlPreviewSummary,
} from '../types/saas';
import type {
  AgentStepLog,
  AIModelConfig,
  ClarificationQuestion,
  CompletedResponse,
  ErSummary,
  ErrorResponse,
  NeedsApprovalResponse,
  NeedsClarificationResponse,
  SchemasResponse,
  UploadRequest,
  WorkflowMode,
  WorkflowResponse,
} from '../types/workflow';
import {
  mockAnalyzeDiagram,
  mockListSchemas,
  mockResumeWorkflow,
  type ProgressCallback,
} from './mockApi';
import * as saasApi from './saasApi';

const USE_MOCKS = (import.meta.env.VITE_USE_MOCKS ?? 'true') !== 'false';
const N8N_WEBHOOK_URL =
  import.meta.env.VITE_N8N_WEBHOOK_URL || 'http://localhost:5678/webhook/sketch2schema';

function resolveApiBase(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  if (typeof window === 'undefined') {
    return configured || 'http://localhost:8000';
  }
  const pageHost = window.location.hostname;
  const isLocalHost = pageHost === 'localhost' || pageHost === '127.0.0.1';
  if (!configured) {
    return isLocalHost ? `http://${pageHost}:8000` : '';
  }
  try {
    const parsed = new URL(configured);
    if (
      isLocalHost &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
      parsed.hostname !== pageHost
    ) {
      parsed.hostname = pageHost;
      return parsed.toString().replace(/\/+$/, '');
    }
  } catch {
    // Keep configured
  }
  return configured;
}

const API_BASE_URL = resolveApiBase();

export function isUsingMocks(): boolean {
  return USE_MOCKS;
}

function nowIso(): string {
  return new Date().toISOString();
}

function makeLog(step: string, tool: string, message: string): AgentStepLog {
  return { step, tool, message, timestamp: nowIso() };
}

function mapStringLogs(rawLogs: string[], fallbackTool: string): AgentStepLog[] {
  return rawLogs.map((msg, idx) => ({
    step: `Stage ${idx + 1}`,
    tool: fallbackTool,
    message: msg,
    timestamp: nowIso(),
  }));
}

export function mapERModelToSummary(erModel: ERModelPayload): ErSummary {
  return {
    entities: erModel.entities.map((ent) => {
      const pks = ent.attributes.filter((a) => a.primary_key).map((a) => a.name);
      return {
        name: ent.name,
        primary_key: pks.length > 0 ? pks.join(', ') : '(auto SERIAL)',
        attributes: ent.attributes.map((a) => `${a.name}: ${a.type}`),
      };
    }),
    relationships: erModel.relationships.map((rel) => ({
      from: rel.entity_a,
      to: rel.entity_b,
      cardinality: rel.cardinality,
    })),
  };
}

export function mapExecutionResultToCompleted(
  result: ExecutionResultData,
  logs: AgentStepLog[] = [],
): CompletedResponse {
  const v = result.verification;
  return {
    status: 'completed',
    job_id: result.preview_id || result.project_id,
    target_schema: result.target_schema || result.schema_name,
    sql_final: result.sql_final,
    verification: {
      valid_inserts: Boolean(v.valid_inserts),
      duplicate_pk_blocked: Boolean(v.duplicate_primary_key_blocked),
      bad_fk_blocked: v.invalid_foreign_key_blocked !== false,
      null_pk_blocked: Boolean(v.null_primary_key_blocked),
    },
    repair_attempts: [],
    tables: result.tables.map((t) => ({
      name: t.name,
      columns: t.columns.map((c) => c.name),
      sample_rows: (t.sample_rows || []).map((row) => {
        const cleanRow: Record<string, string | number> = {};
        for (const [k, val] of Object.entries(row)) {
          cleanRow[k] = typeof val === 'number' ? val : val === null || val === undefined ? '' : String(val);
        }
        return cleanRow;
      }),
    })),
    logs,
  };
}

function buildNeedsApprovalFromPreview(
  detail: ProjectDetailData,
  preview: SqlPreviewSummary,
  logs: AgentStepLog[],
): NeedsApprovalResponse {
  const erModel = detail.er_model_state?.er_model ?? { entities: [], relationships: [] };
  return {
    status: 'needs_approval',
    job_id: detail.project.id,
    resume_url: `direct://project/${encodeURIComponent(detail.project.id)}/approve/${encodeURIComponent(preview.preview_id)}/${encodeURIComponent(preview.sql_sha256)}`,
    mode: detail.project.mode === 'update' ? 'update' : 'create',
    target_schema: preview.target_schema,
    er_summary: mapERModelToSummary(erModel),
    sql_preview: preview.sql,
    warnings: [
      ...(detail.er_model_state?.warnings ?? []),
      ...(preview.warnings ?? []),
    ],
    logs,
    project_id: detail.project.id,
    preview_id: preview.preview_id,
    sql_sha256: preview.sql_sha256,
    connection_id: preview.connection_id ?? detail.project.connection_id,
    er_model: erModel,
  };
}

function mapClarificationResponse(
  detail: ProjectDetailData,
  logs: AgentStepLog[],
): NeedsClarificationResponse {
  const pending = detail.er_model_state?.pending_questions ?? [];
  const questions: ClarificationQuestion[] = pending.map((q) => ({
    id: q.id,
    question: q.question,
    type: q.options && q.options.length > 0 ? 'choice' : 'text',
    options: q.options && q.options.length > 0 ? q.options : undefined,
  }));
  return {
    status: 'needs_clarification',
    job_id: detail.project.id,
    resume_url: `direct://project/${encodeURIComponent(detail.project.id)}/clarify`,
    questions,
    logs,
  };
}

export function parsePostgresConnectionUrl(rawUrl: string): {
  host: string;
  port: number;
  database_name: string;
  username: string;
  password: string;
  ssl_mode: string;
} | null {
  try {
    const normalized = rawUrl.trim().replace(/^postgres:\/\//i, 'postgresql://');
    const url = new URL(normalized);
    const host = url.hostname;
    const port = url.port ? Number(url.port) : 5432;
    const database_name = url.pathname.replace(/^\/+/, '') || 'postgres';
    const username = decodeURIComponent(url.username || 'postgres');
    const password = decodeURIComponent(url.password || '');
    const ssl_mode = url.searchParams.get('sslmode') || 'disable';
    if (!host || !password) return null;
    return { host, port, database_name, username, password, ssl_mode };
  } catch {
    return null;
  }
}

function handleDirectApiError(err: unknown, logs: AgentStepLog[]): ErrorResponse {
  if (err instanceof saasApi.ApiClientError) {
    const requiresAuth = err.status === 401;
    const requiresConnection = err.errorCode === 'NO_CONNECTION_SELECTED';
    return {
      status: 'error',
      message: err.message,
      logs: [
        ...logs,
        makeLog('Backend Error', err.errorCode, `${err.message} (HTTP ${err.status})`),
      ],
      requiresAuth,
      requiresConnection,
    };
  }
  const msg = err instanceof Error ? err.message : 'Unexpected backend error.';
  return {
    status: 'error',
    message: msg,
    logs: [...logs, makeLog('Request Error', 'saas_api', msg)],
  };
}

export function buildAIRuntimeOverride(
  config?: AIModelConfig | null,
): Record<string, unknown> | null {
  if (!config || config.mode === 'server') {
    return null;
  }
  const out: Record<string, unknown> = {
    vision_provider: config.vision_provider,
    vision_model: config.vision_model.trim(),
    reasoning_provider: config.reasoning_provider,
    reasoning_model: config.reasoning_model.trim(),
  };
  if (config.ollama_base_url?.trim()) {
    out.ollama_base_url = config.ollama_base_url.trim();
  }
  if (config.openai_base_url?.trim()) {
    out.openai_base_url = config.openai_base_url.trim();
  }
  if (config.api_key?.trim()) {
    out.api_key = config.api_key.trim();
  }
  if (config.reasoning_api_key?.trim()) {
    out.reasoning_api_key = config.reasoning_api_key.trim();
  }
  return out;
}

export async function testAIConfiguration(
  config: AIModelConfig,
): Promise<saasApi.AITestResult> {
  if (USE_MOCKS) {
    return {
      status: 'connected',
      provider: config.mode === 'server' ? 'gemini' : config.vision_provider,
      vision_model: config.vision_model,
      reasoning_model: config.reasoning_model,
      available_models:
        config.vision_provider === 'ollama'
          ? ['qwen2.5vl:7b', 'qwen3:8b']
          : [],
      missing_models: [],
      latency_ms: 42,
      message:
        config.mode === 'local_ollama'
          ? `Mock check: Ollama preset ready (${config.vision_model} + ${config.reasoning_model}). Switch VITE_USE_MOCKS=false for live local inference.`
          : `Mock check: ${config.vision_provider} (${config.vision_model}) configured. Switch VITE_USE_MOCKS=false for live API calls.`,
    };
  }
  const override = buildAIRuntimeOverride(config) ?? {};
  return saasApi.testAIConnection(override);
}

export async function listSchemas(connectionId?: string): Promise<SchemasResponse> {
  if (USE_MOCKS) {
    return mockListSchemas();
  }

  if (connectionId) {
    const res = await saasApi.listConnectionSchemas(connectionId);
    return { schemas: res.schemas };
  }

  const res = await fetch(`${API_BASE_URL}/api/schemas`, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch schemas (HTTP ${res.status})`);
  }

  const data = (await res.json()) as Partial<SchemasResponse>;
  return {
    schemas: Array.isArray(data.schemas) ? data.schemas : [],
  };
}

export async function analyzeDiagram(
  request: UploadRequest,
  onProgress?: ProgressCallback,
): Promise<WorkflowResponse> {
  if (USE_MOCKS) {
    return mockAnalyzeDiagram(request, onProgress);
  }

  const health = await saasApi.getCachedHealth();
  const orchestratorMode = health?.ai?.orchestrator_mode ?? 'direct';

  if (orchestratorMode === 'n8n') {
    onProgress?.({ stage: 'extracting' });
    const formData = new FormData();
    formData.append('file', request.file);
    formData.append('mode', request.mode);
    if (request.target_schema?.trim()) {
      formData.append('target_schema', request.target_schema.trim());
    }
    if (request.notes?.trim()) {
      formData.append('notes', request.notes.trim());
    }
    if (request.db_connection_url?.trim()) {
      formData.append('db_connection_url', request.db_connection_url.trim());
    }
    if (request.create_db_user && request.db_username?.trim()) {
      formData.append('create_db_user', 'true');
      formData.append('db_username', request.db_username.trim());
      if (request.db_password) {
        formData.append('db_password', request.db_password);
      }
    }

    const res = await fetch(N8N_WEBHOOK_URL, {
      method: 'POST',
      body: formData,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return {
        status: 'error',
        message: text || `Webhook request failed with status ${res.status}.`,
        logs: [makeLog('Webhook Request', 'n8n_webhook', `POST ${N8N_WEBHOOK_URL} returned HTTP ${res.status}.`)],
      };
    }

    return (await res.json()) as WorkflowResponse;
  }

  // Direct FastAPI orchestration (Gemini / Ollama)
  const logs: AgentStepLog[] = [];
  const visionTool = saasApi.getVisionToolId(health?.ai);
  const schemaName = request.target_schema?.trim() || 'generated_schema';

  try {
    let resolvedConnectionId = request.connection_id?.trim() || undefined;

    if (!resolvedConnectionId && request.db_connection_url?.trim()) {
      const parsed = parsePostgresConnectionUrl(request.db_connection_url);
      if (parsed) {
        const logMsg = `Registering custom PostgreSQL connection (${parsed.host}:${parsed.port}/${parsed.database_name}).`;
        const entry = makeLog('Connection Setup', 'connection_manager', logMsg);
        logs.push(entry);
        onProgress?.({ stage: 'extracting', log: entry });
        const createdConn = await saasApi.createConnection({
          name: `${schemaName}_${Date.now().toString().slice(-4)}`,
          ...parsed,
          default_schema: schemaName,
          is_default: false,
        });
        resolvedConnectionId = createdConn.id;
      }
    }

    if (!resolvedConnectionId) {
      const conns = await saasApi.listConnections();
      const preferred = conns.find((c) => c.is_default) ?? conns[0];
      resolvedConnectionId = preferred?.id;
    }

    const createLog = makeLog(
      'Create Project Workspace',
      'project_service',
      `Initialized project for schema "${schemaName}" (${request.mode} mode).`,
    );
    logs.push(createLog);
    onProgress?.({ stage: 'extracting', log: createLog });

    const project = await saasApi.createProject({
      name: schemaName,
      mode: request.mode,
      connection_id: resolvedConnectionId ?? null,
      target_schema: schemaName,
      notes: request.notes?.trim() || undefined,
    });

    const aiOverride = buildAIRuntimeOverride(request.ai_config);
    const activeVisionTool =
      request.ai_config && request.ai_config.mode !== 'server'
        ? `${request.ai_config.vision_provider}_vision`
        : visionTool;
    const activeVisionLabel =
      request.ai_config && request.ai_config.mode !== 'server'
        ? `Analyzing ER Diagram with ${request.ai_config.vision_provider} (${request.ai_config.vision_model})`
        : saasApi.formatVisionPhaseLabel(health?.ai);

    const extractLog = makeLog(
      'Vision Extraction',
      activeVisionTool,
      `Running ${activeVisionLabel}...`,
    );
    logs.push(extractLog);
    onProgress?.({ stage: 'extracting', log: extractLog });

    const detail = await saasApi.analyzeProjectDiagram(project.id, {
      file: request.file,
      mode: request.mode,
      target_schema: schemaName,
      connection_id: resolvedConnectionId ?? null,
      ai_config: aiOverride,
    });

    const aiLogs = mapStringLogs(detail.er_model_state?.logs ?? [], activeVisionTool);
    const mergedLogs = [...logs, ...aiLogs];

    if (detail.er_model_state && detail.er_model_state.pending_questions.length > 0) {
      const ambLog = makeLog(
        'Ambiguity Check',
        'er_reasoning',
        `Detected ${detail.er_model_state.pending_questions.length} item(s) requiring human clarification.`,
      );
      mergedLogs.push(ambLog);
      onProgress?.({ stage: 'ambiguities', log: ambLog });
      return mapClarificationResponse(detail, mergedLogs);
    }

    if (!resolvedConnectionId) {
      return {
        status: 'error',
        message:
          'Vision extraction succeeded, but no PostgreSQL connection is configured yet. Add or select a target database connection in the Connections panel to compile and execute SQL.',
        logs: [
          ...mergedLogs,
          makeLog(
            'Connection Required',
            'connection_manager',
            'Waiting for a saved PostgreSQL connection before SQL preview generation.',
          ),
        ],
        requiresConnection: true,
      };
    }

    const compileLog = makeLog(
      'Deterministic SQL Compilation',
      'schema_compiler',
      `Compiling PostgreSQL DDL for schema "${schemaName}".`,
    );
    mergedLogs.push(compileLog);
    onProgress?.({ stage: 'compiling', log: compileLog });

    const preview = await saasApi.generateProjectPreview(project.id, {
      target_schema: schemaName,
      connection_id: resolvedConnectionId,
    });

    return buildNeedsApprovalFromPreview(detail, preview, mergedLogs);
  } catch (err) {
    return handleDirectApiError(err, logs);
  }
}

export async function resumeWorkflow(
  resumeUrl: string,
  payload: Record<string, unknown>,
  onProgress?: ProgressCallback,
): Promise<WorkflowResponse> {
  if (USE_MOCKS || resumeUrl.startsWith('mock://')) {
    return mockResumeWorkflow(resumeUrl, payload, onProgress);
  }

  const clarifyMatch = resumeUrl.match(/^direct:\/\/project\/([^/]+)\/clarify$/);
  if (clarifyMatch) {
    const projectId = decodeURIComponent(clarifyMatch[1]);
    const answers = (payload.answers as Record<string, string>) ?? {};
    const aiOverride = buildAIRuntimeOverride(payload.ai_config as AIModelConfig | undefined);
    const logs: AgentStepLog[] = [
      makeLog(
        'Clarification Applied',
        'human_in_the_loop',
        `Submitted ${Object.keys(answers).length} clarification answer(s).`,
      ),
    ];
    onProgress?.({ stage: 'compiling', log: logs[0] });

    try {
      const detail = await saasApi.submitProjectClarifications(
        projectId,
        answers,
        aiOverride,
      );
      const aiLogs = mapStringLogs(detail.er_model_state?.logs ?? [], 'er_reasoning');
      const mergedLogs = [...logs, ...aiLogs];

      if (detail.er_model_state && detail.er_model_state.pending_questions.length > 0) {
        return mapClarificationResponse(detail, mergedLogs);
      }

      const preview = await saasApi.generateProjectPreview(projectId, {
        target_schema: detail.project.target_schema,
        connection_id: detail.project.connection_id,
      });
      return buildNeedsApprovalFromPreview(detail, preview, mergedLogs);
    } catch (err) {
      return handleDirectApiError(err, logs);
    }
  }

  const approveMatch = resumeUrl.match(
    /^direct:\/\/project\/([^/]+)\/approve\/([^/]+)\/([^/]+)$/,
  );
  if (approveMatch) {
    const projectId = decodeURIComponent(approveMatch[1]);
    const previewId = decodeURIComponent(approveMatch[2]);
    const sqlSha256 = decodeURIComponent(approveMatch[3]);
    const logs: AgentStepLog[] = [
      makeLog('SQL Approval', 'approval_gate', 'Recording explicit SQL execution approval.'),
    ];
    onProgress?.({ stage: 'executing', log: logs[0] });

    try {
      await saasApi.approveProjectSql(projectId, {
        preview_id: previewId,
        sql_sha256: sqlSha256,
      });

      const execLog = makeLog(
        'PostgreSQL Execution & Verification',
        'postgres_executor',
        'Executing DDL inside transaction, seeding sample rows, and verifying constraints.',
      );
      logs.push(execLog);
      onProgress?.({ stage: 'executing', log: execLog });

      const result = await saasApi.executeProjectSql(projectId, {
        preview_id: previewId,
        approved: true,
      });

      logs.push(
        makeLog(
          'Verification Complete',
          'database_verifier',
          `Schema "${result.target_schema}" verified (${result.verification.overall_status}).`,
        ),
      );
      return mapExecutionResultToCompleted(result, logs);
    } catch (err) {
      return handleDirectApiError(err, logs);
    }
  }

  // Legacy n8n wait node resume
  onProgress?.({
    stage: payload.approved ? 'executing' : 'compiling',
  });

  const res = await fetch(resumeUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return {
      status: 'error',
      message: text || `Resume webhook failed with status ${res.status}.`,
      logs: [makeLog('Resume Workflow', 'n8n_wait_node', `POST ${resumeUrl} returned HTTP ${res.status}.`)],
    };
  }

  return (await res.json()) as WorkflowResponse;
}

export async function recompileDirectPreview(
  projectId: string,
  erModel: ERModelPayload,
  targetSchema: string,
  connectionId?: string | null,
): Promise<{ preview: SqlPreviewSummary; detail: ProjectDetailData }> {
  const detail = await saasApi.saveProjectERModel(projectId, erModel);
  const preview = await saasApi.generateProjectPreview(projectId, {
    target_schema: targetSchema,
    connection_id: connectionId ?? detail.project.connection_id,
  });
  return { preview, detail };
}

export function resumeProjectFromHistory(
  detail: ProjectDetailData,
): WorkflowResponse | null {
  if (detail.latest_result) {
    return mapExecutionResultToCompleted(detail.latest_result, [
      makeLog('History Loaded', 'project_service', `Loaded completed execution for "${detail.project.target_schema}".`),
    ]);
  }
  const logs = mapStringLogs(detail.er_model_state?.logs ?? [], 'project_service');
  if (detail.er_model_state && detail.er_model_state.pending_questions.length > 0) {
    return mapClarificationResponse(detail, logs);
  }
  if (detail.latest_preview) {
    return buildNeedsApprovalFromPreview(detail, detail.latest_preview, logs);
  }
  return null;
}

export function buildSchemaSummaryFromMode(mode: WorkflowMode): string {
  return mode === 'update' ? 'Update existing schema' : 'Create new schema';
}
