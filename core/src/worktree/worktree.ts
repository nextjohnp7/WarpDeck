// Git worktree isolation — one worktree + unique branch per agent session.

import { execSync, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

export interface WorktreeResult {
  branch: string;
  worktreePath: string;
}

export function ensureGitRepo(repoPath: string): void {
  try {
    execSync('git rev-parse --is-inside-work-tree', {
      cwd: repoPath,
      stdio: 'pipe',
    });
  } catch {
    throw new Error(`Not a git repository: ${repoPath}`);
  }
}

export function createWorktree(
  repoPath: string,
  sessionId: string,
): WorktreeResult {
  const branch = `warpdeck/${sessionId}`;
  const worktreePath = path.join(repoPath, '.warpdeck', 'worktrees', sessionId);

  fs.mkdirSync(path.dirname(worktreePath), { recursive: true });

  try {
    execFileSync(
      'git',
      ['worktree', 'add', '-b', branch, worktreePath, 'HEAD'],
      { cwd: repoPath, stdio: 'pipe' },
    );
  } catch (err: any) {
    // Branch may already exist from a previous failed attempt; try checkout.
    try {
      execFileSync(
        'git',
        ['worktree', 'add', worktreePath, branch],
        { cwd: repoPath, stdio: 'pipe' },
      );
    } catch {
      throw new Error(
        `Failed to create git worktree for session ${sessionId}: ${err?.message ?? err}`,
      );
    }
  }

  return { branch, worktreePath };
}

export function removeWorktree(worktreePath: string): void {
  try {
    execSync('git worktree remove --force ' + worktreePath, {
      stdio: 'pipe',
    });
  } catch {
    // best-effort cleanup
  }
  try {
    fs.rmSync(worktreePath, { recursive: true, force: true });
  } catch {
    // best-effort
  }
}

export function getUncommittedDiff(repoPath: string): string {
  try {
    const tracked = execSync('git diff HEAD --no-color', {
      cwd: repoPath,
      stdio: 'pipe',
    }).toString();
    const untracked = execSync(
      'git ls-files --others --exclude-standard',
      { cwd: repoPath, stdio: 'pipe' },
    ).toString();
    let result = tracked;
    if (untracked.trim()) {
      result += '\n## Untracked files:\n' + untracked.trim();
    }
    return result;
  } catch {
    return '';
  }
}
