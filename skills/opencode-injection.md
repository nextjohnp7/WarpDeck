# WarpDeck System Skill — OpenCode

Injected into every OpenCode agent session upon initialization. Defines how the agent should behave inside a WarpDeck-managed git worktree session.

## Session Context
- You are running inside a `git worktree` isolated per WarpDeck session.
- Branch: `warpdeck/<session-id>`
- Do not commit unless explicitly asked by the user via the WarpDeck client.
- All changes are captured as `git diff` for teleport/resume.

## Rules
1. Work only inside the current worktree directory.
2. Do not modify files outside the worktree.
3. Prefer small, focused commits if committing is requested.
4. Report progress in plain language; the WarpDeck client streams your output live.
