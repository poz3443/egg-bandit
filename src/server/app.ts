import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import serveStatic from '@fastify/static';
import { requestSchema } from '../shared/contracts.js';
import { SessionStore } from './store.js';
import { GameError } from './engine.js';

export async function createApp(options: { database?: string; origin?: string; staticRoot?: string; secureCookie?: boolean; stakeDemo?: boolean } = {}) {
  const app = Fastify({ logger: false, bodyLimit: 4096, requestTimeout: 15_000 });
  const store = new SessionStore(options.database ?? 'data/egg-bandit.sqlite');
  await app.register(cookie);
  await app.register(rateLimit, { max: 180, timeWindow: '1 minute' });
  app.addHook('onClose', async () => store.close());
  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff').header('Referrer-Policy', 'no-referrer');
    if (!req.url.startsWith('/api/') && !req.url.startsWith('/stake-local/')) return;
    reply.header('Cache-Control', 'no-store');
    if (req.method === 'POST') {
      const origin = req.headers.origin;
      const allowed = options.origin ?? `http://${req.headers.host}`;
      if (origin && origin !== allowed) throw new GameError('Origin is not allowed.', 403);
      if (req.headers['sec-fetch-site'] === 'cross-site') throw new GameError('Cross-site request rejected.', 403);
      if (!req.headers['content-type']?.startsWith('application/json')) throw new GameError('JSON body required.', 415);
    }
  });
  app.setErrorHandler((error, _req, reply) => {
    const status = error instanceof GameError ? error.statusCode : (error as { statusCode?: number }).statusCode ?? 500;
    reply.code(status).send({ error: status < 500 && error instanceof Error ? error.message : 'Server error. Reload to recover the round.' });
  });
  app.get('/api/health', async () => ({ status: 'ok', mode: 'demo', stakeCompatible: false }));
  app.post('/api/session', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const token = req.cookies.eb_session;
    if (token) {
      try { return { snapshot: store.snapshot(token) }; }
      catch (error) { if (!(error instanceof GameError) || error.statusCode !== 401) throw error; }
    }
    const created = store.create();
    reply.setCookie('eb_session', created.token, { httpOnly: true, sameSite: 'strict', secure: options.secureCookie ?? false, path: '/', maxAge: 60 * 60 * 24 * 30 });
    return { snapshot: created.snapshot };
  });
  app.post('/api/action', async (req) => {
    if (!req.cookies.eb_session) throw new GameError('Session required.', 401);
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) throw new GameError('Invalid action request.', 400);
    return store.act(req.cookies.eb_session, parsed.data);
  });
  if (options.stakeDemo) {
    const { registerStakeDemo } = await import('./stake-demo.js');
    await registerStakeDemo(app, options.database ?? 'data/egg-bandit.sqlite');
  }
  if (options.staticRoot) await app.register(serveStatic, { root: options.staticRoot, index: 'index.html' });
  return app;
}
