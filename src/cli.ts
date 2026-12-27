import {
  DEFAULT_API_BASE_URL,
  DEFAULT_MCP_URL,
  MCP_TOOL_NAMES,
  PACKAGE_VERSION,
  TranscriptFeedApiError,
  type BatchTranscriptOptions,
  type TranscriptFeedClient,
  createClient,
} from './client.js';
import { startStdioProxy } from './proxy.js';

export interface CliContext {
  env?: NodeJS.ProcessEnv;
  stdout?: NodeJS.WritableStream;
  stderr?: NodeJS.WritableStream;
  stdin?: NodeJS.ReadableStream;
  client?: TranscriptFeedClient;
}

const HELP_TEXT = `transcriptfeed-mcp v${PACKAGE_VERSION}
Zero-dependency MCP stdio proxy & CLI for TranscriptFeed YouTube Transcript API.

Usage:
  transcriptfeed-mcp [serve|stdio]             Run stdio JSON-RPC proxy to ${DEFAULT_MCP_URL}
  transcriptfeed-mcp account                   Inspect credit balance, tier, and rate limits (0 cr)
  transcriptfeed-mcp transcript <video> [opts] Fetch transcript (json|markdown|srt|text)
  transcriptfeed-mcp batch [source] [opts]     Batch transcripts (up to 100 videos, 10 max on Trial)
  transcriptfeed-mcp video <video> [opts]      Fetch public video metadata
  transcriptfeed-mcp latest <channel> [opts]   Latest 15 uploads via Atom RSS (0 cr)
  transcriptfeed-mcp channel-videos <ch> [opts] Paginated channel uploads (videos|shorts|streams)
  transcriptfeed-mcp playlist <playlist> [opts] Paginated playlist videos
  transcriptfeed-mcp search <query> [opts]     Search public videos and Shorts
  transcriptfeed-mcp comments <video> [opts]   Paginated top-level public comments
  transcriptfeed-mcp --help | --version

Environment:
  TRANSCRIPTFEED_API_KEY   tf_ API key (required for tools/call and CLI commands)
  TRANSCRIPTFEED_MCP_URL   Override remote MCP URL (default: ${DEFAULT_MCP_URL})
  TRANSCRIPTFEED_API_URL   Override REST API origin (default: ${DEFAULT_API_BASE_URL})

Transcript & Batch Options:
  --lang <code>            BCP-47 code, "auto", or CSV list (e.g. en,auto)
  --format <fmt>           json | markdown | srt | text
  --strip-noise            Remove [Music], [Applause], etc.
  --include-timestamps <bool>  true|false (text/markdown only)
  --chunk-tokens <n>       Chapter-aware RAG chunk target (64..4096, json only)
  --overlap-tokens <n>     Chunk overlap (0..512; 2 * overlap < chunk_tokens)
  --no-segments            Omit raw segments (requires format=json + chunk_tokens)
  --stt-fallback           Opt into Whisper STT (6 cr/min, paid packs, single lang)
  --max-stt-credits <n>    Batch cumulative STT cap (default 50 cr)
  --fresh                  Bypass cache
  --idempotency-key <key>  Attach Idempotency-Key header (1..128 printable ASCII)

Batch Sources (choose exactly one):
  --video-ids <csv>        Comma-separated video IDs or URLs (1..100)
  --playlist <id|url>      Playlist ID or URL (0 cr discovery)
  --channel <ref>          Channel ID (UC...), @handle, or URL (0 cr discovery)

Exposed MCP Tools (9 read-only tools):
  ${MCP_TOOL_NAMES.join(', ')}

Docs: https://transcriptfeed.com/mcp-guide
`;

function parseBooleanValue(raw: string, flag: string): boolean {
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  throw new Error(`Invalid boolean for ${flag}: expected true or false.`);
}

function parseIntValue(raw: string, flag: string): number {
  if (!/^-?\d+$/.test(raw)) {
    throw new Error(`Invalid integer for ${flag}: "${raw}".`);
  }
  return Number.parseInt(raw, 10);
}

function parseNumberValue(raw: string, flag: string): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error(`Invalid positive number for ${flag}: "${raw}".`);
  }
  return num;
}

interface ParsedArgs {
  positionals: string[];
  flags: Map<string, string | true>;
}

const VALUE_FLAGS = new Set([
  'lang',
  'format',
  'include-timestamps',
  'chunk-tokens',
  'overlap-tokens',
  'max-stt-credits',
  'idempotency-key',
  'video-ids',
  'playlist',
  'channel',
  'tab',
  'sort',
  'limit',
  'cursor',
  'type',
  'upload-date',
  'duration',
]);

const BOOLEAN_FLAGS = new Set(['strip-noise', 'no-segments', 'stt-fallback', 'fresh', 'no-shorts']);

function parseCliArgs(args: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | true>();

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }

    const eqIdx = token.indexOf('=');
    const name = eqIdx >= 0 ? token.slice(2, eqIdx) : token.slice(2);
    const inlineValue = eqIdx >= 0 ? token.slice(eqIdx + 1) : undefined;

    if (BOOLEAN_FLAGS.has(name)) {
      if (inlineValue !== undefined) {
        flags.set(name, inlineValue);
      } else {
        flags.set(name, true);
      }
      continue;
    }

    if (VALUE_FLAGS.has(name)) {
      if (inlineValue !== undefined) {
        flags.set(name, inlineValue);
        continue;
      }
      const next = args[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`Flag --${name} requires a value.`);
      }
      flags.set(name, next);
      i += 1;
      continue;
    }

    throw new Error(`Unknown flag: --${name}`);
  }

  return { positionals, flags };
}

function assertAllowedFlags(flags: Map<string, string | true>, allowed: readonly string[]): void {
  const allowedSet = new Set(allowed);
  for (const key of flags.keys()) {
    if (!allowedSet.has(key)) {
      throw new Error(`Unsupported flag --${key} for this command.`);
    }
  }
}

function readBoolFlag(flags: Map<string, string | true>, key: string): boolean | undefined {
  const val = flags.get(key);
  if (val === undefined) return undefined;
  if (val === true) return true;
  return parseBooleanValue(val, `--${key}`);
}

function readStringFlag(flags: Map<string, string | true>, key: string): string | undefined {
  const val = flags.get(key);
  if (val === undefined) return undefined;
  if (typeof val !== 'string') {
    throw new Error(`Flag --${key} requires a string value.`);
  }
  return val;
}

function readFormatFlag(
  flags: Map<string, string | true>,
): 'json' | 'markdown' | 'srt' | 'text' | undefined {
  const raw = readStringFlag(flags, 'format');
  if (raw === undefined) return undefined;
  if (raw === 'json' || raw === 'markdown' || raw === 'srt' || raw === 'text') {
    return raw;
  }
  throw new Error(`Invalid --format "${raw}". Expected json, markdown, srt, or text.`);
}

function readTabFlag(flags: Map<string, string | true>): 'videos' | 'shorts' | 'streams' | undefined {
  const raw = readStringFlag(flags, 'tab');
  if (raw === undefined) return undefined;
  if (raw === 'videos' || raw === 'shorts' || raw === 'streams') return raw;
  throw new Error(`Invalid --tab "${raw}". Expected videos, shorts, or streams.`);
}

function readChannelSortFlag(
  flags: Map<string, string | true>,
): 'latest' | 'popular' | 'oldest' | undefined {
  const raw = readStringFlag(flags, 'sort');
  if (raw === undefined) return undefined;
  if (raw === 'latest' || raw === 'popular' || raw === 'oldest') return raw;
  throw new Error(`Invalid --sort "${raw}". Expected latest, popular, or oldest.`);
}

function requirePositional(positionals: string[], label: string): string {
  const value = positionals[0]?.trim();
  if (!value) {
    throw new Error(`Missing required argument: <${label}>.`);
  }
  return value;
}

function writeResult(stdout: NodeJS.WritableStream, result: unknown): void {
  if (typeof result === 'string') {
    stdout.write(result.endsWith('\n') ? result : `${result}\n`);
  } else {
    stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  }
}

export async function runCli(argv: string[], ctx: CliContext = {}): Promise<number> {
  const env = ctx.env ?? process.env;
  const stdout = ctx.stdout ?? process.stdout;
  const stderr = ctx.stderr ?? process.stderr;
  const stdin = ctx.stdin ?? process.stdin;

  const command = argv[0];

  if (command === '--help' || command === '-h' || command === 'help') {
    stdout.write(HELP_TEXT);
    return 0;
  }
  if (command === '--version' || command === '-v') {
    stdout.write(`${PACKAGE_VERSION}\n`);
    return 0;
  }

  const client =
    ctx.client ??
    createClient({
      apiKey: env.TRANSCRIPTFEED_API_KEY,
      apiBaseUrl: env.TRANSCRIPTFEED_API_URL,
      mcpUrl: env.TRANSCRIPTFEED_MCP_URL,
    });

  if (command === undefined || command === 'serve' || command === 'stdio') {
    await startStdioProxy(client, { input: stdin, output: stdout, error: stderr });
    return 0;
  }

  try {
    const { positionals, flags } = parseCliArgs(argv.slice(1));

    switch (command) {
      case 'account': {
        assertAllowedFlags(flags, []);
        writeResult(stdout, await client.getAccount());
        return 0;
      }

      case 'transcript': {
        assertAllowedFlags(flags, [
          'lang',
          'format',
          'strip-noise',
          'include-timestamps',
          'chunk-tokens',
          'overlap-tokens',
          'no-segments',
          'stt-fallback',
          'fresh',
          'idempotency-key',
        ]);
        const video = requirePositional(positionals, 'video');
        const result = await client.getTranscript(
          video,
          {
            lang: readStringFlag(flags, 'lang'),
            format: readFormatFlag(flags),
            strip_noise: readBoolFlag(flags, 'strip-noise'),
            include_timestamps: readBoolFlag(flags, 'include-timestamps'),
            chunk_tokens: flags.has('chunk-tokens')
              ? parseIntValue(readStringFlag(flags, 'chunk-tokens')!, '--chunk-tokens')
              : undefined,
            overlap_tokens: flags.has('overlap-tokens')
              ? parseIntValue(readStringFlag(flags, 'overlap-tokens')!, '--overlap-tokens')
              : undefined,
            include_segments: readBoolFlag(flags, 'no-segments') ? false : undefined,
            stt_fallback: readBoolFlag(flags, 'stt-fallback'),
            fresh: readBoolFlag(flags, 'fresh'),
          },
          { idempotencyKey: readStringFlag(flags, 'idempotency-key') },
        );
        writeResult(stdout, result);
        return 0;
      }

      case 'batch': {
        assertAllowedFlags(flags, [
          'video-ids',
          'playlist',
          'channel',
          'tab',
          'sort',
          'limit',
          'lang',
          'format',
          'strip-noise',
          'include-timestamps',
          'chunk-tokens',
          'overlap-tokens',
          'no-segments',
          'stt-fallback',
          'max-stt-credits',
          'fresh',
          'idempotency-key',
        ]);
        const videoIdsRaw = readStringFlag(flags, 'video-ids');
        const playlist = readStringFlag(flags, 'playlist');
        const channel = readStringFlag(flags, 'channel');
        const sourceCount = [videoIdsRaw, playlist, channel].filter((v) => v !== undefined).length;
        if (sourceCount !== 1) {
          throw new Error('Specify exactly one batch source: --video-ids, --playlist, or --channel.');
        }

        const body: BatchTranscriptOptions = {
          ...(videoIdsRaw !== undefined
            ? {
                video_ids: videoIdsRaw
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean),
              }
            : {}),
          ...(playlist !== undefined ? { playlist } : {}),
          ...(channel !== undefined ? { channel } : {}),
          tab: readTabFlag(flags),
          sort: readChannelSortFlag(flags),
          limit: flags.has('limit')
            ? parseIntValue(readStringFlag(flags, 'limit')!, '--limit')
            : undefined,
          lang: readStringFlag(flags, 'lang'),
          format: readFormatFlag(flags),
          strip_noise: readBoolFlag(flags, 'strip-noise'),
          include_timestamps: readBoolFlag(flags, 'include-timestamps'),
          chunk_tokens: flags.has('chunk-tokens')
            ? parseIntValue(readStringFlag(flags, 'chunk-tokens')!, '--chunk-tokens')
            : undefined,
          overlap_tokens: flags.has('overlap-tokens')
            ? parseIntValue(readStringFlag(flags, 'overlap-tokens')!, '--overlap-tokens')
            : undefined,
          include_segments: readBoolFlag(flags, 'no-segments') ? false : undefined,
          stt_fallback: readBoolFlag(flags, 'stt-fallback'),
          max_stt_credits: flags.has('max-stt-credits')
            ? parseNumberValue(readStringFlag(flags, 'max-stt-credits')!, '--max-stt-credits')
            : undefined,
          fresh: readBoolFlag(flags, 'fresh'),
        };

        const result = await client.batchTranscripts(body, {
          idempotencyKey: readStringFlag(flags, 'idempotency-key'),
        });
        writeResult(stdout, result);
        return 0;
      }

      case 'video': {
        assertAllowedFlags(flags, ['fresh']);
        const video = requirePositional(positionals, 'video');
        writeResult(stdout, await client.getVideo(video, readBoolFlag(flags, 'fresh')));
        return 0;
      }

      case 'latest': {
        assertAllowedFlags(flags, ['no-shorts', 'fresh']);
        const channel = requirePositional(positionals, 'channel');
        const noShorts = readBoolFlag(flags, 'no-shorts');
        writeResult(
          stdout,
          await client.getChannelLatest(channel, {
            include_shorts: noShorts ? false : undefined,
            fresh: readBoolFlag(flags, 'fresh'),
          }),
        );
        return 0;
      }

      case 'channel-videos': {
        assertAllowedFlags(flags, ['tab', 'sort', 'limit', 'cursor', 'fresh']);
        const channel = requirePositional(positionals, 'channel');
        writeResult(
          stdout,
          await client.listChannelVideos(channel, {
            tab: readTabFlag(flags),
            sort: readChannelSortFlag(flags),
            cursor: readStringFlag(flags, 'cursor'),
            limit: flags.has('limit')
              ? parseIntValue(readStringFlag(flags, 'limit')!, '--limit')
              : undefined,
            fresh: readBoolFlag(flags, 'fresh'),
          }),
        );
        return 0;
      }

      case 'playlist': {
        assertAllowedFlags(flags, ['limit', 'cursor', 'fresh']);
        const playlist = requirePositional(positionals, 'playlist');
        writeResult(
          stdout,
          await client.getPlaylist(playlist, {
            cursor: readStringFlag(flags, 'cursor'),
            limit: flags.has('limit')
              ? parseIntValue(readStringFlag(flags, 'limit')!, '--limit')
              : undefined,
            fresh: readBoolFlag(flags, 'fresh'),
          }),
        );
        return 0;
      }

      case 'search': {
        assertAllowedFlags(flags, ['type', 'sort', 'upload-date', 'duration', 'limit', 'cursor', 'fresh']);
        const q = requirePositional(positionals, 'query');
        const typeRaw = readStringFlag(flags, 'type');
        if (typeRaw !== undefined && typeRaw !== 'video' && typeRaw !== 'shorts') {
          throw new Error(`Invalid --type "${typeRaw}". Expected video or shorts.`);
        }
        const sortRaw = readStringFlag(flags, 'sort');
        if (sortRaw !== undefined && sortRaw !== 'relevance' && sortRaw !== 'views') {
          throw new Error(`Invalid --sort "${sortRaw}". Expected relevance or views.`);
        }
        const uploadRaw = readStringFlag(flags, 'upload-date');
        if (
          uploadRaw !== undefined &&
          !['hour', 'today', 'week', 'month', 'year'].includes(uploadRaw)
        ) {
          throw new Error(
            `Invalid --upload-date "${uploadRaw}". Expected hour, today, week, month, or year.`,
          );
        }
        const durationRaw = readStringFlag(flags, 'duration');
        if (durationRaw !== undefined && !['short', 'medium', 'long'].includes(durationRaw)) {
          throw new Error(`Invalid --duration "${durationRaw}". Expected short, medium, or long.`);
        }
        writeResult(
          stdout,
          await client.searchVideos(q, {
            type: typeRaw as 'video' | 'shorts' | undefined,
            sort: sortRaw as 'relevance' | 'views' | undefined,
            upload_date: uploadRaw as 'hour' | 'today' | 'week' | 'month' | 'year' | undefined,
            duration: durationRaw as 'short' | 'medium' | 'long' | undefined,
            cursor: readStringFlag(flags, 'cursor'),
            limit: flags.has('limit')
              ? parseIntValue(readStringFlag(flags, 'limit')!, '--limit')
              : undefined,
            fresh: readBoolFlag(flags, 'fresh'),
          }),
        );
        return 0;
      }

      case 'comments': {
        assertAllowedFlags(flags, ['sort', 'limit', 'cursor', 'fresh']);
        const video = requirePositional(positionals, 'video');
        const sortRaw = readStringFlag(flags, 'sort');
        if (sortRaw !== undefined && sortRaw !== 'top' && sortRaw !== 'newest') {
          throw new Error(`Invalid --sort "${sortRaw}". Expected top or newest.`);
        }
        writeResult(
          stdout,
          await client.getComments(video, {
            sort: sortRaw as 'top' | 'newest' | undefined,
            cursor: readStringFlag(flags, 'cursor'),
            limit: flags.has('limit')
              ? parseIntValue(readStringFlag(flags, 'limit')!, '--limit')
              : undefined,
            fresh: readBoolFlag(flags, 'fresh'),
          }),
        );
        return 0;
      }

      default:
        throw new Error(`Unknown command "${command}". Run "transcriptfeed-mcp --help" for usage.`);
    }
  } catch (error) {
    if (error instanceof TranscriptFeedApiError) {
      stderr.write(`Error: ${error.message}\n`);
      if (error.body !== undefined && error.body !== '') {
        stderr.write(
          `${typeof error.body === 'string' ? error.body : JSON.stringify(error.body, null, 2)}\n`,
        );
      }
      return 1;
    }
    const message = error instanceof Error ? error.message : String(error);
    stderr.write(`Error: ${message}\n`);
    return 1;
  }
}
