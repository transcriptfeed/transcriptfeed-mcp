---
name: youtube-transcript-rag
description: Extract clean, chapter-aware YouTube transcript chunks with timestamp citation URLs for RAG ingestion using TranscriptFeed MCP tools or REST endpoints.
---

# YouTube Transcript RAG Ingestion

Use this skill when building retrieval-augmented generation (RAG) indexes, Q&A assistants, or cited summaries from YouTube videos, playlists, or channels with TranscriptFeed (`https://transcriptfeed.com`).

## Authentication

- Env var: `TRANSCRIPTFEED_API_KEY` (`tf_` prefix)
- Auth header: `Authorization: Bearer <key>` (or `X-API-Key: <key>`)
- Remote MCP endpoint: `POST https://transcriptfeed.com/mcp` (Streamable HTTP, `protocolVersion: 2025-03-26`)
- Local stdio proxy: `npx -y transcriptfeed-mcp`

## Recommended Tool Workflow

1. **Optional balance check (0 credits):**
   - MCP: `youtube_get_account`
   - REST: `GET /v1/account`
2. **Single video RAG chunks (`1 cr` live / `0.5 cr` cached):**
   - MCP: `youtube_get_transcript`
   - REST: `GET /v1/youtube/transcript`
   - Arguments:
     ```json
     {
       "video": "M7lc1UVf-VE",
       "lang": "en,auto",
       "format": "json",
       "strip_noise": true,
       "chunk_tokens": 512,
       "overlap_tokens": 64,
       "include_segments": false,
       "stt_fallback": false
     }
     ```
3. **Playlist or channel backfill (`0 cr` discovery; up to `100` videos, `10` max on Trial):**
   - MCP: `youtube_batch_transcripts`
   - REST: `POST /v1/youtube/transcripts/batch`
   - Choose exactly one source: `video_ids` (1..100), `playlist`, or `channel` (with `tab: "videos" | "shorts" | "streams"`, `sort: "latest" | "popular" | "oldest"`, `limit: 1..100`).
4. **Keep index fresh (`0 cr` direct RSS within daily caps):**
   - MCP: `youtube_get_channel_latest` (`include_shorts: false` to skip Shorts)
   - REST: `GET /v1/youtube/channel/latest`
   - For push webhooks without polling loops, configure Channel Monitors (Beta) via REST `/v1/monitors` (`0.125 cr/poll`, `150 polls/min` global cap).

## Chunk Sizing & Parameter Rules

- Factoid Q&A / dev tutorials: `chunk_tokens: 256–384`, `overlap_tokens: 32–48`
- Podcasts / lectures / interviews: `chunk_tokens: 450–512`, `overlap_tokens: 48–64`
- Long-form synthesis: `chunk_tokens: 1024–2048`, `overlap_tokens: 64–128`
- Valid ranges: `64 <= chunk_tokens <= 4096`, `0 <= overlap_tokens <= 512`, `2 * overlap_tokens < chunk_tokens`.
- `include_segments: false` requires `format: "json"` and `chunk_tokens`.
- `include_timestamps` applies only to `text` (default `false`) and `markdown` (default `true`); rejected on `json` and `srt`.
- Embed `chunk.text` and store `video_id`, `title`, `channel`, `chapter_title`, `start`, `end`, and `timestamp_url` (`youtu.be/<id>?t=<sec>`) as vector metadata.

## Cost & Safety Guardrails

- Leave `stt_fallback: false` by default so captionless videos return `captions_unavailable` (HTTP 404) at `0 credits`.
- Only set `stt_fallback: true` on paid packs with a single explicit language code (e.g. `"en"`): `6 cr/min` (`0.1 cr/s`, `10s` min, `<=45m` cap). Batch STT caps cumulative spend at `max_stt_credits` (default `50 cr`).
- Confirmed 4xx/5xx errors bill `0 credits`. On ambiguous settlement HTTP 503 (omits `credits_charged`), retry safely with the same `Idempotency-Key`.
- Inspect `structuredContent.transcriptfeed` (`request_id`, `cache`, `credits_used`, `credits_remaining`) on every MCP tool result.
