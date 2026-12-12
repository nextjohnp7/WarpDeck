# WarpDeck

Open-source Coding Agent Orchestrator — three-tier separation (Client Interface ↔ Orchestrator Core ↔ CLI Coding Agent) with isolated `git worktree` sessions and session teleportation.

## Stack
- **Core:** TypeScript + Bun (SQLite, HTTP, WebSocket built-in)
- **Primary agent:** OpenCode (via `HarnessAdapter` PTY shim)
- **Client:** React + Vite (thin client, HTTP/WebSocket to core)
- **DB:** SQLite (single file)

## Monorepo layout
```
core/          Orchestrator daemon (REST + WebSocket)
client/        Thin web dashboard
skills/        Markdown skills injected into agent sessions
docs/          Architecture & API reference
```

## Quick start
```bash
# 1. Install deps
bun install

# 2. Set a strong token (production)
export WARPDECK_TOKEN="change-me"
export WARPDECK_PORT=4110

# 3. Run core
bun run core

# 4. Create a session (from a git repo)
curl -X POST http://127.0.0.1:4110/sessions \
  -H "Authorization: Bearer $WARPDECK_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"adapterType":"opencode","prompt":"Read the repo and summarize","repoPath":"C:/path/to/your/repo"}'
```

## API
- `GET /health`
- `GET /sessions` — list sessions
- `POST /sessions` — create session
- `GET /sessions/:id` — get session
- `DELETE /sessions/:id` — remove session
- `POST /sessions/:id/stop` — stop session
- `POST /sessions/:id/prompt` — send prompt
- `GET /sessions/:id/diff` — git diff
- `GET /sessions/:id/export` — teleport package
- `WS /sessions/:id/stream` — live stream
