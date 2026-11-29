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
  { label: 'DELETE', regex: /\bDELETE\b/i },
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
 * Validates Step 1 upload inputs prior to calling the webhook.
 */
export function validateUploadForm(params: {
  file: File | null;
  mode: WorkflowMode;
  targetSchema: string;
  dbConnectionUrl: string;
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
