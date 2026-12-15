// Session state schema — shared contract across DB, adapters, and API.

export type SessionStatus =
  | 'initializing'
  | 'running'
  | 'ready'
  | 'paused'
  | 'stopped'
  | 'error';

export interface ConversationEntry {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  ts: string;
}

export interface Session {
  id: string;
  branch: string;
  worktreePath: string;
  status: SessionStatus;
  adapterType: string;
  agentPid?: number;
  createdAt: string;
  updatedAt: string;
  gitDiff?: string;
  conversationHistory: ConversationEntry[];
}

export interface CreateSessionInput {
  adapterType: string;
  prompt?: string;
  repoPath: string;
}

export interface TeleportPackage {
  session: Session;
  conversation: ConversationEntry[];
  gitDiff: string;
  metadata: {
    adapter: string;
    version: string;
    exportedAt: string;
    sourceInstanceId?: string;
  };
}
