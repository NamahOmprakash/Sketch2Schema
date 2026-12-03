import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatAIProviderSummary,
  formatVisionPhaseLabel,
  getCachedHealth,
  getVisionToolId,
  listConnections,
  login,
  resetHealthCache,
  setInMemoryCsrfToken,
} from './saasApi';

test('saasApi sends credentials=include, X-CSRF-Token from in-memory/cookie state, and refreshes transparently on 401', async () => {
  const originalFetch = globalThis.fetch;
  const calls: { url: string; method: string; csrf: string | null; creds: RequestCredentials | undefined }[] = [];
  let firstProtectedAttempt = true;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers || {});
    calls.push({
      url,
      method: init?.method || 'GET',
      csrf: headers.get('X-CSRF-Token'),
      creds: init?.credentials,
    });

    if (url.endsWith('/api/auth/login')) {
      return new Response(
        JSON.stringify({
          authenticated: true,
          csrf_token: 'csrf-initial-token',
          message: 'ok',
          user: { id: 'u1', full_name: 'Alice', email: 'a@example.com', is_active: true, created_at: '2026-01-01T00:00:00Z' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.endsWith('/api/connections') && firstProtectedAttempt) {
      firstProtectedAttempt = false;
      return new Response(JSON.stringify({ error_code: 'TOKEN_EXPIRED', message: 'Expired' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.endsWith('/api/auth/refresh')) {
      return new Response(
        JSON.stringify({
          authenticated: true,
          csrf_token: 'csrf-rotated-token',
          message: 'refreshed',
          user: { id: 'u1', full_name: 'Alice', email: 'a@example.com', is_active: true, created_at: '2026-01-01T00:00:00Z' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.endsWith('/api/connections')) {
      return new Response(JSON.stringify({ connections: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  try {
    await login({ email: 'a@example.com', password: 'Password123!' });
    const conns = await listConnections();
    assert.deepEqual(conns, []);

    assert.equal(calls.length, 4);
    assert.ok(calls.every((c) => c.creds === 'include'));
    assert.ok(calls[2].url.endsWith('/api/auth/refresh'));
    assert.equal(calls[2].csrf, 'csrf-initial-token');
    assert.ok(calls[3].url.endsWith('/api/connections'));
  } finally {
    setInMemoryCsrfToken('');
    globalThis.fetch = originalFetch;
  }
});

test('getCachedHealth fetches backend AI provider info and formats Ollama/Gemini labels', async () => {
  const originalFetch = globalThis.fetch;
  resetHealthCache();
  let healthCalls = 0;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/health')) {
      healthCalls += 1;
      return new Response(
        JSON.stringify({
          status: 'ok',
          service: 'Sketch2Schema Backend',
          database: 'connected',
          ai: {
            orchestrator_mode: 'direct',
            vision_provider: 'ollama',
            vision_model: 'qwen2.5vl:7b',
            reasoning_provider: 'ollama',
            reasoning_model: 'qwen3:8b',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  try {
    const [h1, h2] = await Promise.all([getCachedHealth(), getCachedHealth()]);
    assert.equal(healthCalls, 1);
    assert.ok(h1?.ai);
    assert.equal(h1?.ai?.vision_model, 'qwen2.5vl:7b');
    assert.equal(h2?.ai?.reasoning_model, 'qwen3:8b');
    assert.equal(
      formatAIProviderSummary(h1?.ai),
      'Ollama (qwen2.5vl:7b Vision · qwen3:8b Reasoning)',
    );
    assert.equal(
      formatVisionPhaseLabel(h1?.ai),
      'Analyzing ER Diagram with Ollama (qwen2.5vl:7b)',
    );
    assert.equal(getVisionToolId(h1?.ai), 'ollama_vision');

    const hybridLabel = formatAIProviderSummary({
      orchestrator_mode: 'direct',
      vision_provider: 'ollama',
      vision_model: 'qwen2.5vl:7b',
      reasoning_provider: 'gemini',
      reasoning_model: 'gemini-2.5-flash',
    });
    assert.equal(
      hybridLabel,
      'Ollama Vision (qwen2.5vl:7b) · Google Gemini Reasoning (gemini-2.5-flash)',
    );
  } finally {
    resetHealthCache();
    globalThis.fetch = originalFetch;
  }
});
