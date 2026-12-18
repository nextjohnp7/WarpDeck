// HTTP + WebSocket API server — thin-core for the WarpDeck orchestrator.
// Endpoints:
//   POST   /sessions          create a new agent session
//   GET    /sessions          list all sessions
//   GET    /sessions/:id      get a single session
//   DELETE /sessions/:id      stop + remove a session
//   POST   /sessions/:id/stop stop a session
//   POST   /sessions/:id/prompt send a prompt to a session
//   GET    /sessions/:id/diff get uncommitted git diff
//   GET    /sessions/:id/export export teleport package
//   WS     /sessions/:id/stream live terminal/chat stream

import { serve } from 'bun';
import { SessionManager } from './sessions/session-manager.ts';
import {
  CreateSessionInput,
  TeleportPackage,
} from './types/session.ts';
import fs from 'fs';
import path from 'path';

const PORT = Number(process.env.WARPDECK_PORT ?? 4110);
const HOST = '127.0.0.1';
const API_TOKEN = process.env.WARPDECK_TOKEN;

if (!API_TOKEN) {
  throw new Error('WARPDECK_TOKEN environment variable is required');
}

// Pastikan OpenCode CLI dapat ditemukan oleh spawn() (Windows PATH interop).
const OPENCODE_BIN_DIR = 'D:/npm-global/bin';
if (process.platform === 'win32') {
  const cur = process.env.PATH ?? '';
  if (!cur.split(';').includes(OPENCODE_BIN_DIR)) {
    process.env.PATH = OPENCODE_BIN_DIR + ';' + cur;
  }
}

const sm = new SessionManager();
sm.recover();

type WSClient = { sessionId: string; ws: any };
const clients = new Map<string, Set<any>>();

function auth(req: Request): boolean {
  const token = req.headers.get('authorization') ?? '';
  return token === `Bearer ${API_TOKEN}`;
}

function authToken(ws: any): boolean {
  const token = ws.data?.token ?? '';
  return token === `Bearer ${API_TOKEN}`;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const CLIENT_DIR = path.join(process.cwd(), '..', 'client');

function serveClient(req: Request): Response | null {
  if (req.method !== 'GET') return null;
  if (urlPath(req) !== '/' && urlPath(req) !== '/index.html') return null;
  const file = path.join(CLIENT_DIR, 'index.html');
  try {
    const html = fs.readFileSync(file, 'utf-8');
    return new Response(html, {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  } catch {
    return null;
  }
}

function urlPath(req: Request): string {
  return new URL(req.url).pathname;
}

const server = serve({
  port: PORT,
  hostname: HOST,
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const pathParts = url.pathname.split('/').filter(Boolean);

    // Serve thin client dashboard at root (no auth).
    const clientRes = serveClient(req);
    if (clientRes) return clientRes;

    // Auth check for all routes except health.
    if (url.pathname !== '/health') {
      if (!auth(req)) {
        return json({ error: 'unauthorized' }, 401);
      }
    }

    // Health
    if (url.pathname === '/health') {
      return json({ ok: true, service: 'warpdeck-core' });
    }

    // Sessions collection
    if (pathParts[0] === 'sessions' && pathParts.length === 1) {
      if (req.method === 'GET') {
        return json({ sessions: sm.listSessions() });
      }
      if (req.method === 'POST') {
        const body = (await req.json()) as CreateSessionInput & {
          repoPath?: string;
        };
        const repoPath = body.repoPath ?? process.cwd();
        try {
          const session = await sm.createSession({
            adapterType: body.adapterType ?? 'opencode',
            prompt: body.prompt,
            repoPath,
          });
          return json(session, 201);
        } catch (err: any) {
          return json({ error: err.message }, 400);
        }
      }
      return json({ error: 'method not allowed' }, 405);
    }

    // Single session
    if (pathParts[0] === 'sessions' && pathParts.length === 2) {
      const id = pathParts[1];

      if (req.method === 'GET') {
        const session = sm.getSession(id);
        if (!session) return json({ error: 'not found' }, 404);
        return json(session);
      }

      if (req.method === 'DELETE') {
        sm.removeSession(id);
        return json({ ok: true });
      }

      return json({ error: 'method not allowed' }, 405);
    }

    // Session sub-resources
    if (pathParts[0] === 'sessions' && pathParts.length === 3) {
      const id = pathParts[1];
      const sub = pathParts[2];

      const session = sm.getSession(id);

      // Import does NOT require an existing session — it creates one.
      if (sub === 'import' && req.method === 'POST') {
        const pkg = (await req.json()) as TeleportPackage;
        if (!pkg.session || !pkg.conversation) {
          return json({ error: 'invalid teleport package' }, 400);
        }
        try {
          const imported = await sm.importSession(pkg);
          return json(imported, 201);
        } catch (err: any) {
          return json({ error: err.message }, 400);
        }
      }

      if (!session) return json({ error: 'not found' }, 404);

      if (sub === 'stop' && req.method === 'POST') {
        await sm.stopSession(id);
        return json({ ok: true, status: 'stopped' });
      }

      if (sub === 'prompt' && req.method === 'POST') {
        const body = (await req.json()) as { prompt?: string };
        const prompt = body.prompt;
        if (!prompt) return json({ error: 'prompt required' }, 400);
        await sm.appendConversation(id, 'user', prompt);
        await sm.updateStatus(id, 'running');
        try {
          // eslint-disable-next-line @typescript-eslint/no-floating-promises
          (await import('./adapters/opencode.ts')).opencodeAdapter.sendPrompt(
            id,
            prompt,
          );
        } catch {
          // ignore adapter send errors; stream will reflect state
        }
        return json({ ok: true });
      }

      if (sub === 'diff' && req.method === 'GET') {
        const diff = sm.getGitDiff(id);
        if (diff === null) return json({ error: 'not found' }, 404);
        return json({ diff });
      }

      if (sub === 'export' && req.method === 'GET') {
        const pkg = sm.exportSession(id);
        return json(pkg);
      }

      return json({ error: 'method not allowed' }, 405);
    }

    return json({ error: 'not found' }, 404);
  },

  websocket: {
    open(ws: any) {
      // ws.data holds the session id and token after subscribe
    },
    async message(ws: any, message: string) {
      let payload: any;
      try {
        payload = JSON.parse(message);
      } catch {
        ws.send(JSON.stringify({ error: 'invalid json' }));
        return;
      }

      if (payload.type === 'subscribe') {
        if (!payload.sessionId) {
          ws.send(JSON.stringify({ error: 'sessionId required' }));
          return;
        }
        if (!authToken({ data: { token: payload.token } })) {
          ws.send(JSON.stringify({ error: 'unauthorized' }));
          return;
        }

        const session = sm.getSession(payload.sessionId);
        if (!session) {
          ws.send(JSON.stringify({ error: 'session not found' }));
          return;
        }

        // Register client for this session
        let set = clients.get(payload.sessionId);
        if (!set) {
          set = new Set();
          clients.set(payload.sessionId, set);
        }
        set.add(ws);
        ws.data = { sessionId: payload.sessionId, token: payload.token };

        // Subscribe to session broadcasts
        const cb = (msg: string) => {
          try {
            ws.send(msg);
          } catch {
            // best effort
          }
        };
        sm.subscribe(payload.sessionId, cb);
        ws.data.cb = cb;

        ws.send(
          JSON.stringify({
            type: 'subscribed',
            sessionId: payload.sessionId,
            status: session.status,
          }),
        );
      }

      if (payload.type === 'prompt') {
        if (!ws.data?.sessionId) {
          ws.send(JSON.stringify({ error: 'not subscribed' }));
          return;
        }
        const sid = ws.data.sessionId;
        const prompt = payload.prompt as string;
        if (!prompt) {
          ws.send(JSON.stringify({ error: 'prompt required' }));
          return;
        }
        try {
          await sm.appendConversation(sid, 'user', prompt);
          await sm.updateStatus(sid, 'running');
          (await import('./adapters/opencode.ts')).opencodeAdapter.sendPrompt(
            sid,
            prompt,
          );
          ws.send(
            JSON.stringify({ type: 'prompt', role: 'user', content: prompt }),
          );
        } catch (err: any) {
          ws.send(JSON.stringify({ error: err.message }));
        }
      }

      if (payload.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong' }));
      }
    },
    close(ws: any) {
      const sid = ws.data?.sessionId;
      if (sid) {
        const set = clients.get(sid);
        if (set) {
          set.delete(ws);
          if (set.size === 0) clients.delete(sid);
        }
        const cb = ws.data?.cb;
        if (cb) {
          sm.unsubscribe(sid, cb);
        }
        ws.data = null;
      }
    },
  },
});

console.log(`WarpDeck Core listening on http://${HOST}:${PORT}`);

export default server;
