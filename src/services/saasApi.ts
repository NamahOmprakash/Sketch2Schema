import type {
  AuthResponse,
  AuthUser,
  BackendHealth,
  BackendHealthAI,
  ConnectionTestResult,
  DatabaseConnectionSummary,
  ERModelPayload,
  ExecutionHistoryEntry,
  ExecutionResultData,
  ProjectDetailData,
  ProjectSummary,
  SqlPreviewSummary,
} from '../types/saas';

export const DEFAULT_AI_PROVIDER_INFO: BackendHealthAI = {
  orchestrator_mode: 'direct',
  vision_provider: 'ollama',
  vision_model: 'qwen2.5vl:7b',
  reasoning_provider: 'ollama',
  reasoning_model: 'qwen3:8b',
};

let cachedHealthPromise: Promise<BackendHealth | null> | null = null;

const CONFIGURED_API_BASE = (
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE_URL ?? ''
)
  .trim()
  .replace(/\/+$/, '');

function resolveLoopbackAlignedBase(configuredBase: string): string {
  if (typeof window === 'undefined') {
    return configuredBase || 'http://localhost:8000';
  }
  const pageHost = window.location.hostname;
  const isLocalHost = pageHost === 'localhost' || pageHost === '127.0.0.1';
  if (!configuredBase) {
    // On Vercel Services or any non-local host, use same-origin relative paths (/api/*, /health).
    return isLocalHost ? `http://${pageHost}:8000` : '';
  }
  try {
    const parsed = new URL(configuredBase);
    if (
      isLocalHost &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
      parsed.hostname !== pageHost
    ) {
      parsed.hostname = pageHost;
      return parsed.toString().replace(/\/+$/, '');
    }
  } catch {
    // Keep configured base if relative or non-standard URL
  }
  return configuredBase;
}

const API_BASE = resolveLoopbackAlignedBase(CONFIGURED_API_BASE);

let inMemoryCsrfToken = '';
let refreshPromise: Promise<boolean> | null = null;

export class ApiClientError extends Error {
  status: number;
  errorCode: string;
  details?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    errorCode = 'API_ERROR',
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.errorCode = errorCode;
    this.details = details;
  }
}

function readCookieValue(name: string): string {
  if (typeof document === 'undefined') return '';
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : '';
}

function getCsrfToken(): string {
  return readCookieValue('s2s_csrf_token') || inMemoryCsrfToken;
}

export function setInMemoryCsrfToken(token: string): void {
  inMemoryCsrfToken = token;
}

export function getApiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

async function parseErrorResponse(res: Response): Promise<ApiClientError> {
  try {
    const body = (await res.json()) as {
      error_code?: string;
      message?: string;
      detail?: string;
      details?: Record<string, unknown>;
    };
    return new ApiClientError(
      body.message || body.detail || `Request failed with HTTP ${res.status}`,
      res.status,
      body.error_code || `HTTP_${res.status}`,
      body.details,
    );
  } catch {
    return new ApiClientError(`Request failed with HTTP ${res.status}`, res.status, `HTTP_${res.status}`);
  }
}

async function tryRefreshSession(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const headers: Record<string, string> = {};
        const csrf = getCsrfToken();
        if (csrf) headers['X-CSRF-Token'] = csrf;
        const res = await fetch(getApiUrl('/api/auth/refresh'), {
          method: 'POST',
          credentials: 'include',
          headers,
        });
        if (!res.ok) return false;
        const data = (await res.json()) as AuthResponse;
        if (data.csrf_token) setInMemoryCsrfToken(data.csrf_token);
        return true;
      } catch {
        return false;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  retryOn401 = true,
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData) && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrf = getCsrfToken();
    if (csrf) headers.set('X-CSRF-Token', csrf);
  }

  const res = await fetch(getApiUrl(path), {
    ...options,
    method,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && retryOn401 && !path.startsWith('/api/auth/')) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      return apiFetch<T>(path, options, false);
    }
  }

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  return (await res.json()) as T;
}

// ---------------- Auth ----------------
export async function signup(payload: {
  full_name: string;
  email: string;
  password: string;
  remember_me?: boolean;
}): Promise<AuthResponse> {
  const res = await apiFetch<AuthResponse>(
    '/api/auth/signup',
    { method: 'POST', body: JSON.stringify(payload) },
    false,
  );
  if (res.csrf_token) setInMemoryCsrfToken(res.csrf_token);
  return res;
}

export async function login(payload: {
  email: string;
  password: string;
  remember_me?: boolean;
}): Promise<AuthResponse> {
  const res = await apiFetch<AuthResponse>(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify(payload) },
    false,
  );
  if (res.csrf_token) setInMemoryCsrfToken(res.csrf_token);
  return res;
}

export async function fetchMe(): Promise<AuthResponse> {
  const res = await apiFetch<AuthResponse>('/api/auth/me', { method: 'GET' }, true);
  if (res.csrf_token) setInMemoryCsrfToken(res.csrf_token);
  return res;
}

export async function logout(): Promise<void> {
  await apiFetch('/api/auth/logout', { method: 'POST' }, false);
  setInMemoryCsrfToken('');
}

export async function updateProfile(full_name: string): Promise<AuthUser> {
  return apiFetch<AuthUser>('/api/auth/me', {
    method: 'PATCH',
    body: JSON.stringify({ full_name }),
  });
}

export async function forgotPassword(
  email: string,
): Promise<{ message: string; reset_token_dev?: string | null }> {
  return apiFetch('/api/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export async function resetPassword(payload: {
  token: string;
  new_password: string;
}): Promise<{ message: string }> {
  return apiFetch('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function changePassword(payload: {
  current_password: string;
  new_password: string;
}): Promise<{ message: string }> {
  return apiFetch('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// ---------------- Database Connections ----------------
export async function listConnections(): Promise<DatabaseConnectionSummary[]> {
  const res = await apiFetch<{ connections: DatabaseConnectionSummary[] }>('/api/connections');
  return res.connections;
}

export async function getConnection(id: string): Promise<DatabaseConnectionSummary> {
  return apiFetch<DatabaseConnectionSummary>(`/api/connections/${encodeURIComponent(id)}`);
}

export async function createConnection(payload: {
  name: string;
  host: string;
  port: number;
  database_name: string;
  username: string;
  password: string;
  default_schema: string;
  ssl_mode: string;
  is_default: boolean;
}): Promise<DatabaseConnectionSummary> {
  return apiFetch<DatabaseConnectionSummary>('/api/connections', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateConnection(
  id: string,
  payload: {
    name?: string;
    host?: string;
    port?: number;
    database_name?: string;
    username?: string;
    password?: string;
    default_schema?: string;
    ssl_mode?: string;
    is_default?: boolean;
  },
): Promise<DatabaseConnectionSummary> {
  return apiFetch<DatabaseConnectionSummary>(`/api/connections/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function deleteConnection(id: string): Promise<void> {
  await apiFetch(`/api/connections/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function testUnsavedConnection(payload: {
  connection_id?: string;
  host: string;
  port: number;
  database_name: string;
  username: string;
  password?: string;
  ssl_mode: string;
}): Promise<ConnectionTestResult> {
  return apiFetch<ConnectionTestResult>('/api/connections/test', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function testSavedConnection(id: string): Promise<ConnectionTestResult> {
  return apiFetch<ConnectionTestResult>(`/api/connections/${encodeURIComponent(id)}/test`, {
    method: 'POST',
  });
}

export async function listConnectionSchemas(
  id: string,
): Promise<{ connection_id: string; database_name: string; default_schema: string; schemas: string[] }> {
  return apiFetch(`/api/connections/${encodeURIComponent(id)}/schemas`);
}

// ---------------- Projects & Schema Execution ----------------
export async function listProjects(): Promise<ProjectSummary[]> {
  const res = await apiFetch<{ projects: ProjectSummary[] }>('/api/projects');
  return res.projects;
}

export async function createProject(payload: {
  name: string;
  mode: 'create' | 'update';
  connection_id?: string | null;
  target_schema: string;
  notes?: string;
}): Promise<ProjectSummary> {
  return apiFetch<ProjectSummary>('/api/projects', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function getProjectDetail(id: string): Promise<ProjectDetailData> {
  return apiFetch<ProjectDetailData>(`/api/projects/${encodeURIComponent(id)}`);
}

export async function updateProject(
  id: string,
  payload: {
    name?: string;
    mode?: 'create' | 'update';
    connection_id?: string | null;
    target_schema?: string;
    notes?: string;
  },
): Promise<ProjectSummary> {
  return apiFetch<ProjectSummary>(`/api/projects/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function deleteProject(id: string): Promise<void> {
  await apiFetch(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function analyzeProjectDiagram(
  id: string,
  payload: {
    file?: File | null;
    mode?: string;
    target_schema?: string;
    connection_id?: string | null;
    ai_config?: Record<string, unknown> | null;
  },
): Promise<ProjectDetailData> {
  const form = new FormData();
  if (payload.file) form.append('diagram', payload.file);
  if (payload.mode) form.append('mode', payload.mode);
  if (payload.target_schema) form.append('target_schema', payload.target_schema);
  if (payload.connection_id) form.append('connection_id', payload.connection_id);
  if (payload.ai_config) form.append('ai_config', JSON.stringify(payload.ai_config));
  return apiFetch<ProjectDetailData>(`/api/projects/${encodeURIComponent(id)}/analyze`, {
    method: 'POST',
    body: form,
  });
}

export async function submitProjectClarifications(
  id: string,
  answers: Record<string, string>,
  ai_config?: Record<string, unknown> | null,
): Promise<ProjectDetailData> {
  return apiFetch<ProjectDetailData>(`/api/projects/${encodeURIComponent(id)}/clarifications`, {
    method: 'POST',
    body: JSON.stringify(ai_config ? { answers, ai_config } : { answers }),
  });
}

export interface AITestResult {
  status: 'connected' | 'failed';
  provider: string;
  vision_model: string;
  reasoning_model: string;
  available_models: string[];
  missing_models: string[];
  latency_ms?: number | null;
  message: string;
}

export async function testAIConnection(
  payload: Record<string, unknown>,
): Promise<AITestResult> {
  return apiFetch<AITestResult>('/api/ai/test', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function saveProjectERModel(
  id: string,
  er_model: ERModelPayload,
): Promise<ProjectDetailData> {
  return apiFetch<ProjectDetailData>(`/api/projects/${encodeURIComponent(id)}/er-model`, {
    method: 'PUT',
    body: JSON.stringify({ er_model }),
  });
}

export async function generateProjectPreview(
  id: string,
  payload: { target_schema?: string; connection_id?: string | null },
): Promise<SqlPreviewSummary> {
  return apiFetch<SqlPreviewSummary>(`/api/projects/${encodeURIComponent(id)}/preview`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function approveProjectSql(
  id: string,
  payload: { preview_id: string; sql_sha256: string },
): Promise<SqlPreviewSummary> {
  return apiFetch<SqlPreviewSummary>(`/api/projects/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function executeProjectSql(
  id: string,
  payload: { preview_id: string; approved: boolean; connection_id?: string | null },
): Promise<ExecutionResultData> {
  return apiFetch<ExecutionResultData>(`/api/projects/${encodeURIComponent(id)}/execute`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function getProjectResult(id: string): Promise<ExecutionResultData> {
  return apiFetch<ExecutionResultData>(`/api/projects/${encodeURIComponent(id)}/result`);
}

export async function getProjectHistory(
  id: string,
): Promise<{ project_id: string; executions: ExecutionHistoryEntry[] }> {
  return apiFetch(`/api/projects/${encodeURIComponent(id)}/history`);
}

export function getProjectDiagramUrl(id: string): string {
  return getApiUrl(`/api/projects/${encodeURIComponent(id)}/diagram`);
}

function providerDisplayName(provider: BackendHealthAI['vision_provider']): string {
  return provider === 'gemini' ? 'Google Gemini' : 'Ollama';
}

export function formatAIProviderSummary(ai?: BackendHealthAI | null): string {
  const info = ai ?? DEFAULT_AI_PROVIDER_INFO;
  if (info.vision_provider === info.reasoning_provider) {
    return `${providerDisplayName(info.vision_provider)} (${info.vision_model} Vision · ${info.reasoning_model} Reasoning)`;
  }
  return `${providerDisplayName(info.vision_provider)} Vision (${info.vision_model}) · ${providerDisplayName(info.reasoning_provider)} Reasoning (${info.reasoning_model})`;
}

export function formatVisionPhaseLabel(ai?: BackendHealthAI | null): string {
  const info = ai ?? DEFAULT_AI_PROVIDER_INFO;
  return `Analyzing ER Diagram with ${providerDisplayName(info.vision_provider)} (${info.vision_model})`;
}

export function getVisionToolId(ai?: BackendHealthAI | null): string {
  const info = ai ?? DEFAULT_AI_PROVIDER_INFO;
  return info.vision_provider === 'gemini' ? 'gemini_vision' : 'ollama_vision';
}

export async function fetchHealth(): Promise<BackendHealth> {
  const res = await fetch(getApiUrl('/health'), {
    method: 'GET',
    credentials: 'include',
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return (await res.json()) as BackendHealth;
}

export function getCachedHealth(): Promise<BackendHealth | null> {
  if (!cachedHealthPromise) {
    cachedHealthPromise = fetchHealth().catch(() => null);
  }
  return cachedHealthPromise;
}

export function resetHealthCache(): void {
  cachedHealthPromise = null;
}
