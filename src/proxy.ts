import readline from 'node:readline';

import type { TranscriptFeedClient } from './client.js';

type JsonRpcId = string | number | null;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function makeRpcError(id: JsonRpcId, code: number, message: string): string {
  return JSON.stringify({
    jsonrpc: '2.0',
    id,
    error: { code, message },
  });
}

function extractRequestId(parsed: unknown): { hasId: boolean; id: JsonRpcId } {
  if (!isPlainObject(parsed)) {
    return { hasId: false, id: null };
  }
  const hasId = 'id' in parsed && parsed.id !== undefined;
  const rawId = parsed.id;
  const id: JsonRpcId =
    typeof rawId === 'string' || typeof rawId === 'number' || rawId === null ? rawId : null;
  return { hasId, id };
}

function isNotification(parsed: unknown): boolean {
  if (Array.isArray(parsed)) {
    return parsed.every((item) => isNotification(item));
  }
  if (!isPlainObject(parsed)) return false;
  const hasId = 'id' in parsed && parsed.id !== undefined;
  return !hasId || (typeof parsed.method === 'string' && parsed.method.startsWith('notifications/'));
}

/**
 * Forward one newline-delimited JSON-RPC message to the remote TranscriptFeed MCP endpoint.
 * Returns the JSON-RPC response string to emit on stdout, or null for notifications / 202 responses.
 */
export async function proxyJsonRpcLine(
  line: string,
  client: TranscriptFeedClient,
): Promise<string | null> {
  const trimmed = line.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return makeRpcError(null, -32700, 'Parse error: invalid JSON received on stdin.');
  }

  const notificationOnly = isNotification(parsed);
  const { id } = extractRequestId(parsed);

  let upstream;
  try {
    upstream = await client.postMcp(trimmed);
  } catch (error) {
    if (notificationOnly) return null;
    const message = error instanceof Error ? error.message : 'Upstream MCP request failed.';
    return makeRpcError(id, -32000, `Transport error: ${message}`);
  }

  if (upstream.status === 202 || upstream.status === 204 || upstream.text.trim() === '') {
    return null;
  }

  const trimmedBody = upstream.text.trim();
  try {
    const parsedResponse: unknown = JSON.parse(trimmedBody);
    return JSON.stringify(parsedResponse);
  } catch {
    if (notificationOnly) return null;
    const code = upstream.status === 401 ? -32001 : -32000;
    const message =
      upstream.status === 401
        ? 'Unauthorized: provide a valid TRANSCRIPTFEED_API_KEY.'
        : `Upstream MCP returned HTTP ${upstream.status} with a non-JSON body.`;
    return makeRpcError(id, code, message);
  }
}

export interface StdioProxyStreams {
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  error?: NodeJS.WritableStream;
}

/**
 * Start the stdio JSON-RPC proxy loop. Preserves request handling order by chaining writes,
 * and never writes diagnostic output to stdout.
 */
export function startStdioProxy(
  client: TranscriptFeedClient,
  streams: StdioProxyStreams = {},
): Promise<void> {
  const input = streams.input ?? process.stdin;
  const output = streams.output ?? process.stdout;
  const errorOut = streams.error ?? process.stderr;

  const rl = readline.createInterface({
    input,
    crlfDelay: Number.POSITIVE_INFINITY,
  });

  let chain: Promise<void> = Promise.resolve();

  rl.on('line', (line) => {
    chain = chain
      .then(async () => {
        const responseLine = await proxyJsonRpcLine(line, client);
        if (responseLine !== null) {
          output.write(`${responseLine}\n`);
        }
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        errorOut.write(`[transcriptfeed-mcp] unexpected proxy error: ${message}\n`);
      });
  });

  return new Promise<void>((resolve) => {
    rl.on('close', () => {
      chain.finally(() => resolve());
    });
  });
}
