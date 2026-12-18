# WarpDeck

[![CI](https://github.com/nextjohnp7/WarpDeck/actions/workflows/ci.yml/badge.svg)](https://github.com/nextjohnp7/WarpDeck/actions/workflows/ci.yml)
[![CD](https://github.com/nextjohnp7/WarpDeck/actions/workflows/cd.yml/badge.svg)](https://github.com/nextjohnp7/WarpDeck/actions/workflows/cd.yml)

Open-source Coding Agent Orchestrator — three-tier separation (Client Interface ↔ Orchestrator Core ↔ CLI Coding Agent) with isolated `git worktree` sessions.

## Status: MVP Core (stable)

Core orchestrator is running and tested. React dashboard and teleport resume not yet implemented.

## Stack
- **Core:** TypeScript + Bun (SQLite, HTTP, WebSocket built-in)
- **Primary agent:** OpenCode (via `HarnessAdapter` PTY shim)
- **Client:** Stub — React dashboard not yet implemented
- **DB:** SQLite (single file, WAL mode)

## Monorepo layout
```
core/          Orchestrator daemon (REST + WebSocket)
client/        Stub — React dashboard not yet implemented
skills/        Markdown skills injected into agent sessions
docs/          Architecture & API reference
```

## Quick start
```bash
# 1. Install deps
bun install

# 2. Set required token (no default — production-safe)
export WARPDECK_TOKEN="your-strong-token"
export WARPDECK_PORT=4110

# 3. Run core
bun run core

# 4. Create a session (needs OpenCode CLI installed + logged in)
curl -X POST http://127.0.0.1:4110/sessions \
  -H "Authorization: Bearer $WARPDECK_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"adapterType":"opencode","prompt":"Read the repo and summarize","repoPath":"C:/path/to/your/repo"}'
```

## API (implemented)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/health` | Health check (no auth) |
| GET | `/sessions` | List all sessions |
| POST | `/sessions` | Create session (requires `repoPath`, optional `prompt`, `adapterType`) |
| GET | `/sessions/:id` | Get session detail |
| DELETE | `/sessions/:id` | Stop agent + remove worktree + delete DB row |
| POST | `/sessions/:id/stop` | Stop agent process |
| POST | `/sessions/:id/prompt` | Send prompt to agent |
| GET | `/sessions/:id/diff` | Get uncommitted git diff |
| GET | `/sessions/:id/export` | Export teleport package (JSON) |
| POST | `/sessions/:id/import` | Import teleport package, create new session |
| WS | `/sessions/:id/stream` | Subscribe to live output + send prompts |

### WebSocket message format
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

## Auth
`WARPDECK_TOKEN` environment variable **must be set**. No default token. Server fails to start if env is missing.

## Session lifecycle
1. `POST /sessions` → create git worktree + branch → preflight OpenCode CLI → spawn agent → status `running`
2. WS subscribe → receive agent output in real-time
3. `POST /sessions/:id/prompt` → send prompt to agent
4. `GET /sessions/:id/diff` → view uncommitted changes
5. `GET /sessions/:id/export` → teleport package (session + conversation + diff)
6. `DELETE /sessions/:id` → stop agent → remove worktree → delete DB row

## Recovery
On core restart, sessions with last status `running` or `initializing` are automatically marked `error` because the agent process has ended. Worktrees are not automatically removed — can be cleaned via `DELETE /sessions/:id`.

## Test
```bash
bun test
```
7 tests cover: worktree create/remove, diff detection, non-git repo rejection, session list, getSession, recover, createSession fails without OpenCode CLI.

## Not yet implemented (next stage)
- React Dashboard (`client/` still stub)
- Adapter Claude Code / Codex
- OpenCode CLI not installed in this environment (package `opencode` not on npm registry) — prerequisite for end-to-end

## CI/CD
GitHub Actions pipelines run on `windows-latest`:

- **CI** (`.github/workflows/ci.yml`): runs on every push/PR to `main`. Installs Bun, runs `bun install`, TypeScript type check (`tsc --noEmit`), and the test suite (`bun test`). Requires `WARPDECK_TOKEN` env var (no default token).
- **CD** (`.github/workflows/cd.yml`): runs on version tag push (`v*`). Runs the same CI checks, compiles the core to `warpdeck-core.exe` via `bun build --compile`, and creates a GitHub Release with the binary.
