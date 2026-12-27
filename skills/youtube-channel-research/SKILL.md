---
name: youtube-channel-research
description: Monitor YouTube channels, search videos with filters, inspect playlists, metadata, and comments, and pull transcripts efficiently with TranscriptFeed MCP tools or REST endpoints.
---

# YouTube Channel & Topic Research

Use this skill when researching public YouTube channels, tracking new uploads, finding high-signal talks, analyzing top comments, or extracting selective transcripts with TranscriptFeed (`https://transcriptfeed.com`).

## Authentication

- Env var: `TRANSCRIPTFEED_API_KEY` (`tf_` prefix)
- Auth header: `Authorization: Bearer <key>` (or `X-API-Key: <key>`)
- Remote MCP endpoint: `POST https://transcriptfeed.com/mcp`

## All 9 Read-Only MCP Tools

| MCP Tool | REST Route | Cost |
| --- | --- | --- |
| `youtube_get_account` | `GET /v1/account` | `0 cr` |
| `youtube_get_channel_latest` | `GET /v1/youtube/channel/latest` | `0 cr` direct RSS (daily cap) |
| `youtube_get_video` | `GET /v1/youtube/video` | `1 cr` live / `0.5 cr` cached |
| `youtube_list_channel_videos` | `GET /v1/youtube/channel/videos` | `1 cr` live / `0.5 cr` cached |
| `youtube_get_playlist` | `GET /v1/youtube/playlist` | `1 cr` live / `0.5 cr` cached |
| `youtube_search_videos` | `GET /v1/youtube/search` | `1 cr` live / `0.5 cr` cached |
| `youtube_get_comments` | `GET /v1/youtube/comments` | `1 cr` live / `0.5 cr` cached (`0 cr` disabled) |
| `youtube_get_transcript` | `GET /v1/youtube/transcript` | `1 cr` live / `0.5 cr` cached |
| `youtube_batch_transcripts` | `POST /v1/youtube/transcripts/batch` | `1 cr` live / `0.5 cr` cached per unique video |

## Research Playbook

1. **Check recent uploads first (0 cr):**
   - Call `youtube_get_channel_latest` with `channel` (UC..., `@handle`, or URL) and `include_shorts: true|false`. Returns up to 15 uploads with UTC timestamps and `is_short`. Avoid spamming `fresh: true` (60s cooldown per channel per account).
2. **Explore back-catalogs with pagination:**
   - Call `youtube_list_channel_videos` with `tab: "videos" | "shorts" | "streams"`, `sort: "latest" | "popular" | "oldest"`, `limit: 1..50`, and opaque `cursor`.
   - Call `youtube_get_playlist` with `playlist` (ID or URL), `limit: 1..100`, and `cursor`.
3. **Narrow searches before reading transcripts:**
   - Call `youtube_search_videos` with `q`, `type: "video" | "shorts"`, `sort: "relevance" | "views"`, `upload_date: "hour" | "today" | "week" | "month" | "year"`, `duration: "short" | "medium" | "long"`, and `limit: 1..25`.
4. **Pull context selectively:**
   - Use `youtube_get_video` to check chapters and `available_languages` before requesting non-English transcripts.
   - Use `youtube_get_comments` (`sort: "top" | "newest"`, `limit: 1..50`) for audience questions and objections; disabled comments return HTTP 200 with `comments_disabled: true` at `0 cr`.
   - Use `youtube_get_transcript` (`format: "markdown"`, `strip_noise: true`) for readable summaries or `youtube_batch_transcripts` with `chunk_tokens: 512` for structured cross-video analysis.

## Pricing & Hygiene Notes

- Non-expiring PAYG packs: `$10/5K` (`$2.00/1K`), `$35/25K` (`$1.40/1K`), `$110/100K` (`$1.10/1K`), `$450/500K` (`$0.90/1K`). Trial: `100 cr` (90 days, max 10 IDs/batch, STT disabled).
- `idempotentHint: true` denotes read-only semantics; repeated billed calls still consume credits unless served from cache or replayed via `Idempotency-Key`.
- Keep `stt_fallback: false` unless explicitly authorizing `6 cr/min` (`0.1 cr/s`, `10s` min, `<=45m`) Whisper STT on paid packs.
