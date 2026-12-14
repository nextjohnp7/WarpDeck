import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { SessionManager } from './session-manager.ts';
import {
  createWorktree,
  removeWorktree,
  getUncommittedDiff,
  ensureGitRepo,
} from '../worktree/worktree.ts';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const TEST_REPO = path.join(process.env.TMPDIR ?? '/tmp', 'warpdeck-test-repo');

beforeAll(() => {
  fs.rmSync(TEST_REPO, { recursive: true, force: true });
  fs.mkdirSync(TEST_REPO, { recursive: true });
  execSync('git init -q', { cwd: TEST_REPO, stdio: 'pipe' });
  execSync('git config user.email "test@test.com"', {
    cwd: TEST_REPO,
    stdio: 'pipe',
  });
  execSync('git config user.name "test"', {
    cwd: TEST_REPO,
    stdio: 'pipe',
  });
  fs.writeFileSync(path.join(TEST_REPO, 'README.md'), 'hello\n');
  execSync('git add -A', { cwd: TEST_REPO, stdio: 'pipe' });
  execSync('git commit -qm init', { cwd: TEST_REPO, stdio: 'pipe' });
});

afterAll(() => {
  fs.rmSync(TEST_REPO, { recursive: true, force: true });
});

describe('worktree', () => {
  it('creates and removes a worktree with unique branch', () => {
    ensureGitRepo(TEST_REPO);
    const wt = createWorktree(TEST_REPO, 'test-session-1');
    expect(wt.branch).toBe('warpdeck/test-session-1');
    expect(fs.existsSync(wt.worktreePath)).toBe(true);
    expect(fs.existsSync(path.join(wt.worktreePath, 'README.md'))).toBe(true);

    removeWorktree(wt.worktreePath);
    expect(fs.existsSync(wt.worktreePath)).toBe(false);
  });

  it('detects uncommitted diff in worktree', () => {
    ensureGitRepo(TEST_REPO);
    const wt = createWorktree(TEST_REPO, 'test-session-diff');
    fs.writeFileSync(path.join(wt.worktreePath, 'new-file.txt'), 'content\n');
    const diff = getUncommittedDiff(wt.worktreePath);
    expect(diff).toContain('new-file.txt');
    removeWorktree(wt.worktreePath);
  });

  it('rejects non-git directory', () => {
    const notGit = path.join(process.env.TMPDIR ?? '/tmp', 'not-a-git-repo');
    fs.rmSync(notGit, { recursive: true, force: true });
    fs.mkdirSync(notGit, { recursive: true });
    expect(() => ensureGitRepo(notGit)).toThrow();
    fs.rmSync(notGit, { recursive: true, force: true });
  });
});

describe('session manager', () => {
  const DB_PATH = path.join(process.env.TMPDIR ?? '/tmp', 'warpdeck-test.db');
  let sm: SessionManager;

  beforeAll(() => {
    fs.rmSync(DB_PATH, { force: true });
    sm = new SessionManager(DB_PATH);
  });

  afterAll(() => {
    sm.close();
    // Best-effort cleanup on Windows SQLite file locks
    try {
      for (let i = 0; i < 5; i++) {
        try {
          fs.rmSync(DB_PATH, { force: true });
          fs.rmSync(DB_PATH + '-shm', { force: true });
          fs.rmSync(DB_PATH + '-wal', { force: true });
          break;
        } catch {
          if (i === 4) break;
          const start = Date.now();
          while (Date.now() - start < 100) {}
        }
      }
    } catch {
      // ignore cleanup failures
    }
  });

  it('starts with empty session list', () => {
    expect(sm.listSessions()).toEqual([]);
  });

  it('getSession returns null for missing id', () => {
    expect(sm.getSession('does-not-exist')).toBeNull();
  });

  it('recover marks running sessions as error', () => {
    sm.db
      .prepare(
        'INSERT INTO sessions (id, branch, worktree_path, status, adapter_type, agent_pid, created_at, updated_at, conversation) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'orphan-session',
        'warpdeck/orphan',
        '/tmp/orphan',
        'running',
        'opencode',
        9999,
        new Date().toISOString(),
        new Date().toISOString(),
        JSON.stringify([]),
      );

    sm.recover();
    const s = sm.getSession('orphan-session');
    expect(s?.status).toBe('error');
  });

  it('createSession fails without OpenCode CLI', async () => {
    await expect(
      sm.createSession({
        adapterType: 'opencode',
        repoPath: TEST_REPO,
      }),
    ).rejects.toThrow(/OpenCode CLI/);
  });
});
