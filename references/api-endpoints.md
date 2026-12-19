# WarpDeck API Reference

Base URL: `http://127.0.0.1:4110` (configurable via `WARPDECK_PORT`)

## Authentication

All routes except `GET /health` require a Bearer token:

```
Authorization: Bearer <WARPDECK_TOKEN>
```

`WARPDECK_TOKEN` must be set via environment variable. There is no default
token; the server refuses to start without it.

## Endpoints

| Method | Path | Description | Auth |
|--------|------|-------------|------|
| GET | `/health` | Health check | No |
| GET | `/sessions` | List all sessions | Yes |
| POST | `/sessions` | Create session (`adapterType`, `prompt`, `repoPath`) | Yes |
| GET | `/sessions/:id` | Get session detail | Yes |
| DELETE | `/sessions/:id` | Stop agent, remove worktree, delete DB row | Yes |
| POST | `/sessions/:id/stop` | Stop agent process | Yes |
| POST | `/sessions/:id/prompt` | Send prompt to agent | Yes |
| GET | `/sessions/:id/diff` | Get uncommitted git diff | Yes |
| GET | `/sessions/:id/export` | Export teleport package (JSON) | Yes |
| POST | `/sessions/:id/import` | Import teleport package, create new session | Yes |
| WS | `/sessions/:id/stream` | Subscribe to live output + send prompts | Yes |

## WebSocket messages

**Client → Server:**

```json
{ "type": "subscribe", "sessionId": "...", "token": "..." }
{ "type": "prompt", "prompt": "..." }
{ "type": "ping" }
```

**Server → Client:**

```json
{ "type": "subscribed", "sessionId": "...", "status": "running" }
{ "type": "status", "status": "running|stopped|error", "reason": "..." }
{ "type": "output", "content": "...", "ts": "..." }
{ "type": "prompt", "role": "user", "content": "..." }
```

## Session statuses

- `initializing` — worktree being created, agent starting
- `running` — agent process active
- `ready` — imported session ready to resume
- `stopped` — agent stopped by user
- `error` — agent process ended unexpectedly (e.g. after core restart)

## Teleport package (export/import JSON)

```json
{
  "sessionId": "...",
  "branch": "...",
  "conversationHistory": [...],
  "gitDiff": "...",
  "metadata": { "createdAt": "...", "adapterType": "opencode" }
}
```
