import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeSqlSafety,
  buildSqlFilename,
  tokenizeSql,
  validateSchemaName,
  validateUploadForm,
} from './sqlHelpers';

test('analyzeSqlSafety returns none for clean CREATE TABLE statements including ON DELETE actions', () => {
  const sql = `
    -- DROP TABLE comment should be ignored
    CREATE SCHEMA IF NOT EXISTS college_db;
    CREATE TABLE college_db.student (
      student_id SERIAL PRIMARY KEY,
      dept_id INTEGER REFERENCES college_db.department(dept_id) ON DELETE RESTRICT,
      advisor_id INTEGER REFERENCES college_db.professor(professor_id) ON DELETE CASCADE,
      name VARCHAR(120) NOT NULL
    );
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

test('validateUploadForm enforces file presence, schema requirement in update mode, and postgres URL format', () => {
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

  const valid = validateUploadForm({
    file: mockFile,
    mode: 'update',
    targetSchema: 'college_db',
    dbConnectionUrl: 'postgresql://postgres:secret@localhost:5432/app',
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
