/**
 * Test-only stand-in for the Claude Messages API. Each test queues "turns": a function that receives the request
 * body and returns the assistant content (tool calls or text). Every request is recorded for assertions.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

type Block = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown };
export type Turn = (body: Record<string, any>) => { content: Block[]; stop_reason?: string } | { status: number; error: string };

export const fake = {
  turns: [] as Turn[],
  requests: [] as { headers: Record<string, string | string[] | undefined>; body: Record<string, any> }[],
  reset() {
    this.turns = [];
    this.requests = [];
  },
};

let seq = 0;
export const toolUse = (name: string, input: unknown): Block => ({ type: 'tool_use', id: `toolu_${++seq}`, name, input });
export const text = (t: string): Block => ({ type: 'text', text: t });

/** The tool_result blocks in the last user message, parsed. */
export function lastToolResults(body: Record<string, any>): { content: string; is_error?: boolean }[] {
  const last = body.messages.at(-1);
  if (!Array.isArray(last?.content)) return [];
  return last.content
    .filter((b: any) => b.type === 'tool_result')
    .map((b: any) => ({ content: typeof b.content === 'string' ? b.content : b.content.map((c: any) => c.text).join(''), is_error: b.is_error }));
}

export async function startFakeAnthropic(): Promise<{ base: string; server: Server }> {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      fake.requests.push({ headers: req.headers, body });
      const turn = fake.turns.shift();
      if (!req.url?.startsWith('/v1/messages') || !turn) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'no scripted turn' } }));
        return;
      }
      const out = turn(body);
      if ('status' in out) {
        res.writeHead(out.status, { 'content-type': 'application/json', 'x-should-retry': 'false' });
        res.end(JSON.stringify({ type: 'error', error: { type: out.status === 401 ? 'authentication_error' : 'api_error', message: out.error } }));
        return;
      }
      const stop = out.stop_reason ?? (out.content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: `msg_${++seq}`,
          type: 'message',
          role: 'assistant',
          model: body.model,
          content: out.content,
          stop_reason: stop,
          stop_sequence: null,
          stop_details: null,
          usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        }),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}
