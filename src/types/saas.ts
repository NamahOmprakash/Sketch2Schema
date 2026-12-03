export interface AuthUser {
  id: string;
  full_name: string;
  email: string;
  is_active: boolean;
  created_at: string;
}

export interface AuthResponse {
  authenticated: boolean;
  user: AuthUser;
  csrf_token: string;
  message: string;
}

export type ConnectionErrorCategory =
  | 'none'
  | 'ssrf_blocked'
  | 'auth_failed'
  | 'db_not_found'
  | 'ssl_error'
  | 'timeout'
  | 'host_unreachable'
  | 'permission_denied'
  | 'unknown';

export interface DatabaseConnectionSummary {
  id: string;
  name: string;
  host: string;
  port: number;
  database_name: string;
  username: string;
  default_schema: string;
  ssl_mode: string;
  is_default: boolean;
  has_password: boolean;
  masked_password: string;
  last_tested_status: string | null;
  last_tested_version: string | null;
  last_connected_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ConnectionTestResult {
  status: 'connected' | 'failed';
  message: string;
  error_category: ConnectionErrorCategory;
  database_version?: string | null;
  latency_ms?: number | null;
  schemas: string[];
}

export interface EREntityAttribute {
  name: string;
  type: string;
  primary_key: boolean;
  nullable: boolean;
  unique: boolean;
}

export interface EREntity {
  name: string;
  attributes: EREntityAttribute[];
}

export interface ERRelationship {
  name: string;
  entity_a: string;
  entity_b: string;
  cardinality: '1:1' | '1:N' | 'N:1' | 'M:N';
  junction_table_name?: string | null;
}

export interface ERModelPayload {
  entities: EREntity[];
  relationships: ERRelationship[];
}

export interface ClarificationQuestionItem {
  id: string;
  question: string;
  type: string;
  options: string[];
  target_entity?: string | null;
  target_relationship?: string | null;
  entity_a?: string | null;
  entity_b?: string | null;
}

export interface ClarificationHistoryEntry {
  question_id: string;
  question: string;
  answer: string;
  round_number: number;
}

export interface ERModelStateSummary {
  version: number;
  source_provider: string;
  er_model: ERModelPayload;
  clarification_history: ClarificationHistoryEntry[];
  pending_questions: ClarificationQuestionItem[];
  warnings: string[];
  logs: string[];
  updated_at: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  mode: 'create' | 'update' | string;
  connection_id: string | null;
  connection_name: string | null;
  target_database: string | null;
  target_schema: string;
  notes: string | null;
  status: string;
  approval_status: string;
  execution_status: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectFileSummary {
  id: string;
  original_filename: string;
  mime_type: string;
  file_size_bytes: number;
  sha256_hash: string;
  created_at: string;
}

export interface PreviewTableColumn {
  name: string;
  type: string;
  primary_key: boolean;
  foreign_key?: string | null;
  nullable: boolean;
}

export interface PreviewTableSummary {
  name: string;
  columns: PreviewTableColumn[];
}

export interface CompiledRelationshipSummary {
  name: string;
  from_table: string;
  to_table: string;
  cardinality: '1:1' | '1:N' | 'N:1' | 'M:N';
  junction_table?: string | null;
}

export interface SqlPreviewSummary {
  preview_id: string;
  project_id: string;
  connection_id: string | null;
  target_database: string;
  target_schema: string;
  sql: string;
  sql_sha256: string;
  approved: boolean;
  approved_at: string | null;
  expires_at: string;
  tables: PreviewTableSummary[];
  relationships: CompiledRelationshipSummary[];
  warnings: string[];
}

export interface BackendVerificationResult {
  table_creation: boolean;
  valid_inserts: boolean;
  duplicate_primary_key_blocked: boolean;
  invalid_foreign_key_blocked: boolean | null;
  null_primary_key_blocked: boolean;
  not_null_enforcement: boolean;
  junction_table_constraints: boolean | null;
  relationship_correctness: boolean;
  overall_status: 'passed' | 'failed';
  checks: {
    name: string;
    status: 'passed' | 'failed' | 'skipped';
    passed?: boolean | null;
    message: string;
  }[];
}

export interface ExecutionResultData {
  status: 'completed';
  project_id: string;
  preview_id: string;
  schema_name: string;
  target_schema: string;
  sql_final: string;
  tables: {
    name: string;
    columns: PreviewTableColumn[];
    sample_rows: Record<string, unknown>[];
  }[];
  relationships: CompiledRelationshipSummary[];
  verification: BackendVerificationResult;
  executed_at: string;
  connection_id?: string | null;
  connection_name?: string | null;
  target_database?: string | null;
}

export interface ProjectDetailData {
  project: ProjectSummary;
  file: ProjectFileSummary | null;
  er_model_state: ERModelStateSummary | null;
  latest_preview: SqlPreviewSummary | null;
  latest_result: ExecutionResultData | null;
}

export interface ExecutionHistoryEntry {
  id: string;
  preview_id: string | null;
  connection_id: string | null;
  target_database: string;
  target_schema: string;
  sql_final: string;
  status: string;
  tables_count: number;
  verification: Record<string, unknown>;
  error_message: string | null;
  executed_at: string;
}

export interface BackendHealthAI {
  orchestrator_mode: 'direct' | 'n8n';
  vision_provider: 'gemini' | 'ollama';
  vision_model: string;
  reasoning_provider: 'gemini' | 'ollama';
  reasoning_model: string;
}

export interface BackendHealth {
  status: 'ok' | 'degraded';
  service: string;
  database: 'connected' | 'unavailable';
  ai_key_configured?: boolean;
  ai?: BackendHealthAI | null;
}
