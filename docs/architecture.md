# WarpDeck Architecture

## Three-Tier Separation

1. **Client Interface** (`client/`) — Thin React dashboard. Connects to Core via HTTP/WebSocket + Bearer token. No agent logic here.
2. **Orchestrator Core** (`core/`) — Bun daemon. Manages SQLite session state, git worktrees, HarnessAdapter lifecycle, REST + WebSocket API.
3. **CLI Coding Agent** — External agent (OpenCode by default) wrapped by `HarnessAdapter`, run inside an isolated `git worktree`.

## Data flow
```
Client → HTTP/WS → Core → HarnessAdapter → OpenCode CLI (in git worktree)
                                                    ↓
                                              stdout/stderr streamed back
```

## Session lifecycle
1. `POST /sessions` → create git worktree + branch → spawn OpenCode → status `running`
2. Client subscribes via WS → live stdout/stderr stream
3. `POST /sessions/:id/prompt` → send prompt to agent
4. `GET /sessions/:id/export` → teleport package (session + conversation + git diff)
5. `DELETE /sessions/:id` → kill agent → remove worktree → delete DB row
