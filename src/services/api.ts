import type {
  SchemasResponse,
  UploadRequest,
  WorkflowResponse,
} from '../types/workflow';
import {
  mockAnalyzeDiagram,
  mockListSchemas,
  mockResumeWorkflow,
  type ProgressCallback,
} from './mockApi';

const USE_MOCKS = (import.meta.env.VITE_USE_MOCKS ?? 'false') !== 'false';
const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/+$/, '');

export function isUsingMocks(): boolean {
  return USE_MOCKS;
}

export async function listSchemas(): Promise<SchemasResponse> {
  if (USE_MOCKS) {
    return mockListSchemas();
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

  return {
    status: 'error',
    message:
      'Direct orchestration (ORCHESTRATOR_MODE=direct) uses /api/projects/{id}/analyze via saasApi instead of legacy n8n webhooks.',
    logs: [
      {
        step: 'Direct Orchestration Guard',
        tool: 'saas_api',
        message: 'Use authenticated project workspace routes (/projects/:id/upload).',
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

export async function resumeWorkflow(
  resumeUrl: string,
  payload: Record<string, unknown>,
  onProgress?: ProgressCallback,
): Promise<WorkflowResponse> {
  if (USE_MOCKS || resumeUrl.startsWith('mock://')) {
    return mockResumeWorkflow(resumeUrl, payload, onProgress);
  }

  return {
    status: 'error',
    message:
      'Direct orchestration (ORCHESTRATOR_MODE=direct) uses /api/projects/{id}/clarifications and /approve via saasApi instead of n8n wait webhooks.',
    logs: [
      {
        step: 'Direct Orchestration Guard',
        tool: 'saas_api',
        message: 'Use authenticated project workflow endpoints.',
        timestamp: new Date().toISOString(),
      },
    ],
  };
}
