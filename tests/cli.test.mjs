import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { test } from 'node:test';

import { createClient, runCli } from '../dist/index.js';

function createBuffer() {
  let text = '';
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      text += chunk.toString('utf8');
      callback();
    },
  });
  return { stream, text: () => text };
}

test('CLI --help and --version print metadata cleanly', async () => {
  const outHelp = createBuffer();
  const errHelp = createBuffer();
  assert.equal(await runCli(['--help'], { stdout: outHelp.stream, stderr: errHelp.stream }), 0);
  assert.match(outHelp.text(), /youtube_get_transcript/);
  assert.match(outHelp.text(), /youtube_get_comments/);
  assert.equal(errHelp.text(), '');

  const outVer = createBuffer();
  assert.equal(await runCli(['--version'], { stdout: outVer.stream, stderr: errHelp.stream }), 0);
  assert.equal(outVer.text().trim(), '0.1.0');
});

test('CLI account command calls GET /v1/account with Bearer auth', async () => {
  let captured = null;
  const client = createClient({
    apiKey: 'tf_mock_account_key',
    apiBaseUrl: 'https://example.test',
    fetchImpl: async (url, init) => {
      captured = { url: String(url), method: init?.method, headers: init?.headers };
      return new Response(
        JSON.stringify({ tier: 'Starter', balance_credits: 5000, credits_expire: false }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  const out = createBuffer();
  const err = createBuffer();
  const code = await runCli(['account'], { client, stdout: out.stream, stderr: err.stream });
  assert.equal(code, 0);
  assert.equal(err.text(), '');
  assert.equal(captured.url, 'https://example.test/v1/account');
  assert.equal(captured.method, 'GET');
  assert.equal(captured.headers.Authorization, 'Bearer tf_mock_account_key');
  assert.equal(JSON.parse(out.text()).balance_credits, 5000);
});

test('CLI transcript command maps flags and Idempotency-Key header accurately', async () => {
  let captured = null;
  const client = createClient({
    apiKey: 'tf_mock_tx_key',
    apiBaseUrl: 'https://example.test',
    fetchImpl: async (url, init) => {
      captured = { url: new URL(String(url)), method: init?.method, headers: init?.headers };
      return new Response(
        JSON.stringify({
          video_id: 'M7lc1UVf-VE',
          format: 'json',
          chunks: [{ index: 0, text: 'Hello world' }],
          credits_charged: 1,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  const out = createBuffer();
  const err = createBuffer();
  const code = await runCli(
    [
      'transcript',
      'M7lc1UVf-VE',
      '--lang',
      'en,auto',
      '--format',
      'json',
      '--strip-noise',
      '--chunk-tokens',
      '512',
      '--overlap-tokens',
      '64',
      '--no-segments',
      '--idempotency-key',
      'req-123',
    ],
    { client, stdout: out.stream, stderr: err.stream },
  );
  assert.equal(code, 0);
  assert.equal(err.text(), '');
  assert.equal(captured.url.pathname, '/v1/youtube/transcript');
  assert.equal(captured.url.searchParams.get('video'), 'M7lc1UVf-VE');
  assert.equal(captured.url.searchParams.get('lang'), 'en,auto');
  assert.equal(captured.url.searchParams.get('strip_noise'), 'true');
  assert.equal(captured.url.searchParams.get('chunk_tokens'), '512');
  assert.equal(captured.url.searchParams.get('overlap_tokens'), '64');
  assert.equal(captured.url.searchParams.get('include_segments'), 'false');
  assert.equal(captured.headers['Idempotency-Key'], 'req-123');
});

test('CLI batch command rejects ambiguous sources and fails cleanly when API key is missing', async () => {
  const client = createClient({
    apiKey: 'tf_mock_batch_key',
    apiBaseUrl: 'https://example.test',
    fetchImpl: async () => new Response('{}', { status: 200 }),
  });

  const out = createBuffer();
  const err = createBuffer();
  const code = await runCli(['batch', '--video-ids', 'M7lc1UVf-VE', '--playlist', 'PL123'], {
    client,
    stdout: out.stream,
    stderr: err.stream,
  });
  assert.equal(code, 1);
  assert.match(err.text(), /exactly one batch source/);

  const noKeyOut = createBuffer();
  const noKeyErr = createBuffer();
  const noKeyCode = await runCli(['account'], {
    env: {},
    stdout: noKeyOut.stream,
    stderr: noKeyErr.stream,
  });
  assert.equal(noKeyCode, 1);
  assert.match(noKeyErr.text(), /TRANSCRIPTFEED_API_KEY/);
});
