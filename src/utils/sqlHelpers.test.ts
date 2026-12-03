import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeSqlSafety,
  buildRoleProvisioningSql,
  buildSqlFilename,
  generateStrongPassword,
  tokenizeSql,
  validatePgPassword,
  validatePgUsername,
  validateSchemaName,
  validateUploadForm,
} from './sqlHelpers';

test('analyzeSqlSafety returns none for clean CREATE TABLE statements including ON DELETE and GRANT privileges', () => {
  const sql = `
    -- DROP TABLE comment should be ignored
    CREATE SCHEMA IF NOT EXISTS college_db;
    CREATE TABLE college_db.student (
      student_id SERIAL PRIMARY KEY,
      dept_id INTEGER REFERENCES college_db.department(dept_id) ON DELETE RESTRICT,
      advisor_id INTEGER REFERENCES college_db.professor(professor_id) ON DELETE CASCADE,
      name VARCHAR(120) NOT NULL
    );
    CREATE ROLE college_app WITH LOGIN PASSWORD '********';
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA college_db TO college_app;
  `;
  const report = analyzeSqlSafety(sql, 'create');
  assert.equal(report.level, 'none');
  assert.equal(report.destructiveKeywords.length, 0);
  assert.equal(report.reasons.length, 0);
});

test('analyzeSqlSafety returns warning for update mode without destructive SQL', () => {
  const sql = `
    ALTER TABLE college_db.student
      ADD COLUMN IF NOT EXISTS advisor_id INTEGER;
  `;
  const report = analyzeSqlSafety(sql, 'update');
  assert.equal(report.level, 'warning');
  assert.equal(report.destructiveKeywords.length, 0);
  assert.ok(report.reasons.some((r) => r.toLowerCase().includes('update mode')));
});

test('analyzeSqlSafety returns danger when DROP, DELETE, TRUNCATE, or ALTER COLUMN TYPE appear', () => {
  const sql = `
    ALTER TABLE shop.product
      ALTER COLUMN price TYPE NUMERIC(12, 2),
      DROP COLUMN IF EXISTS legacy_tag;
    DELETE FROM shop.audit_log WHERE archived = true;
    TRUNCATE TABLE shop.temp_cache;
  `;
  const report = analyzeSqlSafety(sql, 'create');
  assert.equal(report.level, 'danger');
  assert.deepEqual(report.destructiveKeywords.sort(), [
    'ALTER COLUMN TYPE',
    'DELETE',
    'DROP',
    'TRUNCATE',
  ]);
});

test('validateSchemaName accepts valid identifiers and rejects invalid ones', () => {
  assert.equal(validateSchemaName(''), null);
  assert.equal(validateSchemaName('college_db_2026'), null);
  assert.equal(validateSchemaName('_internal'), null);
  assert.notEqual(validateSchemaName('123_invalid'), null);
  assert.notEqual(validateSchemaName('bad-schema-name'), null);
});

test('validatePgUsername and validatePgPassword enforce PostgreSQL role rules', () => {
  assert.equal(validatePgUsername('college_app'), null);
  assert.notEqual(validatePgUsername(''), null);
  assert.notEqual(validatePgUsername('postgres'), null);
  assert.notEqual(validatePgUsername('pg_monitor'), null);
  assert.notEqual(validatePgUsername('9baduser'), null);

  assert.equal(validatePgPassword('StrongPass!99'), null);
  assert.notEqual(validatePgPassword(''), null);
  assert.notEqual(validatePgPassword('short7'), null);
});

test('generateStrongPassword returns at least 16 chars with mixed classes and no quotes', () => {
  const pwd = generateStrongPassword(16);
  assert.equal(pwd.length, 16);
  assert.match(pwd, /[A-Z]/);
  assert.match(pwd, /[a-z]/);
  assert.match(pwd, /[0-9]/);
  assert.ok(!pwd.includes("'"));
});

test('buildRoleProvisioningSql generates CREATE ROLE and schema GRANT statements', () => {
  const masked = buildRoleProvisioningSql('college_db', 'college_app', 'Secret123!');
  assert.ok(masked.includes("CREATE ROLE college_app WITH LOGIN PASSWORD '********';"));
  assert.ok(masked.includes('GRANT USAGE, CREATE ON SCHEMA college_db TO college_app;'));

  const unmasked = buildRoleProvisioningSql('college_db', 'college_app', "P@ss'123", {
    maskPassword: false,
  });
  assert.ok(unmasked.includes("PASSWORD 'P@ss''123'"));
});

test('validateUploadForm enforces file presence, schema requirement in update mode, DB user fields, and postgres URL format', () => {
  const mockFile = new File(['abc'], 'diagram.png', { type: 'image/png' });

  const missingFile = validateUploadForm({
    file: null,
    mode: 'create',
    targetSchema: 'college_db',
    dbConnectionUrl: '',
  });
  assert.equal(missingFile.valid, false);
  assert.ok(missingFile.errors.file);

  const missingUpdateSchema = validateUploadForm({
    file: mockFile,
    mode: 'update',
    targetSchema: '   ',
    dbConnectionUrl: '',
  });
  assert.equal(missingUpdateSchema.valid, false);
  assert.ok(missingUpdateSchema.errors.targetSchema);

  const badDbUrl = validateUploadForm({
    file: mockFile,
    mode: 'create',
    targetSchema: 'college_db',
    dbConnectionUrl: 'mysql://root@localhost/db',
  });
  assert.equal(badDbUrl.valid, false);
  assert.ok(badDbUrl.errors.dbConnectionUrl);

  const badRole = validateUploadForm({
    file: mockFile,
    mode: 'create',
    targetSchema: 'college_db',
    dbConnectionUrl: '',
    createDbUser: true,
    dbUsername: 'postgres',
    dbPassword: '123',
  });
  assert.equal(badRole.valid, false);
  assert.ok(badRole.errors.dbUsername);
  assert.ok(badRole.errors.dbPassword);

  const valid = validateUploadForm({
    file: mockFile,
    mode: 'update',
    targetSchema: 'college_db',
    dbConnectionUrl: 'postgresql://postgres:secret@localhost:5432/app',
    createDbUser: true,
    dbUsername: 'campus_writer',
    dbPassword: 'StrongPassword99!',
  });
  assert.equal(valid.valid, true);
});

test('tokenizeSql classifies keywords, datatypes, strings, numbers, and comments', () => {
  const lines = tokenizeSql(`-- Header\nCREATE TABLE t (id SERIAL, price NUMERIC(10, 2), label TEXT DEFAULT 'ok');`);
  assert.equal(lines.length, 2);
  assert.equal(lines[0][0].type, 'comment');
  assert.ok(lines[1].some((t) => t.type === 'keyword' && t.value === 'CREATE'));
  assert.ok(lines[1].some((t) => t.type === 'datatype' && t.value === 'SERIAL'));
  assert.ok(lines[1].some((t) => t.type === 'string' && t.value === "'ok'"));
  assert.ok(lines[1].some((t) => t.type === 'number' && t.value === '10'));
});

test('buildSqlFilename normalizes schema name cleanly', () => {
  assert.equal(buildSqlFilename('College DB!'), 'college_db_schema.sql');
  assert.equal(buildSqlFilename(''), 'sketch2schema_schema.sql');
});
