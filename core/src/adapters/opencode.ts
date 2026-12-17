// OpenCode adapter — wraps the `opencode` CLI via a spawned child process.
// Implements HarnessAdapter for the primary agent CLI.

import { HarnessAdapter, SpawnedAgent } from './harness.ts';
import { Session } from '../types/session.ts';
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const OPENCODE_CMD = process.platform === 'win32' ? 'opencode.exe' : 'opencode';

const CANDIDATE_PATHS = process.platform === 'win32'
  ? [
      'D:/npm-global/bin/opencode.exe',
      'D:/npm-global/node_modules/@opencode/cli/bin/opencode.exe',
      'C:/Users/user/.opencode/bin/opencode.exe',
    ]
  : ['/usr/local/bin/opencode', '/usr/bin/opencode'];

function resolveOpenCodePath(): string {
  // Coba path kandidat yang diketahui terlebih dahulu (lebih andal dari PATH di Windows).
  for (const candidate of CANDIDATE_PATHS) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // lanjut
    }
  }
  // Fallback: coba lewat PATH.
  try {
    execFileSync(OPENCODE_CMD, ['--version'], { stdio: 'pipe' });
    return OPENCODE_CMD;
  } catch {
    return OPENCODE_CMD;
  }
}

const OPENCODE_PATH = resolveOpenCodePath();

const sessions = new Map<string, { proc: any; buffer: string }>();

function readStreamAsLines(stream: any): AsyncIterable<string> {
  const chunks: string[] = [];
  let resolveChunk: ((v: string) => void) | null = null;
  let closed = false;

  stream.on('data', (chunk: Buffer | string) => {
    chunks.push(chunk.toString());
    if (resolveChunk) {
      const r = resolveChunk;
      resolveChunk = null;
      r(chunks.shift()!);
    }
  });
  stream.on('end', () => {
    closed = true;
    if (resolveChunk) {
      const r = resolveChunk;
      resolveChunk = null;
      r('');
    }
  });

  return {
    [Symbol.asyncIterator]() {
      return {
        next(): Promise<{ value: string; done: boolean }> {
          if (chunks.length > 0) {
            return Promise.resolve({ value: chunks.shift()!, done: false });
          }
          if (closed) {
            return Promise.resolve({ value: '', done: true });
          }
          return new Promise((resolve) => {
            resolveChunk = (v: string) => {
              resolve({ value: v, done: v === '' && closed });
            };
          });
        },
      };
    },
  };
}

export class OpenCodeAdapter implements HarnessAdapter {
  readonly type = 'opencode';

  async preflight(): Promise<boolean> {
    try {
      execFileSync(OPENCODE_PATH, ['--version'], { stdio: 'pipe' });
      return true;
    } catch {
      return false;
    }
  }

  async sendPrompt(sessionId: string, prompt: string): Promise<void> {
    const entry = sessions.get(sessionId);
    if (!entry) {
      throw new Error(`No active agent process for session ${sessionId}`);
    }
    try {
      entry.proc.stdin.write(prompt + '\n');
    } catch {
      // stdin may not be available; ignore.
    }
  }

  async start(sessionId: string, cwd: string): Promise<SpawnedAgent> {
    const proc = spawn(OPENCODE_PATH, [], {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: false,
    });

    const stdout = readStreamAsLines(proc.stdout);
    const stderr = readStreamAsLines(proc.stderr);

    const exit = new Promise<number>((resolve) => {
      proc.on('exit', (code: number | null) => resolve(code ?? 1));
    });

    sessions.set(sessionId, { proc, buffer: '' });

    return { pid: proc.pid, stdout, stderr, exit };
  }

  stop(sessionId: string): Promise<void> {
    const entry = sessions.get(sessionId);
    if (!entry) return Promise.resolve();
    try {
      entry.proc.kill();
    } catch {
      // best effort
    }
    sessions.delete(sessionId);
    return Promise.resolve();
  }

  mapSessionId(agentSessionId: string): string {
    return agentSessionId;
  }

  streamOutput(sessionId: string): AsyncIterable<string> {
    const entry = sessions.get(sessionId);
    if (!entry) {
      return {
        [Symbol.asyncIterator]() {
          return {
            next(): Promise<{ value: string; done: boolean }> {
              return Promise.resolve({ value: '', done: true });
            },
          };
        },
      };
    }
    return entry.proc.stdout as any;
  }
}

export const opencodeAdapter = new OpenCodeAdapter();
