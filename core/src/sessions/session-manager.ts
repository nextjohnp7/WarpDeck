// Session manager — SQLite-backed session lifecycle + teleport freeze/resume.

import { Database } from 'bun:sqlite';
import {
  Session,
  SessionStatus,
  ConversationEntry,
  TeleportPackage,
  CreateSessionInput,
} from '../types/session.ts';
import {
  createWorktree,
  removeWorktree,
  getUncommittedDiff,
  ensureGitRepo,
} from '../worktree/worktree.ts';
import { opencodeAdapter } from '../adapters/opencode.ts';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const DB_PATH = process.env.WARPDECK_DB ?? './warpdeck.db';

type BroadcastCb = (msg: string) => void;

export class SessionManager {
  public db: Database;
  private activeProcs = new Map<string, { pid: number; cwd: string }>();
  private broadcasts = new Map<string, Set<BroadcastCb>>();

  constructor(dbPath: string = DB_PATH) {
    this.db = new Database(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS sessions (
        id             TEXT PRIMARY KEY,
        branch         TEXT NOT NULL UNIQUE,
        worktree_path  TEXT NOT NULL,
        status         TEXT NOT NULL DEFAULT 'initializing',
        adapter_type   TEXT NOT NULL,
        agent_pid      INTEGER,
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL,
        git_diff       TEXT,
        conversation   TEXT NOT NULL DEFAULT '[]'
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions(status);
      CREATE INDEX IF NOT EXISTS idx_sessions_branch ON sessions(branch);
    `);
  }

  /** Recover orphaned sessions after a core restart.
   *  Any session left in 'running' or 'initializing' is marked 'error'
   *  because its agent process no longer exists. Orphaned worktrees are left
   *  in place; callers may remove them manually or via removeSession.
   */
  recover(): void {
    const rows = this.db
      .prepare(
        "SELECT id, worktree_path FROM sessions WHERE status IN ('running', 'initializing')",
      )
      .all() as { id: string; worktree_path: string }[];

    const now = new Date().toISOString();
    for (const row of rows) {
      this.db
        .prepare(
          'UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?',
        )
        .run('error', now, row.id);
      this.broadcast(row.id, JSON.stringify({ type: 'status', status: 'error', reason: 'core_restart' }));
    }
  }

  listSessions(): Session[] {
    const rows = this.db
      .prepare('SELECT * FROM sessions ORDER BY updated_at DESC')
      .all() as Session[];
    return rows.map((r) => this.rowToSession(r));
  }

  getSession(id: string): Session | null {
    const row = this.db
      .prepare('SELECT * FROM sessions WHERE id = ?')
      .get(id) as Session | undefined;
    return row ? this.rowToSession(row) : null;
  }

  async createSession(input: CreateSessionInput): Promise<Session> {
    ensureGitRepo(input.repoPath);

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const branch = `warpdeck/${id}`;
    const worktreePath = path.join(
      input.repoPath,
      '.warpdeck',
      'worktrees',
      id,
    );

    const wt = createWorktree(input.repoPath, id);

    const session: Session = {
      id,
      branch: wt.branch,
      worktreePath: wt.worktreePath,
      status: 'initializing',
      adapterType: input.adapterType,
      createdAt: now,
      updatedAt: now,
      conversationHistory: [],
    };

    this.db
      .prepare(
        'INSERT INTO sessions (id, branch, worktree_path, status, adapter_type, agent_pid, created_at, updated_at, conversation) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        id,
        wt.branch,
        wt.worktreePath,
        'initializing',
        input.adapterType,
        null,
        now,
        now,
        JSON.stringify([]),
      );

    // Start the agent adapter process in the worktree.
    const preflightOk = await opencodeAdapter.preflight();
    if (!preflightOk) {
      this.updateStatus(id, 'error');
      throw new Error('OpenCode CLI not installed or not logged in');
    }

    const spawned = await opencodeAdapter.start(id, wt.worktreePath);
    this.activeProcs.set(id, { pid: spawned.pid, cwd: wt.worktreePath });

    this.updateStatus(id, 'running', spawned.pid);
    this.broadcast(id, JSON.stringify({ type: 'status', status: 'running' }));

    // Stream adapter output to WS subscribers and log assistant messages.
    this.tapAdapterOutput(id, spawned.stdout);

    // If an initial prompt was provided, send it.
    if (input.prompt) {
      await opencodeAdapter.sendPrompt(id, input.prompt);
      this.appendConversation(id, 'user', input.prompt);
      this.broadcast(id, JSON.stringify({ type: 'prompt', role: 'user', content: input.prompt, ts: now }));
    }

    return this.getSession(id)!;
  }

  async stopSession(id: string): Promise<void> {
    const session = this.getSession(id);
    if (!session) return;

    await opencodeAdapter.stop(id);
    this.activeProcs.delete(id);
    this.updateStatus(id, 'stopped');
    this.broadcast(id, JSON.stringify({ type: 'status', status: 'stopped' }));
  }

  async removeSession(id: string): Promise<void> {
    const session = this.getSession(id);
    if (!session) return;

    await opencodeAdapter.stop(id);
    this.activeProcs.delete(id);

    try {
      removeWorktree(session.worktreePath);
    } catch {
      // best effort
    }

    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
  }

  async exportSession(id: string): Promise<TeleportPackage> {
    const session = this.getSession(id);
    if (!session) throw new Error(`Session ${id} not found`);

    const gitDiff = getUncommittedDiff(session.worktreePath) ?? '';
    const conversation = session.conversationHistory;

    return {
      session,
      conversation,
      gitDiff,
      metadata: {
        adapter: session.adapterType,
        version: '0.1.0',
        exportedAt: new Date().toISOString(),
      },
    };
  }

  getGitDiff(id: string): string | null {
    const session = this.getSession(id);
    if (!session) return null;
    return getUncommittedDiff(session.worktreePath) ?? null;
  }

  /** Import a teleport package and restore a session on this Core instance.
   *  Creates a new worktree, applies the saved git diff, and restores
   *  conversation history. Agent process is NOT spawned (OpenCode CLI may
   *  not be available on this instance) — session is marked 'ready' for
   *  manual resume via the client.
   */
  async importSession(pkg: TeleportPackage): Promise<Session> {
    const { session, conversation, gitDiff } = pkg;
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    // Use source repo path from worktreePath, or fall back to cwd.
    const sourceRepoPath = path.dirname(
      path.dirname(path.dirname(session.worktreePath)),
    );
    ensureGitRepo(sourceRepoPath);

    const wt = createWorktree(sourceRepoPath, id);

    // Apply the saved git diff if present.
    if (gitDiff && gitDiff.trim()) {
      const diffFile = path.join(
        process.env.TMPDIR ?? '/tmp',
        `warpdeck-import-${id}.patch`,
      );
      fs.writeFileSync(diffFile, gitDiff, 'utf-8');
      try {
        execSync('git apply --verbose ' + diffFile, {
          cwd: wt.worktreePath,
          stdio: 'pipe',
        });
      } catch {
        // git apply may fail if context doesn't match; try 3-way merge fallback
        try {
          execSync('git apply --3way ' + diffFile, {
            cwd: wt.worktreePath,
            stdio: 'pipe',
          });
        } catch {
          // best effort; diff may partially apply
        }
      } finally {
        try {
          fs.rmSync(diffFile, { force: true });
        } catch {
          // ignore
        }
      }
    }

    const imported: Session = {
      id,
      branch: wt.branch,
      worktreePath: wt.worktreePath,
      status: 'ready',
      adapterType: session.adapterType,
      createdAt: now,
      updatedAt: now,
      conversationHistory: conversation ?? [],
    };

    this.db
      .prepare(
        'INSERT INTO sessions (id, branch, worktree_path, status, adapter_type, agent_pid, created_at, updated_at, conversation) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        id,
        wt.branch,
        wt.worktreePath,
        'ready',
        session.adapterType,
        null,
        now,
        now,
        JSON.stringify(conversation ?? []),
      );

    this.broadcast(
      id,
      JSON.stringify({ type: 'status', status: 'ready', reason: 'imported' }),
    );

    return imported;
  }

  /** Subscribe a callback to receive broadcast messages for a session. */
  subscribe(sessionId: string, cb: BroadcastCb): BroadcastCb {
    let set = this.broadcasts.get(sessionId);
    if (!set) {
      set = new Set();
      this.broadcasts.set(sessionId, set);
    }
    set.add(cb);
    return cb;
  }

  /** Unsubscribe a callback from a session. */
  unsubscribe(sessionId: string, cb: BroadcastCb): void {
    const set = this.broadcasts.get(sessionId);
    if (set) {
      set.delete(cb);
      if (set.size === 0) this.broadcasts.delete(sessionId);
    }
  }

  /** Broadcast a JSON string message to all WS subscribers of a session. */
  private broadcast(sessionId: string, msg: string): void {
    const set = this.broadcasts.get(sessionId);
    if (!set) return;
    for (const cb of set) {
      try {
        cb(msg);
      } catch {
        // best effort; individual callback failures shouldn't break others
      }
    }
  }

  /** Tap the adapter's stdout stream and broadcast each line to WS subscribers. */
  private tapAdapterOutput(sessionId: string, stdout: AsyncIterable<string>): void {
    const reader = stdout[Symbol.asyncIterator]();
    const pump = async () => {
      while (true) {
        const { value, done } = await reader.next();
        if (done) break;
        if (value && value.trim()) {
          this.appendConversation(sessionId, 'assistant', value);
          this.broadcast(sessionId, JSON.stringify({ type: 'output', content: value, ts: new Date().toISOString() }));
        }
      }
    };
    // Fire-and-forget pump; errors are swallowed to avoid crashing the manager.
    void pump().catch(() => {
      // stream ended or errored
    });
  }

  private rowToSession(row: any): Session {
    return {
      id: row.id,
      branch: row.branch,
      worktreePath: row.worktree_path,
      status: row.status,
      adapterType: row.adapter_type,
      agentPid: row.agent_pid ?? undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      gitDiff: row.git_diff ?? undefined,
      conversationHistory:
        typeof row.conversation === 'string'
          ? JSON.parse(row.conversation)
          : row.conversation,
    };
  }

  public updateStatus(
    id: string,
    status: SessionStatus,
    agentPid?: number,
  ): void {
    const now = new Date().toISOString();
    if (agentPid !== undefined) {
      this.db
        .prepare(
          'UPDATE sessions SET status = ?, agent_pid = ?, updated_at = ? WHERE id = ?',
        )
        .run(status, agentPid, now, id);
    } else {
      this.db
        .prepare(
          'UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?',
        )
        .run(status, now, id);
    }
  }

  public appendConversation(
    id: string,
    role: 'user' | 'assistant' | 'system' | 'tool',
    content: string,
  ): void {
    const session = this.getSession(id);
    if (!session) return;
    const history = session.conversationHistory;
    history.push({ role, content, ts: new Date().toISOString() });
    const now = new Date().toISOString();
    this.db
      .prepare(
        'UPDATE sessions SET conversation = ?, updated_at = ? WHERE id = ?',
      )
      .run(JSON.stringify(history), now, id);
  }

  close(): void {
    this.db.close();
  }
}

export const sessionManager = new SessionManager();
