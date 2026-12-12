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
import { CreateSessionInput } from './types/session.ts';

const PORT = Number(process.env.WARPDECK_PORT ?? 4110);
const HOST = '127.0.0.1';
const API_TOKEN = process.env.WARPDECK_TOKEN ?? 'dev-token-change-me';

const sm = new SessionManager();

function auth(req: Request): boolean {
  const token = req.headers.get('authorization') ?? '';
  return token === `Bearer ${API_TOKEN}`;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const server = serve({
  port: PORT,
  hostname: HOST,
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const pathParts = url.pathname.split('/').filter(Boolean);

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
      if (!session) return json({ error: 'not found' }, 404);

      if (sub === 'stop' && req.method === 'POST') {
        await sm.stopSession(id);
        return json({ ok: true, status: 'stopped' });
      }

      if (sub === 'prompt' && req.method === 'POST') {
        const body = await req.json();
        const prompt = body.prompt as string;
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
      // ws.data holds the session id after auth
    },
    async message(ws: any, message: string) {
      // Expect JSON: { type: 'subscribe', sessionId: '...', token: '...' }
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
        if (!auth(new Request('http://localhost/', { headers: { authorization: `Bearer ${payload.token ?? ''}` } }))) {
          ws.send(JSON.stringify({ error: 'unauthorized' }));
          return;
        }

        const session = sm.getSession(payload.sessionId);
        if (!session) {
          ws.send(JSON.stringify({ error: 'session not found' }));
          return;
        }

        ws.subscribe(payload.sessionId);
        ws.data = { sessionId: payload.sessionId };
        ws.send(
          JSON.stringify({
            type: 'subscribed',
            sessionId: payload.sessionId,
            status: session.status,
          }),
        );
      }

      if (payload.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong' }));
      }
    },
    close(ws: any) {
      ws.data = null;
    },
  },
});

console.log(`WarpDeck Core listening on http://${HOST}:${PORT}`);
console.log(`Auth token: ${API_TOKEN}`);

export default server;
