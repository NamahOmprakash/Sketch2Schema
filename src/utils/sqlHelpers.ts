import type { SqlSafetyReport, WorkflowMode } from '../types/workflow';

export type SqlTokenType =
  | 'keyword'
  | 'datatype'
  | 'string'
  | 'number'
  | 'comment'
  | 'operator'
  | 'plain';

export type SqlToken = {
  type: SqlTokenType;
  value: string;
};

const PG_SCHEMA_REGEX = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/;

const DESTRUCTIVE_PATTERNS: { label: string; regex: RegExp }[] = [
  { label: 'DROP', regex: /\bDROP\b/i },
  { label: 'DELETE', regex: /\bDELETE\s+FROM\b/i },
  { label: 'TRUNCATE', regex: /\bTRUNCATE\b/i },
  { label: 'ALTER COLUMN TYPE', regex: /\bALTER\s+COLUMN\s+[a-zA-Z_"][a-zA-Z0-9_".]*\s+(?:SET\s+DATA\s+)?TYPE\b/i },
];

const SQL_KEYWORDS = new Set([
  'CREATE',
  'SCHEMA',
  'TABLE',
  'ALTER',
  'ADD',
  'COLUMN',
  'DROP',
  'DELETE',
  'TRUNCATE',
  'IF',
  'NOT',
  'EXISTS',
  'PRIMARY',
  'KEY',
  'FOREIGN',
  'REFERENCES',
  'UNIQUE',
  'NULL',
  'DEFAULT',
  'CHECK',
  'CONSTRAINT',
  'ON',
  'CASCADE',
  'RESTRICT',
  'SET',
  'TYPE',
  'USING',
  'INSERT',
  'INTO',
  'VALUES',
  'UPDATE',
  'WHERE',
  'SELECT',
  'FROM',
  'BEGIN',
  'COMMIT',
  'INDEX',
  'RENAME',
  'TO',
  'DATA',
  'ROLE',
  'USER',
  'WITH',
  'LOGIN',
  'PASSWORD',
  'GRANT',
  'USAGE',
  'ALL',
  'TABLES',
  'SEQUENCES',
  'IN',
  'PRIVILEGES',
  'DO',
  'END',
  'THEN',
  'ELSIF',
  'ELSE',
  'LANGUAGE',
]);

const SQL_DATATYPES = new Set([
  'SERIAL',
  'BIGSERIAL',
  'INT',
  'INTEGER',
  'BIGINT',
  'SMALLINT',
  'VARCHAR',
  'CHAR',
  'TEXT',
  'NUMERIC',
  'DECIMAL',
  'BOOLEAN',
  'BOOL',
  'DATE',
  'TIMESTAMP',
  'TIMESTAMPTZ',
  'UUID',
  'JSON',
  'JSONB',
  'REAL',
  'DOUBLE',
  'PRECISION',
]);

/**
 * Strips SQL line comments (-- ...) and block comments before keyword scanning
 * so harmless remarks do not trigger false-positive destructive warnings.
 */
export function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ');
}

/**
 * Inspects SQL preview text, workflow mode, and backend warnings to determine
 * whether to show a caution (amber) or destructive (crimson) approval banner.
 */
export function analyzeSqlSafety(
  sql: string,
  mode: WorkflowMode,
  backendWarnings: string[] = [],
): SqlSafetyReport {
  const cleaned = stripSqlComments(sql).replace(/\bON\s+DELETE\b/gi, 'ON_FK_ACTION');
  const destructiveKeywords: string[] = [];

  for (const pattern of DESTRUCTIVE_PATTERNS) {
    if (pattern.regex.test(cleaned)) {
      destructiveKeywords.push(pattern.label);
    }
  }

  const reasons: string[] = [];

  if (destructiveKeywords.length > 0) {
    reasons.push(
      `Contains potentially destructive SQL operations: ${destructiveKeywords.join(', ')}.`,
    );
  }

  if (mode === 'update') {
    reasons.push(
      'Update mode will apply migration statements directly to an existing PostgreSQL schema.',
    );
  }

  for (const warning of backendWarnings) {
    const trimmed = warning.trim();
    if (trimmed && !reasons.includes(trimmed)) {
      reasons.push(trimmed);
    }
  }

  if (destructiveKeywords.length > 0) {
    return {
      level: 'danger',
      reasons,
      destructiveKeywords,
    };
  }

  if (mode === 'update' || reasons.length > 0) {
    return {
      level: 'warning',
      reasons,
      destructiveKeywords,
    };
  }

  return {
    level: 'none',
    reasons: [],
    destructiveKeywords: [],
  };
}

/**
 * Validates a PostgreSQL schema identifier when non-empty.
 */
export function validateSchemaName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) {
    return null;
  }
  if (!PG_SCHEMA_REGEX.test(trimmed)) {
    return 'Use letters, numbers, and underscores only (must start with a letter or underscore).';
  }
  return null;
}

/**
 * Validates a PostgreSQL login role / username.
 */
export function validatePgUsername(username: string): string | null {
  const trimmed = username.trim();
  if (!trimmed) {
    return 'Enter a PostgreSQL username.';
  }
  if (!PG_SCHEMA_REGEX.test(trimmed)) {
    return 'Username must start with a letter or underscore and use only letters, numbers, and underscores.';
  }
  const lower = trimmed.toLowerCase();
  if (lower === 'postgres' || lower.startsWith('pg_')) {
    return 'System role names ("postgres" or "pg_*") are reserved. Choose a custom username.';
  }
  return null;
}

/**
 * Validates a PostgreSQL role password.
 */
export function validatePgPassword(password: string): string | null {
  if (!password || !password.trim()) {
    return 'Enter a password for the new PostgreSQL user.';
  }
  if (password.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  return null;
}

/**
 * Generates a strong PostgreSQL-safe password avoiding quote/backslash characters.
 */
export function generateStrongPassword(length = 16): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*-_+=';
  const all = upper + lower + digits + symbols;

  const nextByte = (): number => {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return buf[0];
    }
    return Math.floor(Math.random() * 0xffffffff);
  };

  const required = [
    upper[nextByte() % upper.length],
    lower[nextByte() % lower.length],
    digits[nextByte() % digits.length],
    symbols[nextByte() % symbols.length],
  ];

  const chars = [...required];
  while (chars.length < Math.max(8, length)) {
    chars.push(all[nextByte() % all.length]);
  }

  // Fisher-Yates shuffle
  for (let i = chars.length - 1; i > 0; i--) {
    const j = nextByte() % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}

/**
 * Emits deterministic PostgreSQL role provisioning and least-privilege schema grants.
 * Password is masked in UI previews by default so secrets are not exposed in screenshots or logs.
 */
export function buildRoleProvisioningSql(
  schema: string,
  username: string,
  password: string,
  options: { maskPassword?: boolean } = {},
): string {
  const safeUser = username.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');
  const safeSchema = schema.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_') || 'public';
  const maskPassword = options.maskPassword ?? true;
  const passwordLiteral = maskPassword
    ? '********'
    : password.replace(/'/g, "''");

  return [
    `-- Provision dedicated PostgreSQL login role for "${safeSchema}"`,
    `CREATE ROLE ${safeUser} WITH LOGIN PASSWORD '${passwordLiteral}';`,
    `GRANT USAGE, CREATE ON SCHEMA ${safeSchema} TO ${safeUser};`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${safeSchema} TO ${safeUser};`,
    `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${safeSchema} TO ${safeUser};`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA ${safeSchema}`,
    `  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${safeUser};`,
  ].join('\n');
}

/**
 * Validates Step 1 upload inputs prior to calling the webhook.
 */
export function validateUploadForm(params: {
  file: File | null;
  mode: WorkflowMode;
  targetSchema: string;
  dbConnectionUrl: string;
  createDbUser?: boolean;
  dbUsername?: string;
  dbPassword?: string;
}): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};

  if (!params.file) {
    errors.file = 'Upload a JPG or PNG photo of your ER diagram to continue.';
  } else {
    const allowedTypes = ['image/jpeg', 'image/png', 'image/jpg'];
    const lowerName = params.file.name.toLowerCase();
    const hasValidExt =
      lowerName.endsWith('.jpg') ||
      lowerName.endsWith('.jpeg') ||
      lowerName.endsWith('.png');
    if (params.file.type && !allowedTypes.includes(params.file.type) && !hasValidExt) {
      errors.file = 'Only JPG and PNG images are supported.';
    }
  }

  const trimmedSchema = params.targetSchema.trim();
  if (params.mode === 'update' && !trimmedSchema) {
    errors.targetSchema = 'Select or enter the existing schema to update.';
  } else if (trimmedSchema) {
    const schemaError = validateSchemaName(trimmedSchema);
    if (schemaError) {
      errors.targetSchema = schemaError;
    }
  }

  if (params.createDbUser) {
    const userError = validatePgUsername(params.dbUsername ?? '');
    if (userError) {
      errors.dbUsername = userError;
    }
    const passError = validatePgPassword(params.dbPassword ?? '');
    if (passError) {
      errors.dbPassword = passError;
    }
  }

  const trimmedDbUrl = params.dbConnectionUrl.trim();
  if (
    trimmedDbUrl &&
    !/^postgres(?:ql)?:\/\/.+/i.test(trimmedDbUrl)
  ) {
    errors.dbConnectionUrl =
      'Connection URL must start with postgresql:// or postgres://';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Produces a clean filename for downloading generated PostgreSQL DDL.
 */
export function buildSqlFilename(schemaName: string): string {
  const safe = schemaName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${safe || 'sketch2schema'}_schema.sql`;
}

/**
 * Tokenizes PostgreSQL DDL line-by-line for crisp syntax highlighting without external heavy libs.
 */
export function tokenizeSqlLine(line: string): SqlToken[] {
  const tokens: SqlToken[] = [];
  let i = 0;

  while (i < line.length) {
    // Single-line comment
    if (line[i] === '-' && line[i + 1] === '-') {
      tokens.push({ type: 'comment', value: line.slice(i) });
      break;
    }

    // Single-quoted string literal
    if (line[i] === "'") {
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "'" && line[j + 1] === "'") {
          j += 2;
        } else if (line[j] === "'") {
          j += 1;
          break;
        } else {
          j += 1;
        }
      }
      tokens.push({ type: 'string', value: line.slice(i, j) });
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(line[i]) && (i === 0 || !/[a-zA-Z_]/.test(line[i - 1]))) {
      let j = i;
      while (j < line.length && /[0-9.]/.test(line[j])) {
        j += 1;
      }
      tokens.push({ type: 'number', value: line.slice(i, j) });
      i = j;
      continue;
    }

    // Words (keywords, types, identifiers)
    if (/[a-zA-Z_]/.test(line[i])) {
      let j = i;
      while (j < line.length && /[a-zA-Z0-9_]/.test(line[j])) {
        j += 1;
      }
      const word = line.slice(i, j);
      const upper = word.toUpperCase();
      if (SQL_KEYWORDS.has(upper)) {
        tokens.push({ type: 'keyword', value: word });
      } else if (SQL_DATATYPES.has(upper)) {
        tokens.push({ type: 'datatype', value: word });
      } else {
        tokens.push({ type: 'plain', value: word });
      }
      i = j;
      continue;
    }

    // Punctuation & operators
    if (/[(),;=.<>+-]/.test(line[i])) {
      tokens.push({ type: 'operator', value: line[i] });
      i += 1;
      continue;
    }

    // Whitespace or other characters
    let j = i;
    while (
      j < line.length &&
      !/[a-zA-Z0-9_'(),;=.<>+-]/.test(line[j])
    ) {
      j += 1;
    }
    tokens.push({ type: 'plain', value: line.slice(i, j) });
    i = j;
  }

  return tokens;
}

export function tokenizeSql(sql: string): SqlToken[][] {
  return sql.split('\n').map(tokenizeSqlLine);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
