// HarnessAdapter — standardized interface wrapping external CLI agents (OpenCode, Claude Code, Codex, …)
// via a pseudo-terminal / structured child process.

export interface HarnessAdapter {
  readonly type: string;

  /** Verify the agent CLI is installed and logged in. */
  preflight(): Promise<boolean>;

  /** Send a prompt to an existing agent session. */
  sendPrompt(sessionId: string, prompt: string): Promise<void>;

  /** Real-time stdout/stderr stream for a session. */
  streamOutput(sessionId: string): AsyncIterable<string>;

  /** Stop / kill the agent process for a session. */
  stop(sessionId: string): Promise<void>;

  /** Map the agent's native session ID to a core session ID. */
  mapSessionId(agentSessionId: string): string;
}

export interface SpawnedAgent {
  pid: number;
  stdout: AsyncIterable<string>;
  stderr: AsyncIterable<string>;
  exit: Promise<number>;
}
