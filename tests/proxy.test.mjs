import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import { test } from 'node:test';

import {
  MCP_TOOL_NAMES,
  createClient,
  proxyJsonRpcLine,
  startStdioProxy,
} from '../dist/index.js';

function createMemoryWritable() {
  let buffer = '';
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      buffer += chunk.toString('utf8');
      callback();
    },
  });
  return {
    stream,
    read: () => buffer,
  };
}

test('MCP_TOOL_NAMES matches all 9 live TranscriptFeed tools', () => {
  assert.deepEqual([...MCP_TOOL_NAMES], [
    'youtube_get_account',
    'youtube_get_transcript',
    'youtube_batch_transcripts',
    'youtube_get_video',
    'youtube_get_channel_latest',
    'youtube_list_channel_videos',
    'youtube_get_playlist',
    'youtube_search_videos',
    'youtube_get_comments',
  ]);
});

test('proxyJsonRpcLine forwards initialize, tools/list, and tools/call with auth header', async () => {
  const seen = [];
  const client = createClient({
    apiKey: 'tf_test_placeholder_key',
    mcpUrl: 'https://example.test/mcp',
    fetchImpl: async (url, init) => {
      seen.push({
        url: String(url),
        method: init?.method,
        headers: init?.headers,
        body: init?.body,
      });
      const rpc = JSON.parse(String(init?.body));
      if (rpc.method === 'initialize') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: {
              protocolVersion: '2025-03-26',
              serverInfo: { name: 'transcriptfeed', version: '1.0.0' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (rpc.method === 'tools/list') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: { tools: MCP_TOOL_NAMES.map((name) => ({ name })) },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (rpc.method === 'tools/call') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: {
              content: [{ type: 'text', text: '{"video_id":"M7lc1UVf-VE"}' }],
              isError: false,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(null, { status: 202 });
    },
  });

  const initRes = JSON.parse(
    await proxyJsonRpcLine(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      client,
    ),
  );
  assert.equal(initRes.result.serverInfo.name, 'transcriptfeed');

  const notifRes = await proxyJsonRpcLine(
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    client,
  );
  assert.equal(notifRes, null);

  const listRes = JSON.parse(
    await proxyJsonRpcLine(
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      client,
    ),
  );
  assert.equal(listRes.result.tools.length, 9);

  const callRes = JSON.parse(
    await proxyJsonRpcLine(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'youtube_get_transcript', arguments: { video: 'M7lc1UVf-VE' } },
      }),
      client,
    ),
  );
  assert.equal(callRes.result.isError, false);
  assert.equal(seen[2].headers.Authorization, 'Bearer tf_test_placeholder_key');
  assert.equal(seen[2].url, 'https://example.test/mcp');
  assert.equal(seen[2].method, 'POST');
});

test('proxyJsonRpcLine emits -32700 for invalid JSON and skips blank lines', async () => {
  const client = createClient({
    mcpUrl: 'https://example.test/mcp',
    fetchImpl: async () => {
      throw new Error('should not be called');
    },
  });
  assert.equal(await proxyJsonRpcLine('   ', client), null);
  const err = JSON.parse(await proxyJsonRpcLine('{bad json', client));
  assert.equal(err.error.code, -32700);
  assert.equal(err.id, null);
});

test('proxyJsonRpcLine allows public handshake without API key and surfaces 401 cleanly', async () => {
  const client = createClient({
    mcpUrl: 'https://example.test/mcp',
    fetchImpl: async (_url, init) => {
      assert.equal(init?.headers.Authorization, undefined);
      const rpc = JSON.parse(String(init?.body));
      if (rpc.method === 'tools/list') {
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { tools: [] } }),
          { status: 200 },
        );
      }
      return new Response('unauthorized', { status: 401 });
    },
  });

  const listOut = JSON.parse(
    await proxyJsonRpcLine(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), client),
  );
  assert.deepEqual(listOut.result.tools, []);

  const errOut = JSON.parse(
    await proxyJsonRpcLine(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'youtube_get_account' },
      }),
      client,
    ),
  );
  assert.equal(errOut.error.code, -32001);
});

test('startStdioProxy processes sequential lines and writes only JSON-RPC to stdout', async () => {
  const input = Readable.from([
    `${JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'ping' })}\n`,
    '\n',
    `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`,
  ]);
  const out = createMemoryWritable();
  const err = createMemoryWritable();
  const client = createClient({
    mcpUrl: 'https://example.test/mcp',
    fetchImpl: async (_url, init) => {
      const rpc = JSON.parse(String(init?.body));
      if (rpc.method === 'ping') {
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 10, result: {} }), { status: 200 });
      }
      return new Response(null, { status: 202 });
    },
  });

  await startStdioProxy(client, { input, output: out.stream, error: err.stream });
  assert.equal(err.read(), '');
  assert.deepEqual(JSON.parse(out.read().trim()), { jsonrpc: '2.0', id: 10, result: {} });
});
