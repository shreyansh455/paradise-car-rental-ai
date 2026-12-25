/**
 * Standalone, opt-in client for the Unified AI Gateway (Web2API adapter).
 *
 * IMPORTANT:
 * - This module does NOT replace Paradise's production Claude/rule-based assistant.
 * - It has NO database handle and cannot execute SQL or administrative mutations directly.
 * - Paradise Intelligence memory, RBAC, confirmation flows, and tool permissions remain completely separate.
 * - Fallback to another provider occurs ONLY when `fallbackProvider` is explicitly configured.
 */
import type {
  GatewayChatInput,
  GatewayChatResult,
  GatewayConfig,
  GatewayProviderId,
  GatewayProviderStatus,
} from './types.ts';

export class GatewayClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly provider?: string;
  readonly retryable: boolean;

  constructor(code: string, message: string, options: { status: number; provider?: string; retryable?: boolean }) {
    super(message);
    this.name = 'GatewayClientError';
    this.code = code;
    this.status = options.status;
    this.provider = options.provider;
    this.retryable = Boolean(options.retryable);
  }
}

export class UnifiedGatewayClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private defaultProvider: GatewayProviderId;
  private fallbackProvider?: GatewayProviderId;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly onUsage?: GatewayConfig['onUsage'];

  constructor(config: GatewayConfig) {
    if (!config.baseUrl.trim()) {
      throw new Error('UnifiedGatewayClient requires baseUrl.');
    }
    if (!config.apiKey.trim()) {
      throw new Error('UnifiedGatewayClient requires a server-side apiKey.');
    }
    this.baseUrl = config.baseUrl.trim().replace(/\/+$/, '');
    this.apiKey = config.apiKey.trim();
    this.defaultProvider = config.defaultProvider;
    this.fallbackProvider = config.fallbackProvider;
    this.timeoutMs = Math.max(500, config.timeoutMs ?? 60_000);
    this.maxRetries = Math.max(0, Math.min(3, config.maxRetries ?? 1));
    this.onUsage = config.onUsage;
  }

  /** Runtime admin-configurable provider selection without touching production credentials or memory. */
  configureProviders(defaultProvider: GatewayProviderId, fallbackProvider?: GatewayProviderId): void {
    this.defaultProvider = defaultProvider;
    this.fallbackProvider = fallbackProvider === defaultProvider ? undefined : fallbackProvider;
  }

  getActiveConfig(): { defaultProvider: GatewayProviderId; fallbackProvider?: GatewayProviderId } {
    return { defaultProvider: this.defaultProvider, fallbackProvider: this.fallbackProvider };
  }

  async listProviders(probe = false): Promise<GatewayProviderStatus[]> {
    const res = await this.fetchJson<{ providers: GatewayProviderStatus[] }>(
      `/v1/gateway/providers?probe=${probe ? 'true' : 'false'}`,
      { method: 'GET' },
    );
    return res.providers;
  }

  async chat(input: GatewayChatInput): Promise<GatewayChatResult> {
    const primary = input.provider ?? this.defaultProvider;
    const candidates: GatewayProviderId[] = [primary];
    if (this.fallbackProvider && this.fallbackProvider !== primary) {
      candidates.push(this.fallbackProvider);
    }

    let lastError: GatewayClientError | null = null;
    for (let i = 0; i < candidates.length; i += 1) {
      const provider = candidates[i]!;
      const usedFallback = i > 0;
      const started = Date.now();
      try {
        const result = await this.callChatWithRetry(provider, input, usedFallback);
        this.emitUsage({
          timestamp: new Date().toISOString(),
          requestId: result.requestId,
          provider,
          modelId: result.modelId,
          status: 'ok',
          latencyMs: Date.now() - started,
          usedFallback,
          inputChars: input.message.length,
          outputChars: result.content.length,
          usageTokensAvailable: false,
        });
        return result;
      } catch (err) {
        const normalized =
          err instanceof GatewayClientError
            ? err
            : new GatewayClientError('PROVIDER_UNREACHABLE', err instanceof Error ? err.message : 'Gateway request failed', {
                status: 503,
                provider,
                retryable: true,
              });
        lastError = normalized;
        this.emitUsage({
          timestamp: new Date().toISOString(),
          requestId: '',
          provider,
          modelId: input.modelId ?? 'auto',
          status: 'error',
          latencyMs: Date.now() - started,
          usedFallback,
          inputChars: input.message.length,
          outputChars: 0,
          errorCode: normalized.code,
          usageTokensAvailable: false,
        });
        // Never fallback on client-side invalid API key or unsupported capability errors.
        if (normalized.code === 'INVALID_API_KEY' || normalized.code === 'AUTH_REQUIRED' || normalized.code === 'UNSUPPORTED_CAPABILITY') {
          throw normalized;
        }
      }
    }
    throw lastError ?? new GatewayClientError('PROVIDER_ERROR', 'All configured gateway providers failed.', { status: 502 });
  }

  private async callChatWithRetry(
    provider: GatewayProviderId,
    input: GatewayChatInput,
    usedFallback: boolean,
  ): Promise<GatewayChatResult> {
    let lastError: GatewayClientError | null = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      try {
        const body = await this.fetchJson<{
          request_id: string;
          provider: GatewayProviderId;
          model_id: string;
          content: string;
          session_id: string;
          turn_count: number;
          latency_ms: number;
          attempts: number;
        }>('/v1/gateway/chat', {
          method: 'POST',
          body: JSON.stringify({
            provider,
            message: input.message,
            model_id: input.modelId ?? 'auto',
            session_id: input.sessionId,
            web_search: Boolean(input.webSearch),
            stream: false,
            client: input.client ?? 'paradise-backend',
          }),
        });
        return {
          requestId: body.request_id,
          provider: body.provider,
          modelId: body.model_id,
          content: body.content,
          sessionId: body.session_id,
          turnCount: body.turn_count,
          latencyMs: body.latency_ms,
          attempts: attempt + 1,
          usedFallback,
          usageTokensAvailable: false,
        };
      } catch (err) {
        const normalized =
          err instanceof GatewayClientError
            ? err
            : new GatewayClientError('PROVIDER_UNREACHABLE', err instanceof Error ? err.message : 'Network error', {
                status: 503,
                provider,
                retryable: true,
              });
        lastError = normalized;
        if (!normalized.retryable || attempt >= this.maxRetries) {
          throw normalized;
        }
      }
    }
    throw lastError!;
  }

  private async fetchJson<T>(path: string, init: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
          ...(init.headers ?? {}),
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new GatewayClientError(
        isTimeout ? 'PROVIDER_TIMEOUT' : 'PROVIDER_UNREACHABLE',
        isTimeout ? `Gateway timed out after ${this.timeoutMs}ms.` : 'Unified AI Gateway is unreachable.',
        { status: isTimeout ? 504 : 503, retryable: true },
      );
    }

    const payload = (await response.json().catch(() => ({}))) as {
      error?: { code?: string; message?: string; provider?: string; retryable?: boolean };
    };
    if (!response.ok) {
      throw new GatewayClientError(
        payload.error?.code ?? 'PROVIDER_ERROR',
        payload.error?.message ?? `Gateway returned HTTP ${response.status}.`,
        {
          status: response.status,
          provider: payload.error?.provider,
          retryable: Boolean(payload.error?.retryable),
        },
      );
    }
    return payload as T;
  }

  private emitUsage(event: Parameters<NonNullable<GatewayConfig['onUsage']>>[0]): void {
    try {
      this.onUsage?.(event);
    } catch {
      // Usage telemetry must never break the chat response.
    }
  }
}
