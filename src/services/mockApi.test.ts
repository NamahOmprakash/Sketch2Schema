import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mockAnalyzeDiagram,
  mockListSchemas,
  mockResumeWorkflow,
  setMockDelayForTests,
} from './mockApi';

setMockDelayForTests(0);

test('mockListSchemas returns available schemas', async () => {
  const res = await mockListSchemas();
  assert.ok(res.schemas.includes('college_db'));
  assert.ok(res.schemas.includes('ecommerce_v1'));
});

test('mock workflow runs full 5-step create flow and applies user clarification answers and DB role provisioning to DDL', async () => {
  const file = new File(['dummy'], 'university_er_notebook.jpg', {
    type: 'image/jpeg',
  });

  const step1 = await mockAnalyzeDiagram({
    file,
    mode: 'create',
    target_schema: 'campus_2026',
    create_db_user: true,
    db_username: 'campus_admin',
    db_password: 'StrongPassword99!',
  });
  assert.equal(step1.status, 'needs_clarification');
  assert.equal(step1.questions.length, 2);

  const step2 = await mockResumeWorkflow(step1.resume_url, {
    job_id: step1.job_id,
    answers: {
      teaches_cardinality: 'M:N',
      enrollment_pk: 'reg_id',
    },
  });
  assert.equal(step2.status, 'needs_approval');
  assert.equal(step2.target_schema, 'campus_2026');
  assert.ok(step2.sql_preview.includes('reg_id SERIAL PRIMARY KEY'));
  assert.ok(step2.sql_preview.includes('course_instructors'));
  assert.ok(step2.sql_preview.includes('CREATE ROLE campus_admin WITH LOGIN PASSWORD'));

  const step3 = await mockResumeWorkflow(step2.resume_url, {
    approved: true,
    job_id: step2.job_id,
  });
  assert.equal(step3.status, 'completed');
  assert.equal(step3.verification.valid_inserts, true);
  assert.equal(step3.verification.duplicate_pk_blocked, true);
  assert.equal(step3.verification.bad_fk_blocked, true);
  assert.equal(step3.verification.null_pk_blocked, true);
  assert.equal(step3.created_role?.username, 'campus_admin');
  assert.equal(step3.created_role?.schema, 'campus_2026');
  assert.ok(step3.tables.some((t) => t.name === 'enrollments' && t.columns.includes('reg_id')));
});

test('mock workflow runs update flow with destructive migration SQL and self-repair loop for reserved keyword order', async () => {
  const file = new File(['dummy'], 'ecommerce_orders_whiteboard.jpg', {
    type: 'image/jpeg',
  });

  const step1 = await mockAnalyzeDiagram({
    file,
    mode: 'update',
    target_schema: 'ecommerce_v1',
    notes: 'Add Category entity',
  });
  assert.equal(step1.status, 'needs_clarification');

  const step2 = await mockResumeWorkflow(step1.resume_url, {
    job_id: step1.job_id,
    answers: {
      places_cardinality: '1:N',
      contains_cardinality: 'M:N',
    },
  });
  assert.equal(step2.status, 'needs_approval');
  assert.equal(step2.mode, 'update');
  assert.ok(step2.sql_preview.includes('ALTER TABLE ecommerce_v1.product'));
  assert.ok(step2.sql_preview.includes('DROP COLUMN IF EXISTS'));

  const step3 = await mockResumeWorkflow(step2.resume_url, {
    approved: true,
    job_id: step2.job_id,
  });
  assert.equal(step3.status, 'completed');
  assert.equal(step3.repair_attempts.length, 1);
  assert.equal(step3.repair_attempts[0].resolved, true);
  assert.ok(step3.sql_final.includes('ecommerce_v1.orders'));
  assert.ok(step3.tables.some((t) => t.name === 'orders'));
});

test('mock workflow returns structured error state for blurry diagram', async () => {
  const file = new File(['dummy'], 'blurry_whiteboard_glare.jpg', {
    type: 'image/jpeg',
  });

  const res = await mockAnalyzeDiagram({
    file,
    mode: 'create',
    target_schema: 'test_schema',
  });
  assert.equal(res.status, 'error');
  assert.ok(res.message.toLowerCase().includes('blur'));
  assert.ok(res.logs.length >= 2);
});
