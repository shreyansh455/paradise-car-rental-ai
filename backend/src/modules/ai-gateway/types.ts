export type GatewayProviderId = 'chatgpt' | 'gemini' | 'perplexity';

export interface GatewayCapabilities {
  streaming: boolean;
  streaming_mode: string;
  sessions: boolean;
  web_search: boolean;
  file_upload: boolean;
  tool_calling: boolean;
  image_input: boolean;
  structured_output: boolean;
  system_prompt: boolean;
  usage_tokens: boolean;
  max_message_chars: number;
}

export interface GatewayProviderStatus {
  id: GatewayProviderId;
  configured_locally: boolean;
  status: 'ready' | 'unconfigured' | 'configured_unverified' | 'auth_expired' | 'unreachable' | 'error';
  reachable: boolean | null;
  authenticated: boolean | null;
  error_code: string | null;
  error_message: string | null;
  capabilities: GatewayCapabilities;
}

export interface GatewayChatInput {
  provider?: GatewayProviderId;
  message: string;
  modelId?: string;
  sessionId?: string;
  webSearch?: boolean;
  client?: string;
}

export interface GatewayChatResult {
  requestId: string;
  provider: GatewayProviderId;
  modelId: string;
  content: string;
  sessionId: string;
  turnCount: number;
  latencyMs: number;
  attempts: number;
  usedFallback: boolean;
  /** Web2API does not provide token counts; kept false so billing/cost reports never guess. */
  usageTokensAvailable: false;
}

export interface GatewayUsageEvent {
  timestamp: string;
  requestId: string;
  provider: GatewayProviderId;
  modelId: string;
  status: 'ok' | 'error';
  latencyMs: number;
  usedFallback: boolean;
  inputChars: number;
  outputChars: number;
  errorCode?: string;
  usageTokensAvailable: false;
}

export interface GatewayConfig {
  /** Base URL of the local/private Unified AI Gateway service (never expose publicly without TLS & auth). */
  baseUrl: string;
  /** Server-side API key only. Never send to web or Android clients. */
  apiKey: string;
  /** Admin-selected primary provider. */
  defaultProvider: GatewayProviderId;
  /** Optional explicit fallback provider. If unset, failures throw instead of silently switching providers. */
  fallbackProvider?: GatewayProviderId;
  timeoutMs?: number;
  maxRetries?: number;
  onUsage?: (event: GatewayUsageEvent) => void;
}
