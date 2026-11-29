export type WorkflowMode = 'create' | 'update';

export type AgentStepLog = {
  step: string;
  tool: string;
  message: string;
  timestamp: string;
};

export type ClarificationQuestion = {
  id: string;
  question: string;
  type: 'choice' | 'text';
  options?: string[];
};

export type ExtractedEntity = {
  name: string;
  primary_key: string;
  attributes: string[];
};

export type ExtractedRelationship = {
  from: string;
  to: string;
  cardinality: string;
};

export type ErSummary = {
  entities: ExtractedEntity[];
  relationships: ExtractedRelationship[];
};

export type VerificationScorecard = {
  valid_inserts: boolean;
  duplicate_pk_blocked: boolean;
  bad_fk_blocked: boolean;
  null_pk_blocked: boolean;
};

export type RepairAttempt = {
  attempt: number;
  error: string;
  action_taken: string;
  resolved: boolean;
};

export type TablePreview = {
  name: string;
  columns: string[];
  sample_rows: Record<string, string | number>[];
};

export type NeedsClarificationResponse = {
  status: 'needs_clarification';
  job_id: string;
  resume_url: string;
  questions: ClarificationQuestion[];
  logs: AgentStepLog[];
};

export type NeedsApprovalResponse = {
  status: 'needs_approval';
  job_id: string;
  resume_url: string;
  mode: WorkflowMode;
  target_schema: string;
  er_summary: ErSummary;
  sql_preview: string;
  warnings?: string[];
  logs: AgentStepLog[];
};

export type CompletedResponse = {
  status: 'completed';
  job_id: string;
  target_schema: string;
  sql_final: string;
  verification: VerificationScorecard;
  repair_attempts: RepairAttempt[];
  tables: TablePreview[];
  logs: AgentStepLog[];
};

export type ErrorResponse = {
  status: 'error';
  message: string;
  logs: AgentStepLog[];
};

export type WorkflowResponse =
  | NeedsClarificationResponse
  | NeedsApprovalResponse
  | CompletedResponse
  | ErrorResponse;

export type SchemasResponse = {
  schemas: string[];
};

export type UploadRequest = {
  file: File;
  mode: WorkflowMode;
  target_schema?: string;
  notes?: string;
  db_connection_url?: string;
};

export type PipelineStageId =
  | 'extracting'
  | 'validating'
  | 'ambiguities'
  | 'compiling'
  | 'executing';

export type WizardStep = 1 | 2 | 3 | 4 | 5;

export type SqlSafetyLevel = 'none' | 'warning' | 'danger';

export type SqlSafetyReport = {
  level: SqlSafetyLevel;
  reasons: string[];
  destructiveKeywords: string[];
};
