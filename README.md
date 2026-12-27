# transcriptfeed-mcp
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-transcriptfeed-transcriptfeed-mcp-00f9a15d/badge.svg)](https://www.tensorblock.co/mcp/servers/github-transcriptfeed-transcriptfeed-mcp-00f9a15d)


Zero-dependency MIT stdio MCP proxy, lightweight CLI, and Agent Skills for the [TranscriptFeed YouTube Transcript API](https://transcriptfeed.com) (`v1.0.0`).

Bridges stdin/stdout JSON-RPC 2.0 directly to the hosted Streamable HTTP endpoint at `https://transcriptfeed.com/mcp`, exposing all **9 read-only YouTube tools** with closed-schema validation.

> **Note:** Clients with native Streamable HTTP support (Claude Code, Cursor, Codex, n8n) can connect directly to `https://transcriptfeed.com/mcp`. Use `transcriptfeed-mcp` for stdio-only MCP hosts, Docker deployments, or quick CLI lookups.

## Quick Start

Create a `tf_` API key at [transcriptfeed.com/sign-up](https://transcriptfeed.com/sign-up) (`100 cr` 90-day trial, no card required) and export it:

```bash
export TRANSCRIPTFEED_API_KEY="tf_your_api_key"
```

### Claude Code

```bash
# Direct Streamable HTTP (recommended)
claude mcp add --transport http transcriptfeed https://transcriptfeed.com/mcp \
  --header "Authorization: Bearer ${TRANSCRIPTFEED_API_KEY}"

# Via stdio proxy
claude mcp add transcriptfeed --env TRANSCRIPTFEED_API_KEY="${TRANSCRIPTFEED_API_KEY}" \
  -- npx -y transcriptfeed-mcp
```

### Cursor / Claude Desktop (`mcp.json`)

```json
{
  "mcpServers": {
    "transcriptfeed": {
      "command": "npx",
      "args": ["-y", "transcriptfeed-mcp"],
      "env": {
        "TRANSCRIPTFEED_API_KEY": "tf_your_api_key"
      }
    }
  }
}
```

### Docker

```bash
docker build -t transcriptfeed-mcp .
docker run -i --rm -e TRANSCRIPTFEED_API_KEY="tf_your_api_key" transcriptfeed-mcp
```

## CLI Usage

```bash
transcriptfeed-mcp account
transcriptfeed-mcp transcript M7lc1UVf-VE --lang en,auto --format json --strip-noise --chunk-tokens 512 --overlap-tokens 64 --no-segments
transcriptfeed-mcp batch --playlist PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf --limit 25 --strip-noise --chunk-tokens 512 --no-segments
transcriptfeed-mcp video M7lc1UVf-VE
transcriptfeed-mcp latest @GoogleDevelopers --no-shorts
transcriptfeed-mcp channel-videos UC_x5XG1OV2P6uZZ5FSM9Ttw --tab videos --sort popular --limit 25
transcriptfeed-mcp playlist PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf --limit 50
transcriptfeed-mcp search "rag chunking" --sort views --upload-date month --duration long --limit 20
transcriptfeed-mcp comments M7lc1UVf-VE --sort top --limit 20
```

Run `transcriptfeed-mcp --help` for the complete flag reference.

## Agent Skills

Install the included Agent Skills with:

```bash
npx skills add transcriptfeed/transcriptfeed-mcp
```

- [`skills/youtube-transcript-rag/SKILL.md`](skills/youtube-transcript-rag/SKILL.md) — chapter-aware RAG chunking, noise stripping, timestamp citations, and batch backfills
- [`skills/youtube-channel-research/SKILL.md`](skills/youtube-channel-research/SKILL.md) — 0-credit RSS monitoring, filtered search, metadata, comments, and selective transcript extraction

## All 9 Read-Only MCP Tools

| Tool Name | Backing REST Route | Cost |
| --- | --- | --- |
| `youtube_get_account` | `GET /v1/account` | `0 cr` |
| `youtube_get_transcript` | `GET /v1/youtube/transcript` | `1 cr` live / `0.5 cr` cached |
| `youtube_batch_transcripts` | `POST /v1/youtube/transcripts/batch` | `1 cr` live / `0.5 cr` cached per unique video (`0 cr` discovery) |
| `youtube_get_video` | `GET /v1/youtube/video` | `1 cr` live / `0.5 cr` cached |
| `youtube_get_channel_latest` | `GET /v1/youtube/channel/latest` | `0 cr` direct RSS (within daily caps) |
| `youtube_list_channel_videos` | `GET /v1/youtube/channel/videos` | `1 cr` live / `0.5 cr` cached |
| `youtube_get_playlist` | `GET /v1/youtube/playlist` | `1 cr` live / `0.5 cr` cached |
| `youtube_search_videos` | `GET /v1/youtube/search` | `1 cr` live / `0.5 cr` cached |
| `youtube_get_comments` | `GET /v1/youtube/comments` | `1 cr` live / `0.5 cr` cached (`0 cr` when disabled) |

Every tool sets `readOnlyHint: true`, `destructiveHint: false`, and `idempotentHint: true` (read-only data semantics; repeated billed calls still consume credits unless cached or deduplicated with `Idempotency-Key`).

## Pricing Summary

- **Trial:** `100 cr` for 90 days (no card required, max 10 IDs/batch, STT disabled).
- **Non-expiring PAYG packs:** Starter `$10 / 5K` (`$2.00/1K`), Growth `$35 / 25K` (`$1.40/1K`), Pro `$110 / 100K` (`$1.10/1K`), Scale `$450 / 500K` (`$0.90/1K`).
- **Metering:** `0.5 cr` cached · `0 cr` confirmed 4xx/5xx errors & direct RSS · `6 cr/min` (`0.1 cr/s`, 10s min, <=45m) opt-in Whisper STT fallback · `0.125 cr/poll` Channel Monitors (Beta, managed via REST `/v1/monitors`).

## Links

- Documentation: https://transcriptfeed.com/docs
- MCP Setup Guide: https://transcriptfeed.com/mcp-guide
- MCP Server Card: https://transcriptfeed.com/.well-known/mcp/server-card.json
- OpenAPI 3.1 Spec: https://transcriptfeed.com/openapi.json
- Public Docs & Guides: https://github.com/transcriptfeed/docs
- n8n Community Node: https://github.com/transcriptfeed/n8n-nodes-transcriptfeed

## Independence & License

TranscriptFeed is an independent API project unaffiliated with Google LLC or YouTube.

This package is licensed under the [MIT License](LICENSE).
