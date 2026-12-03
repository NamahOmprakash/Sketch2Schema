import type {
  AgentStepLog,
  CompletedResponse,
  CreatedRoleInfo,
  ErSummary,
  ErrorResponse,
  NeedsApprovalResponse,
  NeedsClarificationResponse,
  PipelineStageId,
  RepairAttempt,
  SchemasResponse,
  TablePreview,
  UploadRequest,
  WorkflowMode,
  WorkflowResponse,
} from '../types/workflow';
import { buildRoleProvisioningSql } from '../utils/sqlHelpers';

export type ProgressCallback = (update: {
  stage: PipelineStageId;
  log?: AgentStepLog;
}) => void;

type MockScenario = 'college' | 'ecommerce' | 'blurry';

type MockJobSession = {
  jobId: string;
  scenario: MockScenario;
  mode: WorkflowMode;
  targetSchema: string;
  notes: string;
  createDbUser: boolean;
  dbUsername?: string;
  dbPassword?: string;
  logs: AgentStepLog[];
  clarificationAnswers?: Record<string, string>;
  sqlPreview?: string;
};

const activeJobs = new Map<string, MockJobSession>();

let mockDelayMs = 360;

export function setMockDelayForTests(ms: number): void {
  mockDelayMs = ms;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nowIso(): string {
  return new Date().toISOString();
}

function detectScenario(request: UploadRequest): MockScenario {
  const lower = request.file.name.toLowerCase();
  if (lower.includes('blurry') || lower.includes('glare') || lower.includes('error')) {
    return 'blurry';
  }
  if (
    lower.includes('ecommerce') ||
    lower.includes('order') ||
    request.mode === 'update'
  ) {
    return 'ecommerce';
  }
  return 'college';
}

function sanitizeIdentifier(raw: string | undefined, fallback: string): string {
  const cleaned = (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

export async function mockListSchemas(): Promise<SchemasResponse> {
  await sleep(Math.min(mockDelayMs, 180));
  return {
    schemas: ['college_db', 'ecommerce_v1', 'project_001'],
  };
}

export async function mockAnalyzeDiagram(
  request: UploadRequest,
  onProgress?: ProgressCallback,
): Promise<WorkflowResponse> {
  const scenario = detectScenario(request);
  const jobId = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const targetSchema = sanitizeIdentifier(
    request.target_schema,
    scenario === 'ecommerce' ? 'ecommerce_v1' : 'college_db',
  );

  const logs: AgentStepLog[] = [];

  const pushStep = async (
    stage: PipelineStageId,
    step: string,
    tool: string,
    message: string,
  ) => {
    const entry: AgentStepLog = {
      step,
      tool,
      message,
      timestamp: nowIso(),
    };
    logs.push(entry);
    onProgress?.({ stage, log: entry });
    await sleep(mockDelayMs);
  };

  await pushStep(
    'extracting',
    'Ingest & Pre-Check',
    'image_quality_gate',
    `Received "${request.file.name}" (${Math.max(1, Math.round(request.file.size / 1024))} KB) in ${request.mode} mode for schema "${targetSchema}".`,
  );

  if (scenario === 'blurry') {
    await pushStep(
      'extracting',
      'Vision Extraction',
      'vision_er_extractor',
      'Sharpness variance measured at 0.14 (minimum threshold 0.45). Heavy specular glare obscures entity boxes and relationship diamonds.',
    );
    await pushStep(
      'validating',
      'Quality Gate Rejected',
      'workflow_guard',
      'Halted pipeline before DDL compilation to prevent hallucinated entities.',
    );

    const errorRes: ErrorResponse = {
      status: 'error',
      message:
        'Diagram image was rejected due to severe blur and glare (confidence 14%). Please retake a flat, evenly lit photo of your Chen ER diagram and try again.',
      logs,
    };
    return errorRes;
  }

  if (scenario === 'ecommerce') {
    await pushStep(
      'extracting',
      'Vision Extraction',
      'vision_er_extractor',
      'Extracted 4 entities (CUSTOMER, ORDER, PRODUCT, CATEGORY), 15 attributes, and 2 labeled diamond relationships (PLACES, CONTAINS).',
    );
    await pushStep(
      'validating',
      'ER Graph Validation',
      'er_graph_validator',
      request.mode === 'update'
        ? `Introspected existing schema "${targetSchema}" (3 tables found). Computed structural diff for migration.`
        : 'Verified all 4 entities contain candidate primary key attributes.',
    );
    await pushStep(
      'ambiguities',
      'Ambiguity Detector',
      'cardinality_checker',
      'Found 2 ambiguous cardinality annotations: PLACES and CONTAINS both show (1..N) on both edges. Pausing for human clarification.',
    );

    activeJobs.set(jobId, {
      jobId,
      scenario,
      mode: request.mode,
      targetSchema,
      notes: request.notes ?? '',
      createDbUser: Boolean(request.create_db_user && request.db_username?.trim()),
      dbUsername: request.db_username?.trim()
        ? sanitizeIdentifier(request.db_username, 'app_user')
        : undefined,
      dbPassword: request.db_password,
      logs: [...logs],
    });

    const response: NeedsClarificationResponse = {
      status: 'needs_clarification',
      job_id: jobId,
      resume_url: `mock://n8n/resume/${jobId}/clarify`,
      questions: [
        {
          id: 'places_cardinality',
          question:
            'Both edges of the "PLACES" relationship between CUSTOMER and ORDER are marked (1..N). What is the intended cardinality?',
          type: 'choice',
          options: ['1:N', '1:1', 'M:N'],
        },
        {
          id: 'contains_cardinality',
          question:
            'Both edges of "CONTAINS" between ORDER and PRODUCT are marked (1..N). How should this relationship be compiled?',
          type: 'choice',
          options: ['M:N', '1:N', '1:1'],
        },
      ],
      logs,
    };
    return response;
  }

  // College scenario (default create flow)
  await pushStep(
    'extracting',
    'Vision Extraction',
    'vision_er_extractor',
    'Extracted 4 entities (STUDENT, COURSE, PROFESSOR, DEPARTMENT), 13 attributes, and 2 relationship diamonds (ENROLLS, TEACHES).',
  );
  await pushStep(
    'validating',
    'ER Graph Validation',
    'er_graph_validator',
    'Confirmed underlined primary keys: student_id, course_id, professor_id, and dept_id.',
  );
  await pushStep(
    'ambiguities',
    'Ambiguity Detector',
    'cardinality_checker',
    'Detected overlapping 1/N labels on the TEACHES relationship and an unnamed surrogate key for the ENROLLS junction table. Requesting human confirmation.',
  );

  activeJobs.set(jobId, {
    jobId,
    scenario,
    mode: request.mode,
    targetSchema,
    notes: request.notes ?? '',
    createDbUser: Boolean(request.create_db_user && request.db_username?.trim()),
    dbUsername: request.db_username?.trim()
      ? sanitizeIdentifier(request.db_username, 'app_user')
      : undefined,
    dbPassword: request.db_password,
    logs: [...logs],
  });

  const response: NeedsClarificationResponse = {
    status: 'needs_clarification',
    job_id: jobId,
    resume_url: `mock://n8n/resume/${jobId}/clarify`,
    questions: [
      {
        id: 'teaches_cardinality',
        question:
          'The "TEACHES" diamond connects PROFESSOR and COURSE with overlapping labels. What is the intended cardinality?',
        type: 'choice',
        options: ['1:N', 'M:N', '1:1'],
      },
      {
        id: 'enrollment_pk',
        question:
          'Confirm or customize the primary key column name for the ENROLLS junction table (e.g., enrollment_id).',
        type: 'text',
      },
    ],
    logs,
  };
  return response;
}

function buildCollegeSql(
  schema: string,
  teachesCard: string,
  enrollmentPk: string,
): { erSummary: ErSummary; sql: string } {
  const safePk = sanitizeIdentifier(enrollmentPk, 'enrollment_id');
  const erSummary: ErSummary = {
    entities: [
      {
        name: 'department',
        primary_key: 'dept_id',
        attributes: ['dept_id', 'name', 'office_location'],
      },
      {
        name: 'professor',
        primary_key: 'professor_id',
        attributes: ['professor_id', 'name', 'expertise', 'dept_id'],
      },
      {
        name: 'student',
        primary_key: 'student_id',
        attributes: ['student_id', 'name', 'major', 'email'],
      },
      {
        name: 'course',
        primary_key: 'course_id',
        attributes:
          teachesCard === 'M:N'
            ? ['course_id', 'title', 'credits', 'dept_id']
            : ['course_id', 'title', 'credits', 'dept_id', 'professor_id'],
      },
      {
        name: 'enrollments',
        primary_key: safePk,
        attributes: [safePk, 'student_id', 'course_id', 'enrolled_at'],
      },
    ],
    relationships: [
      { from: 'student', to: 'course', cardinality: 'M:N' },
      { from: 'professor', to: 'course', cardinality: teachesCard },
      { from: 'department', to: 'professor', cardinality: '1:N' },
    ],
  };

  const courseProfLine =
    teachesCard === 'M:N'
      ? ''
      : `,\n  professor_id INTEGER NOT NULL\n    REFERENCES ${schema}.professor(professor_id)${
          teachesCard === '1:1' ? ' UNIQUE' : ''
        }`;

  const profCourseTable =
    teachesCard === 'M:N'
      ? `\n\nCREATE TABLE ${schema}.course_instructors (\n  professor_id INTEGER NOT NULL\n    REFERENCES ${schema}.professor(professor_id) ON DELETE CASCADE,\n  course_id INTEGER NOT NULL\n    REFERENCES ${schema}.course(course_id) ON DELETE CASCADE,\n  PRIMARY KEY (professor_id, course_id)\n);`
      : '';

  const sql = `-- Deterministic PostgreSQL DDL compiled by Sketch2Schema
CREATE SCHEMA IF NOT EXISTS ${schema};

CREATE TABLE ${schema}.department (
  dept_id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL UNIQUE,
  office_location VARCHAR(120) NOT NULL
);

CREATE TABLE ${schema}.professor (
  professor_id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  expertise VARCHAR(160) NOT NULL,
  dept_id INTEGER NOT NULL
    REFERENCES ${schema}.department(dept_id) ON DELETE RESTRICT
);

CREATE TABLE ${schema}.student (
  student_id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  major VARCHAR(100) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE
);

CREATE TABLE ${schema}.course (
  course_id SERIAL PRIMARY KEY,
  title VARCHAR(160) NOT NULL,
  credits SMALLINT NOT NULL CHECK (credits BETWEEN 1 AND 6),
  dept_id INTEGER NOT NULL
    REFERENCES ${schema}.department(dept_id) ON DELETE RESTRICT${courseProfLine}
);

CREATE TABLE ${schema}.enrollments (
  ${safePk} SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL
    REFERENCES ${schema}.student(student_id) ON DELETE CASCADE,
  course_id INTEGER NOT NULL
    REFERENCES ${schema}.course(course_id) ON DELETE CASCADE,
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (student_id, course_id)
);${profCourseTable}`;

  return { erSummary, sql };
}

function buildEcommerceSql(
  schema: string,
  mode: WorkflowMode,
  placesCard: string,
  containsCard: string,
  repaired: boolean,
): { erSummary: ErSummary; sql: string; warnings: string[] } {
  const orderTable = repaired ? 'orders' : 'order';
  const erSummary: ErSummary = {
    entities: [
      {
        name: 'customer',
        primary_key: 'customer_id',
        attributes: ['customer_id', 'name', 'email', 'phone'],
      },
      {
        name: orderTable,
        primary_key: 'order_id',
        attributes: ['order_id', 'customer_id', 'order_date', 'total_amount', 'status'],
      },
      {
        name: 'category',
        primary_key: 'category_id',
        attributes: ['category_id', 'name', 'description'],
      },
      {
        name: 'product',
        primary_key: 'product_id',
        attributes: ['product_id', 'name', 'description', 'price', 'stock_qty', 'category_id'],
      },
    ],
    relationships: [
      { from: 'customer', to: orderTable, cardinality: placesCard },
      { from: orderTable, to: 'product', cardinality: containsCard },
      { from: 'category', to: 'product', cardinality: '1:N' },
    ],
  };

  if (mode === 'update') {
    const sql = `-- Schema Migration for existing database "${schema}"
CREATE TABLE IF NOT EXISTS ${schema}.category (
  category_id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE IF NOT EXISTS ${schema}.${orderTable} (
  order_id SERIAL PRIMARY KEY,
  customer_id INTEGER NOT NULL
    REFERENCES ${schema}.customer(customer_id) ON DELETE RESTRICT,
  order_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount >= 0),
  status VARCHAR(40) NOT NULL DEFAULT 'pending'
);

ALTER TABLE ${schema}.product
  ADD COLUMN IF NOT EXISTS category_id INTEGER
    REFERENCES ${schema}.category(category_id),
  ALTER COLUMN price TYPE NUMERIC(12, 2),
  DROP COLUMN IF EXISTS legacy_category;

${
  containsCard === 'M:N'
    ? `CREATE TABLE IF NOT EXISTS ${schema}.order_items (
  order_item_id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL
    REFERENCES ${schema}.${orderTable}(order_id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL
    REFERENCES ${schema}.product(product_id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0)
);`
    : `ALTER TABLE ${schema}.product
  ADD COLUMN IF NOT EXISTS order_id INTEGER
    REFERENCES ${schema}.${orderTable}(order_id);`
}`;

    return {
      erSummary,
      sql,
      warnings: [
        'Existing column product.price will be cast to NUMERIC(12, 2).',
        'Unmapped column product.legacy_category is scheduled for removal.',
      ],
    };
  }

  const sql = `-- Deterministic PostgreSQL DDL compiled by Sketch2Schema
CREATE SCHEMA IF NOT EXISTS ${schema};

CREATE TABLE ${schema}.customer (
  customer_id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  phone VARCHAR(30)
);

CREATE TABLE ${schema}.category (
  category_id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE ${schema}.${orderTable} (
  order_id SERIAL PRIMARY KEY,
  customer_id INTEGER NOT NULL
    REFERENCES ${schema}.customer(customer_id) ON DELETE RESTRICT,
  order_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount >= 0),
  status VARCHAR(40) NOT NULL DEFAULT 'pending'
);

CREATE TABLE ${schema}.product (
  product_id SERIAL PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  description TEXT,
  price NUMERIC(12, 2) NOT NULL CHECK (price >= 0),
  stock_qty INTEGER NOT NULL DEFAULT 0,
  category_id INTEGER NOT NULL
    REFERENCES ${schema}.category(category_id)
);

${
  containsCard === 'M:N'
    ? `CREATE TABLE ${schema}.order_items (
  order_item_id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL
    REFERENCES ${schema}.${orderTable}(order_id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL
    REFERENCES ${schema}.product(product_id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0)
);`
    : ''
}`.trim();

  return {
    erSummary,
    sql,
    warnings: repaired
      ? []
      : ['Entity name "order" may conflict with PostgreSQL reserved keywords during execution.'],
  };
}

export async function mockResumeWorkflow(
  resumeUrl: string,
  payload: Record<string, unknown>,
  onProgress?: ProgressCallback,
): Promise<WorkflowResponse> {
  const match = resumeUrl.match(/^mock:\/\/n8n\/resume\/([^/]+)\/(clarify|approve)$/);
  if (!match) {
    return {
      status: 'error',
      message: 'Invalid workflow resume token. Please restart from Step 1.',
      logs: [],
    };
  }

  const [, jobId, phase] = match;
  const session = activeJobs.get(jobId);
  if (!session) {
    return {
      status: 'error',
      message: 'Workflow session expired. Please upload your diagram again.',
      logs: [],
    };
  }

  const pushStep = async (
    stage: PipelineStageId,
    step: string,
    tool: string,
    message: string,
  ) => {
    const entry: AgentStepLog = {
      step,
      tool,
      message,
      timestamp: nowIso(),
    };
    session.logs.push(entry);
    onProgress?.({ stage, log: entry });
    await sleep(mockDelayMs);
  };

  if (phase === 'clarify') {
    const answers = (payload.answers as Record<string, string>) ?? {};
    session.clarificationAnswers = answers;

    await pushStep(
      'ambiguities',
      'Clarification Applied',
      'human_in_the_loop',
      `Received user clarifications: ${Object.entries(answers)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ')}.`,
    );

    const appendRoleDdl = (baseSql: string): string => {
      if (!session.createDbUser || !session.dbUsername) return baseSql;
      const roleSql = buildRoleProvisioningSql(
        session.targetSchema,
        session.dbUsername,
        session.dbPassword ?? '',
        { maskPassword: true },
      );
      return `${baseSql}\n\n${roleSql}`;
    };

    if (session.scenario === 'ecommerce') {
      const placesCard = answers.places_cardinality || '1:N';
      const containsCard = answers.contains_cardinality || 'M:N';
      const { erSummary, sql: baseSql, warnings } = buildEcommerceSql(
        session.targetSchema,
        session.mode,
        placesCard,
        containsCard,
        false,
      );
      const sql = appendRoleDdl(baseSql);
      session.sqlPreview = sql;

      await pushStep(
        'compiling',
        'Deterministic SQL Compilation',
        'er_to_sql_compiler',
        `Compiled ${session.mode === 'update' ? 'migration DDL' : 'PostgreSQL DDL'} for ${erSummary.entities.length} entities in schema "${session.targetSchema}"${
          session.createDbUser && session.dbUsername
            ? ` with login role "${session.dbUsername}"`
            : ''
        }. Awaiting human approval gate.`,
      );

      const approvalRes: NeedsApprovalResponse = {
        status: 'needs_approval',
        job_id: jobId,
        resume_url: `mock://n8n/resume/${jobId}/approve`,
        mode: session.mode,
        target_schema: session.targetSchema,
        er_summary: erSummary,
        sql_preview: sql,
        warnings,
        logs: [...session.logs],
      };
      return approvalRes;
    }

    // College scenario
    const teachesCard = answers.teaches_cardinality || '1:N';
    const enrollmentPk = answers.enrollment_pk || 'enrollment_id';
    const { erSummary, sql: baseSql } = buildCollegeSql(
      session.targetSchema,
      teachesCard,
      enrollmentPk,
    );
    const sql = appendRoleDdl(baseSql);
    session.sqlPreview = sql;

    await pushStep(
      'compiling',
      'Deterministic SQL Compilation',
      'er_to_sql_compiler',
      `Compiled PostgreSQL DDL for ${erSummary.entities.length} entities and ${erSummary.relationships.length} relationships in schema "${session.targetSchema}"${
        session.createDbUser && session.dbUsername
          ? ` with login role "${session.dbUsername}"`
          : ''
      }. Awaiting human approval gate.`,
    );

    const approvalRes: NeedsApprovalResponse = {
      status: 'needs_approval',
      job_id: jobId,
      resume_url: `mock://n8n/resume/${jobId}/approve`,
      mode: session.mode,
      target_schema: session.targetSchema,
      er_summary: erSummary,
      sql_preview: sql,
      logs: [...session.logs],
    };
    return approvalRes;
  }

  // Phase === 'approve'
  await pushStep(
    'executing',
    'Approval Recorded',
    'approval_gate',
    'Human operator approved DDL execution in PostgreSQL.',
  );

  if (session.scenario === 'ecommerce') {
    const placesCard = session.clarificationAnswers?.places_cardinality || '1:N';
    const containsCard = session.clarificationAnswers?.contains_cardinality || 'M:N';

    await pushStep(
      'executing',
      'Execution Attempt 1',
      'postgres_executor',
      `PostgreSQL rejected statement: syntax error at or near "order" in schema "${session.targetSchema}".`,
    );
    await pushStep(
      'executing',
      'Autonomous Self-Repair',
      'sql_repair_agent',
      'Identified PostgreSQL reserved keyword collision ("order"). Renamed entity table to "orders" and updated all foreign key references.',
    );

    const { sql: baseRepairedSql } = buildEcommerceSql(
      session.targetSchema,
      session.mode,
      placesCard,
      containsCard,
      true,
    );
    const repairedSql =
      session.createDbUser && session.dbUsername
        ? `${baseRepairedSql}\n\n${buildRoleProvisioningSql(
            session.targetSchema,
            session.dbUsername,
            session.dbPassword ?? '',
            { maskPassword: true },
          )}`
        : baseRepairedSql;

    if (session.createDbUser && session.dbUsername) {
      await pushStep(
        'executing',
        'Role Provisioning',
        'postgres_role_manager',
        `Created PostgreSQL login role "${session.dbUsername}" and granted least-privilege schema access on "${session.targetSchema}".`,
      );
    }

    await pushStep(
      'executing',
      'Execution Attempt 2 & Verification',
      'constraint_verifier',
      'Migration executed cleanly. Verified valid inserts, duplicate PK block, invalid FK block, and NULL PK block (4/4 passed).',
    );

    const repairAttempts: RepairAttempt[] = [
      {
        attempt: 1,
        error: `ERROR: syntax error at or near "order" (CREATE TABLE ${session.targetSchema}.order)`,
        action_taken:
          'Renamed reserved keyword entity "order" to "orders" and rewrote referencing foreign keys.',
        resolved: true,
      },
    ];

    const tables: TablePreview[] = [
      {
        name: 'customer',
        columns: ['customer_id', 'name', 'email', 'phone'],
        sample_rows: [
          { customer_id: 1, name: 'Maya Lin', email: 'maya.lin@example.com', phone: '415-555-0142' },
          { customer_id: 2, name: 'Devon Brooks', email: 'devon.b@example.com', phone: '415-555-0198' },
          { customer_id: 3, name: 'Priya Nair', email: 'priya.nair@example.com', phone: '650-555-0117' },
        ],
      },
      {
        name: 'orders',
        columns: ['order_id', 'customer_id', 'order_date', 'total_amount', 'status'],
        sample_rows: [
          { order_id: 101, customer_id: 1, order_date: '2026-11-24', total_amount: 149.5, status: 'shipped' },
          { order_id: 102, customer_id: 2, order_date: '2026-11-25', total_amount: 89.0, status: 'processing' },
          { order_id: 103, customer_id: 3, order_date: '2026-11-26', total_amount: 312.25, status: 'delivered' },
        ],
      },
      {
        name: 'category',
        columns: ['category_id', 'name', 'description'],
        sample_rows: [
          { category_id: 1, name: 'Electronics', description: 'Audio, peripherals, and desktop accessories' },
          { category_id: 2, name: 'Stationery', description: 'Drafting pens and grid notebooks' },
        ],
      },
      {
        name: 'product',
        columns: ['product_id', 'name', 'price', 'stock_qty', 'category_id'],
        sample_rows: [
          { product_id: 10, name: 'Mechanical Keypad', price: 89.0, stock_qty: 42, category_id: 1 },
          { product_id: 11, name: 'USB-C Studio Mic', price: 149.5, stock_qty: 19, category_id: 1 },
          { product_id: 12, name: 'Grid Engineering Pad', price: 14.25, stock_qty: 120, category_id: 2 },
        ],
      },
    ];

    if (containsCard === 'M:N') {
      tables.push({
        name: 'order_items',
        columns: ['order_item_id', 'order_id', 'product_id', 'quantity'],
        sample_rows: [
          { order_item_id: 1, order_id: 101, product_id: 11, quantity: 1 },
          { order_item_id: 2, order_id: 102, product_id: 10, quantity: 1 },
          { order_item_id: 3, order_id: 103, product_id: 10, quantity: 3 },
        ],
      });
    }

    const createdRole: CreatedRoleInfo | undefined =
      session.createDbUser && session.dbUsername
        ? {
            username: session.dbUsername,
            schema: session.targetSchema,
            privileges: `USAGE, CREATE, DML on ${session.targetSchema}.*`,
            connection_snippet: `postgresql://${session.dbUsername}:<password>@localhost:5432/postgres?options=-csearch_path%3D${session.targetSchema}`,
          }
        : undefined;

    const completed: CompletedResponse = {
      status: 'completed',
      job_id: jobId,
      target_schema: session.targetSchema,
      sql_final: repairedSql,
      verification: {
        valid_inserts: true,
        duplicate_pk_blocked: true,
        bad_fk_blocked: true,
        null_pk_blocked: true,
      },
      repair_attempts: repairAttempts,
      tables,
      created_role: createdRole,
      logs: [...session.logs],
    };
    return completed;
  }

  // College completion
  const enrollmentPk = sanitizeIdentifier(
    session.clarificationAnswers?.enrollment_pk,
    'enrollment_id',
  );
  await pushStep(
    'executing',
    'PostgreSQL Execution',
    'postgres_executor',
    `Executed DDL in schema "${session.targetSchema}" with 0 syntax errors.`,
  );
  await pushStep(
    'executing',
    'Constraint Verification',
    'constraint_verifier',
    'Ran 4 integrity probes: valid inserts passed, duplicate PK blocked, invalid FK blocked, NULL PK blocked.',
  );

  const tables: TablePreview[] = [
    {
      name: 'department',
      columns: ['dept_id', 'name', 'office_location'],
      sample_rows: [
        { dept_id: 1, name: 'Computer Science', office_location: 'Gates Hall 302' },
        { dept_id: 2, name: 'Data Science', office_location: 'Turing Annex 110' },
      ],
    },
    {
      name: 'professor',
      columns: ['professor_id', 'name', 'expertise', 'dept_id'],
      sample_rows: [
        { professor_id: 10, name: 'Dr. Elena Rostova', expertise: 'Database Internals', dept_id: 1 },
        { professor_id: 11, name: 'Dr. Marcus Vance', expertise: 'Applied Machine Learning', dept_id: 2 },
      ],
    },
    {
      name: 'student',
      columns: ['student_id', 'name', 'major', 'email'],
      sample_rows: [
        { student_id: 1001, name: 'Aarav Patel', major: 'Computer Science', email: 'aarav.p@univ.edu' },
        { student_id: 1002, name: 'Sofia Chen', major: 'Data Science', email: 'sofia.c@univ.edu' },
        { student_id: 1003, name: 'Liam O’Connor', major: 'Computer Science', email: 'liam.o@univ.edu' },
      ],
    },
    {
      name: 'course',
      columns: ['course_id', 'title', 'credits', 'dept_id'],
      sample_rows: [
        { course_id: 401, title: 'Database Systems', credits: 4, dept_id: 1 },
        { course_id: 402, title: 'Agentic AI Workflows', credits: 3, dept_id: 2 },
      ],
    },
    {
      name: 'enrollments',
      columns: [enrollmentPk, 'student_id', 'course_id', 'enrolled_at'],
      sample_rows: [
        { [enrollmentPk]: 1, student_id: 1001, course_id: 401, enrolled_at: '2026-09-02' },
        { [enrollmentPk]: 2, student_id: 1002, course_id: 402, enrolled_at: '2026-09-02' },
        { [enrollmentPk]: 3, student_id: 1003, course_id: 401, enrolled_at: '2026-09-03' },
      ],
    },
  ];

  if (session.createDbUser && session.dbUsername) {
    await pushStep(
      'executing',
      'Role Provisioning',
      'postgres_role_manager',
      `Created PostgreSQL login role "${session.dbUsername}" and granted least-privilege schema access on "${session.targetSchema}".`,
    );
  }

  const createdRole: CreatedRoleInfo | undefined =
    session.createDbUser && session.dbUsername
      ? {
          username: session.dbUsername,
          schema: session.targetSchema,
          privileges: `USAGE, CREATE, DML on ${session.targetSchema}.*`,
          connection_snippet: `postgresql://${session.dbUsername}:<password>@localhost:5432/postgres?options=-csearch_path%3D${session.targetSchema}`,
        }
      : undefined;

  const completed: CompletedResponse = {
    status: 'completed',
    job_id: jobId,
    target_schema: session.targetSchema,
    sql_final: session.sqlPreview ?? '',
    verification: {
      valid_inserts: true,
      duplicate_pk_blocked: true,
      bad_fk_blocked: true,
      null_pk_blocked: true,
    },
    repair_attempts: [],
    tables,
    created_role: createdRole,
    logs: [...session.logs],
  };
  return completed;
}
