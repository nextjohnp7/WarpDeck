# Windows-Specific Gotchas (Bun + Git + WarpDeck)

## Bun install EISDIR symlink errors
On Windows, `bun install` can fail with `EISDIR: Is a directory` when linking
packages that create symlinks (e.g. `undici-types`, `uuid`). Avoid extra npm
dependencies; use Bun stdlib instead (e.g. `crypto.randomUUID` instead of the
`uuid` package).

## Bun spawn() does not resolve `.exe` via PATH
On Windows, `spawn('opencode')` fails because Bun/Node does not append `.exe`
when resolving executables from PATH. `OpenCodeAdapter` must resolve the
binary via candidate absolute paths first (e.g.
`D:/npm-global/bin/opencode.exe`), falling back to PATH only if none exist.

## OpenCode CLI postinstall may not run
If `opencode.exe --version` reports "Run the package postinstall script",
execute `node <package>/postinstall.mjs` manually before using the CLI.

## Git safe.directory for D: drive repos
Git on Windows may refuse to run in D: drive repos unless added to
`safe.directory`:

```
git config --global --add safe.directory 'D:/...'
```

## SQLite file locks block test DB cleanup
On Windows, SQLite `.db` files can be locked by running processes, blocking
test cleanup in `afterAll`. Use a best-effort retry loop when removing test
databases.

## MSYS /tmp paths incompatible with Node/Bun
Do not pass MSYS-style paths (e.g. `/tmp`, `/c/Users/...`) to native Windows
tools (git, node, bun, python). Use native Windows paths
(`C:/Users/user/...`, `D:/...`) or `$LOCALAPPDATA/Temp` / `$TMPDIR` for
scratch files.
