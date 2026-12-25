/**
 * Unit/integration tests for the isolated Paradise AI Gateway client module.
 * Uses a local Node HTTP mock server — never modifies Paradise production AI or database.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { GatewayClientError, UnifiedGatewayClient } from '../src/modules/ai-gateway/provider.ts';
import type { GatewayUsageEvent } from '../src/modules/ai-gateway/types.ts';

let server: http.Server;
let baseUrl: string;
let mode: 'ok' | 'primary_fail' | 'slow' | 'bad_key' = 'ok';

before(async () => {
  server = http.createServer((req, res) => {
    const auth = req.headers.authorization;
    if (auth !== 'Bearer test-gw-key') {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'INVALID_API_KEY', message: 'Invalid gateway API key.', retryable: false } }));
      return;
    }

    if (req.url?.startsWith('/v1/gateway/providers')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ providers: [{ id: 'gemini', configured_locally: true, status: 'ready' }] }));
      return;
    }

    if (req.url === '/v1/gateway/chat' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { provider: string; model_id: string };
        if (mode === 'slow') {
          setTimeout(() => {
            if (!res.writableEnded) {
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ request_id: 'req_slow', provider: body.provider, model_id: body.model_id, content: 'late', session_id: 's1', turn_count: 1, latency_ms: 900 }));
            }
          }, 900);
          return;
        }
        if (mode === 'primary_fail' && body.provider === 'chatgpt') {
          res.writeHead(503, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 'PROVIDER_AUTH_EXPIRED', message: 'chatgpt expired', provider: 'chatgpt', retryable: false } }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          request_id: 'req_ok_1',
          provider: body.provider,
          model_id: body.model_id,
          content: `Reply from ${body.provider}`,
          session_id: 'gw_test_1',
          turn_count: 1,
          latency_ms: 42,
        }));
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('Paradise UnifiedGatewayClient (isolated, non-production)', () => {
  test('selects configured provider and tracks usage without fabricating tokens', async () => {
    mode = 'ok';
    const usage: GatewayUsageEvent[] = [];
    const client = new UnifiedGatewayClient({
      baseUrl,
      apiKey: 'test-gw-key',
      defaultProvider: 'gemini',
      onUsage: (ev) => usage.push(ev),
    });

    const res = await client.chat({ message: 'Namaste' });
    assert.equal(res.provider, 'gemini');
    assert.equal(res.content, 'Reply from gemini');
    assert.equal(res.usedFallback, false);
    assert.equal(res.usageTokensAvailable, false);
    assert.equal(usage.length, 1);
    assert.equal(usage[0]?.usageTokensAvailable, false);
  });

  test('does NOT fallback when fallbackProvider is unset', async () => {
    mode = 'primary_fail';
    const client = new UnifiedGatewayClient({
      baseUrl,
      apiKey: 'test-gw-key',
      defaultProvider: 'chatgpt',
      maxRetries: 0,
    });

    await assert.rejects(
      () => client.chat({ message: 'Hello' }),
      (err: unknown) => err instanceof GatewayClientError && err.code === 'PROVIDER_AUTH_EXPIRED',
    );
  });

  test('falls back ONLY when fallbackProvider is explicitly configured', async () => {
    mode = 'primary_fail';
    const usage: GatewayUsageEvent[] = [];
    const client = new UnifiedGatewayClient({
      baseUrl,
      apiKey: 'test-gw-key',
      defaultProvider: 'chatgpt',
      fallbackProvider: 'perplexity',
      maxRetries: 0,
      onUsage: (ev) => usage.push(ev),
    });

    const res = await client.chat({ message: 'Hello' });
    assert.equal(res.provider, 'perplexity');
    assert.equal(res.usedFallback, true);
    assert.equal(usage.length, 2);
    assert.equal(usage[0]?.status, 'error');
    assert.equal(usage[1]?.status, 'ok');
  });

  test('rejects invalid API key immediately without fallback', async () => {
    mode = 'ok';
    const client = new UnifiedGatewayClient({
      baseUrl,
      apiKey: 'wrong-key',
      defaultProvider: 'chatgpt',
      fallbackProvider: 'gemini',
      maxRetries: 0,
    });

    await assert.rejects(
      () => client.chat({ message: 'Hello' }),
      (err: unknown) => err instanceof GatewayClientError && err.code === 'INVALID_API_KEY',
    );
  });

  test('times out cleanly with PROVIDER_TIMEOUT', async () => {
    mode = 'slow';
    const client = new UnifiedGatewayClient({
      baseUrl,
      apiKey: 'test-gw-key',
      defaultProvider: 'gemini',
      timeoutMs: 500,
      maxRetries: 0,
    });

    await assert.rejects(
      () => client.chat({ message: 'Slow call' }),
      (err: unknown) => err instanceof GatewayClientError && err.code === 'PROVIDER_TIMEOUT',
    );
  });
});
