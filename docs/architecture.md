# WarpDeck Architecture

## Three-Tier Separation (implemented core)

1. **Client Interface** (`client/`) — Stub only. React dashboard not yet implemented. Will connect to Core via HTTP/WebSocket + Bearer token.
2. **Orchestrator Core** (`core/`) — Bun daemon. **Implemented.** Manages SQLite session state, git worktrees, HarnessAdapter lifecycle, REST + WebSocket API.
3. **CLI Coding Agent** — External agent (OpenCode by default) wrapped by `HarnessAdapter`, run inside an isolated `git worktree`. OpenCode CLI must be installed separately.

## Data flow
```
Client → HTTP/WS → Core → HarnessAdapter → OpenCode CLI (in git worktree)
                                                    ↓
                                              stdout/stderr streamed back via WS
```

## Session lifecycle
```
1. POST /sessions
   → ensureGitRepo(repoPath)
   → createWorktree (git worktree add -b warpdeck/<id>)
   → opencodeAdapter.preflight() (check OpenCode CLI installed + login)
   → opencodeAdapter.start() (spawn process in worktree)
   → status = running
   → tapAdapterOutput(): stream stdout to WS subscribers + log to conversation

2. WS subscribe
   → client receives status + output messages in real-time

3. POST /sessions/:id/prompt  or  WS {type:'prompt'}
   → append user message to conversation
   → opencodeAdapter.sendPrompt(id, prompt)

4. GET /sessions/:id/diff
   → git diff HEAD + untracked files in worktree

5. GET /sessions/:id/export
   → teleport package: session + conversation + gitDiff + metadata

6. POST /sessions/:id/import
   → create new worktree, apply git diff (best-effort),
   → restore conversation history, status = ready

7. DELETE /sessions/:id
   → opencodeAdapter.stop()
   → removeWorktree()
   → DELETE FROM sessions
```

## Recovery (on core restart)
`sm.recover()` marks any session with status `running` or `initializing` as `error` because the agent process no longer exists. Worktrees are left on disk; `DELETE /sessions/:id` cleans them up.

## Not yet implemented
- React dashboard client
- Claude Code / Codex adapters
- OpenCode CLI installation (not available on npm registry)
