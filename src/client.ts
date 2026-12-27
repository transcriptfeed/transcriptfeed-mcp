export const PACKAGE_VERSION = '0.1.0';
export const DEFAULT_API_BASE_URL = 'https://transcriptfeed.com';
export const DEFAULT_MCP_URL = 'https://transcriptfeed.com/mcp';

export const MCP_TOOL_NAMES = [
  'youtube_get_account',
  'youtube_get_transcript',
  'youtube_batch_transcripts',
  'youtube_get_video',
  'youtube_get_channel_latest',
  'youtube_list_channel_videos',
  'youtube_get_playlist',
  'youtube_search_videos',
  'youtube_get_comments',
] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

export interface TranscriptFeedConfig {
  apiKey?: string;
  apiBaseUrl?: string;
  mcpUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface ApiRequestOptions {
  idempotencyKey?: string;
}

export interface TranscriptOptions {
  lang?: string;
  format?: 'json' | 'markdown' | 'srt' | 'text';
  strip_noise?: boolean;
  include_timestamps?: boolean;
  chunk_tokens?: number;
  overlap_tokens?: number;
  include_segments?: boolean;
  stt_fallback?: boolean;
  fresh?: boolean;
}

export interface BatchTranscriptOptions extends TranscriptOptions {
  video_ids?: string[];
  playlist?: string;
  channel?: string;
  tab?: 'videos' | 'shorts' | 'streams';
  sort?: 'latest' | 'popular' | 'oldest';
  limit?: number;
  max_stt_credits?: number;
}

export interface ChannelLatestOptions {
  include_shorts?: boolean;
  fresh?: boolean;
}

export interface ChannelVideosOptions {
  tab?: 'videos' | 'shorts' | 'streams';
  sort?: 'latest' | 'popular' | 'oldest';
  cursor?: string;
  limit?: number;
  fresh?: boolean;
}

export interface PlaylistOptions {
  cursor?: string;
  limit?: number;
  fresh?: boolean;
}

export interface SearchVideosOptions {
  type?: 'video' | 'shorts';
  sort?: 'relevance' | 'views';
  upload_date?: 'hour' | 'today' | 'week' | 'month' | 'year';
  duration?: 'short' | 'medium' | 'long';
  cursor?: string;
  limit?: number;
  fresh?: boolean;
}

export interface CommentsOptions {
  sort?: 'top' | 'newest';
  cursor?: string;
  limit?: number;
  fresh?: boolean;
}

export class TranscriptFeedApiError extends Error {
  readonly status: number;
  readonly body: unknown;
  readonly requestId?: string;

  constructor(message: string, status: number, body: unknown, requestId?: string) {
    super(message);
    this.name = 'TranscriptFeedApiError';
    this.status = status;
    this.body = body;
    this.requestId = requestId;
  }
}

export interface RawHttpResult {
  status: number;
  headers: Headers;
  text: string;
}

function stripTrailingSlashes(url: string): string {
  return url.replace(/\/+$/g, '');
}

function appendParams(url: URL, params: Record<string, string | number | boolean | undefined>): void {
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      url.searchParams.set(key, String(value));
    }
  }
}

function buildErrorMessage(status: number, body: unknown): string {
  if (typeof body === 'object' && body !== null) {
    const errObj = (body as { error?: { code?: unknown; message?: unknown } }).error;
    if (errObj && typeof errObj.message === 'string') {
      const code = typeof errObj.code === 'string' ? `${errObj.code}: ` : '';
      return `HTTP ${status} (${code}${errObj.message})`;
    }
  }
  return `HTTP ${status} request failed`;
}

export interface TranscriptFeedClient {
  readonly apiBaseUrl: string;
  readonly mcpUrl: string;
  readonly hasApiKey: boolean;
  postMcp(payload: string, options?: ApiRequestOptions): Promise<RawHttpResult>;
  getAccount(): Promise<unknown>;
  getTranscript(video: string, opts?: TranscriptOptions, reqOpts?: ApiRequestOptions): Promise<unknown>;
  batchTranscripts(body: BatchTranscriptOptions, reqOpts?: ApiRequestOptions): Promise<unknown>;
  getVideo(video: string, fresh?: boolean): Promise<unknown>;
  getChannelLatest(channel: string, opts?: ChannelLatestOptions): Promise<unknown>;
  listChannelVideos(channel: string, opts?: ChannelVideosOptions): Promise<unknown>;
  getPlaylist(playlist: string, opts?: PlaylistOptions): Promise<unknown>;
  searchVideos(q: string, opts?: SearchVideosOptions): Promise<unknown>;
  getComments(video: string, opts?: CommentsOptions): Promise<unknown>;
}

export function createClient(config: TranscriptFeedConfig = {}): TranscriptFeedClient {
  const apiKey = config.apiKey?.trim() || undefined;
  const apiBaseUrl = stripTrailingSlashes(config.apiBaseUrl?.trim() || DEFAULT_API_BASE_URL);
  const mcpUrl = config.mcpUrl?.trim() || DEFAULT_MCP_URL;
  const fetchImpl = config.fetchImpl ?? globalThis.fetch;
  const timeoutMs = config.timeoutMs ?? 120_000;

  if (typeof fetchImpl !== 'function') {
    throw new Error('Global fetch is unavailable; Node.js 18+ is required.');
  }

  function requireKey(): string {
    if (!apiKey) {
      throw new Error('Missing TRANSCRIPTFEED_API_KEY. Create a tf_ key at https://transcriptfeed.com/sign-up.');
    }
    return apiKey;
  }

  function authHeaders(key: string | undefined, extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      'User-Agent': `transcriptfeed-mcp/${PACKAGE_VERSION}`,
      ...extra,
    };
    if (key) {
      headers.Authorization = `Bearer ${key}`;
    }
    return headers;
  }

  async function doFetch(url: string, init: RequestInit): Promise<RawHttpResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        ...init,
        signal: controller.signal,
      });
      const text = await response.text();
      return {
        status: response.status,
        headers: response.headers,
        text,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function requestJsonOrText(
    method: 'GET' | 'POST',
    path: string,
    params?: Record<string, string | number | boolean | undefined>,
    body?: unknown,
    reqOpts?: ApiRequestOptions,
  ): Promise<unknown> {
    const key = requireKey();
    const url = new URL(`${apiBaseUrl}${path}`);
    if (params) {
      appendParams(url, params);
    }
    const headers = authHeaders(key, {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(reqOpts?.idempotencyKey ? { 'Idempotency-Key': reqOpts.idempotencyKey } : {}),
    });

    const res = await doFetch(url.toString(), {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

    const contentType = res.headers.get('content-type') ?? '';
    let parsed: unknown = res.text;
    if (contentType.includes('application/json') || (res.text.trim().startsWith('{') || res.text.trim().startsWith('['))) {
      try {
        parsed = JSON.parse(res.text);
      } catch {
        parsed = res.text;
      }
    }

    if (res.status < 200 || res.status >= 300) {
      throw new TranscriptFeedApiError(
        buildErrorMessage(res.status, parsed),
        res.status,
        parsed,
        res.headers.get('x-request-id') ?? undefined,
      );
    }
    return parsed;
  }

  return {
    apiBaseUrl,
    mcpUrl,
    hasApiKey: Boolean(apiKey),

    postMcp(payload: string, options?: ApiRequestOptions): Promise<RawHttpResult> {
      const headers = authHeaders(apiKey, {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(options?.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
      });
      return doFetch(mcpUrl, {
        method: 'POST',
        headers,
        body: payload,
      });
    },

    getAccount(): Promise<unknown> {
      return requestJsonOrText('GET', '/v1/account');
    },

    getTranscript(video: string, opts: TranscriptOptions = {}, reqOpts?: ApiRequestOptions): Promise<unknown> {
      return requestJsonOrText(
        'GET',
        '/v1/youtube/transcript',
        {
          video,
          lang: opts.lang,
          format: opts.format,
          strip_noise: opts.strip_noise,
          include_timestamps: opts.include_timestamps,
          chunk_tokens: opts.chunk_tokens,
          overlap_tokens: opts.overlap_tokens,
          include_segments: opts.include_segments,
          stt_fallback: opts.stt_fallback,
          fresh: opts.fresh,
        },
        undefined,
        reqOpts,
      );
    },

    batchTranscripts(body: BatchTranscriptOptions, reqOpts?: ApiRequestOptions): Promise<unknown> {
      return requestJsonOrText('POST', '/v1/youtube/transcripts/batch', undefined, body, reqOpts);
    },

    getVideo(video: string, fresh?: boolean): Promise<unknown> {
      return requestJsonOrText('GET', '/v1/youtube/video', { video, fresh });
    },

    getChannelLatest(channel: string, opts: ChannelLatestOptions = {}): Promise<unknown> {
      return requestJsonOrText('GET', '/v1/youtube/channel/latest', {
        channel,
        include_shorts: opts.include_shorts,
        fresh: opts.fresh,
      });
    },

    listChannelVideos(channel: string, opts: ChannelVideosOptions = {}): Promise<unknown> {
      return requestJsonOrText('GET', '/v1/youtube/channel/videos', {
        channel,
        tab: opts.tab,
        sort: opts.sort,
        cursor: opts.cursor,
        limit: opts.limit,
        fresh: opts.fresh,
      });
    },

    getPlaylist(playlist: string, opts: PlaylistOptions = {}): Promise<unknown> {
      return requestJsonOrText('GET', '/v1/youtube/playlist', {
        playlist,
        cursor: opts.cursor,
        limit: opts.limit,
        fresh: opts.fresh,
      });
    },

    searchVideos(q: string, opts: SearchVideosOptions = {}): Promise<unknown> {
      return requestJsonOrText('GET', '/v1/youtube/search', {
        q,
        type: opts.type,
        sort: opts.sort,
        upload_date: opts.upload_date,
        duration: opts.duration,
        cursor: opts.cursor,
        limit: opts.limit,
        fresh: opts.fresh,
      });
    },

    getComments(video: string, opts: CommentsOptions = {}): Promise<unknown> {
      return requestJsonOrText('GET', '/v1/youtube/comments', {
        video,
        sort: opts.sort,
        cursor: opts.cursor,
        limit: opts.limit,
        fresh: opts.fresh,
      });
    },
  };
}
