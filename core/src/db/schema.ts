// SQLite schema — single-file, serverless database for session history.

export const SCHEMA = `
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
`;
