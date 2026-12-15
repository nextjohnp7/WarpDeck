# WarpDeck

Open-source Coding Agent Orchestrator — three-tier separation (Client Interface ↔ Orchestrator Core ↔ CLI Coding Agent) with isolated `git worktree` sessions.

## Status: MVP Core (stabil)

Core orchestrator berjalan dan teruji. Dashboard React dan teleport resume belum diimplementasi.

## Stack
- **Core:** TypeScript + Bun (SQLite, HTTP, WebSocket built-in)
- **Primary agent:** OpenCode (via `HarnessAdapter` PTY shim)
- **Client:** Stub — React dashboard belum diimplementasi
- **DB:** SQLite (single file, WAL mode)

## Monorepo layout
```
core/          Orchestrator daemon (REST + WebSocket)
client/        Stub — React dashboard belum diimplementasi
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
| POST | `/sessions/:id/import` | Import teleport package, buat session baru |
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
`WARPDECK_TOKEN` environment variable **wajib di-set**. Tidak ada default token. Server gagal start jika env tidak ada.

## Session lifecycle
1. `POST /sessions` → buat git worktree + branch → preflight OpenCode CLI → spawn agent → status `running`
2. WS subscribe → terima output agen secara real-time
3. `POST /sessions/:id/prompt` → kirim prompt ke agent
4. `GET /sessions/:id/diff` → lihat perubahan yang belum di-commit
5. `GET /sessions/:id/export` → paket teleport (session + conversation + diff)
6. `DELETE /sessions/:id` → hentikan agent → hapus worktree → hapus DB row

## Recovery
Saat core restart, sesi yang terakhir status `running` atau `initializing` otomatis ditandai `error` karena proses agen sudah mati. Worktree tidak otomatis dihapus — bisa dibersihkan via `DELETE /sessions/:id`.

## Test
```bash
bun test
```
7 test mencakup: worktree create/remove, deteksi diff, non-git repo rejection, session list, getSession, recover, createSession gagal tanpa OpenCode CLI.

## Belum diimplementasi (next stage)
- Dashboard React (`client/` masih stub)
- Adapter Claude Code / Codex
- OpenCode CLI belum terpasang di lingkungan ini (paket `opencode` tidak ada di npm registry) — prasyarat untuk end-to-end
