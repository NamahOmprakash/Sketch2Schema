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

const USE_MOCKS = (import.meta.env.VITE_USE_MOCKS ?? 'true') !== 'false';
const N8N_WEBHOOK_URL =
  import.meta.env.VITE_N8N_WEBHOOK_URL || 'http://localhost:5678/webhook/sketch2schema';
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

  const res = await fetch(N8N_WEBHOOK_URL, {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return {
      status: 'error',
      message: text || `Webhook request failed with status ${res.status}.`,
      logs: [
        {
          step: 'Webhook Request',
          tool: 'n8n_webhook',
          message: `POST ${N8N_WEBHOOK_URL} returned HTTP ${res.status}.`,
          timestamp: new Date().toISOString(),
        },
      ],
    };
  }

  return (await res.json()) as WorkflowResponse;
}

export async function resumeWorkflow(
  resumeUrl: string,
  payload: Record<string, unknown>,
  onProgress?: ProgressCallback,
): Promise<WorkflowResponse> {
  if (USE_MOCKS || resumeUrl.startsWith('mock://')) {
    return mockResumeWorkflow(resumeUrl, payload, onProgress);
  }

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
      logs: [
        {
          step: 'Resume Workflow',
          tool: 'n8n_wait_node',
          message: `POST ${resumeUrl} returned HTTP ${res.status}.`,
          timestamp: new Date().toISOString(),
        },
      ],
    };
  }

  return (await res.json()) as WorkflowResponse;
}
