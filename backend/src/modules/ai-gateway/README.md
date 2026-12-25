# Paradise AI Gateway Integration Module (Opt-In)

This module (`backend/src/modules/ai-gateway/`) provides an isolated, server-side client for the local Unified AI Gateway (`tools/Web2API/gateway`).

- Does **not** replace `backend/src/modules/staff/assistant-claude.ts` or the rule-based assistant.
- Has **no** database access and cannot execute SQL or admin actions directly.
- Keeps Paradise Intelligence memory, RBAC, confirmation flows, and tool permissions completely separate from the model provider.
- Supports explicit opt-in fallback only when `fallbackProvider` is configured.
- Logs character counts and latency via `onUsage`; `usageTokensAvailable` is explicitly `false` because Web2API does not report real token counts.
