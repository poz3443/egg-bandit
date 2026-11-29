// Development-only implementation of the documented RGS flow. Never part of the static upload.
import type { FastifyInstance } from 'fastify';
import { randomBytes, randomInt } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { generateLibrary, type WeightedBook } from '../stake/math/generate.js';
import { MODES, costOf } from '../stake/math/config.js';
import { prizeUnits } from '../stake/money.js';
import type { Round } from '../stake/rgs.js';
import { GameError } from './engine.js';

export async function registerStakeDemo(app: FastifyInstance, database: string) {
  const libraries = new Map<string, WeightedBook[]>();
  const db = new DatabaseSync(database);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS stake_sessions (id TEXT PRIMARY KEY, state TEXT NOT NULL)');
  app.addHook('onClose', async () => db.close());
  interface Session { balance: number; round: Round | null; authenticated: boolean }
  const config = { minBet: 10000, maxBet: 100000000, stepBet: 10000, defaultBetLevel: 5000000,
    betLevels: [10000, 20000, 50000, 100000, 200000, 500000, 1000000, 2000000, 5000000, 10000000, 25000000, 50000000, 100000000],
    gameModes: Object.fromEntries(MODES.map(({ mode, cost }) => [mode, { costMultiplier: cost, maxBet: 100000000 }])), jurisdiction: { socialCasino: false } };
  const balanceOf = (session: Session) => ({ amount: session.balance, currency: 'USD' });
  const read = (sessionID: string): Session => {
    const row = db.prepare('SELECT state FROM stake_sessions WHERE id = ?').get(sessionID);
    if (!row) throw new GameError('Invalid local session.', 401);
    return JSON.parse(row.state as string) as Session;
  };
  const save = (id: string, session: Session) => db.prepare('INSERT OR REPLACE INTO stake_sessions VALUES (?, ?)').run(id, JSON.stringify(session));
  app.post('/stake-local/session', async (req, reply) => {
    const existing = req.cookies.eb_stake_session;
    if (existing && db.prepare('SELECT id FROM stake_sessions WHERE id = ?').get(existing)) return { sessionID: existing };
    const sessionID = randomBytes(32).toString('hex');
    save(sessionID, { balance: 1_000_000_000, round: null, authenticated: false });
    reply.setCookie('eb_stake_session', sessionID, { path: '/', httpOnly: true, sameSite: 'strict', maxAge: 86400 * 30 });
    return { sessionID };
  });
  const basic = z.object({ sessionID: z.string().regex(/^[a-f0-9]{64}$/) });
  const input = basic.extend({ amount: z.number().int().positive().optional(), mode: z.string().optional(), event: z.string().optional() }).strict();
  for (const endpoint of ['wallet/authenticate', 'wallet/play', 'wallet/end-round', 'wallet/balance', 'bet/event']) {
    app.post(`/stake-local/${endpoint}`, async req => {
      const parsed = input.safeParse(req.body);
      if (!parsed.success) throw new GameError('Invalid local RGS request.', 400);
      const body = parsed.data;
      db.exec('BEGIN IMMEDIATE');
      try {
        const session = read(body.sessionID);
        if (endpoint !== 'wallet/authenticate' && !session.authenticated) throw new GameError('Authenticate first.', 401);
        let result: unknown;
        if (endpoint === 'wallet/authenticate') {
          session.authenticated = true;
          result = { balance: balanceOf(session), config, round: session.round };
        } else if (endpoint === 'wallet/play') {
          const amount = body.amount;
          const mode = body.mode;
          if (session.round?.active || !amount || !mode || !MODES.some(item => item.mode === mode) || amount < config.minBet || amount > config.maxBet || amount % config.stepBet || amount * costOf(mode) > session.balance) throw new GameError('Invalid play or active round.', 400);
          let library = libraries.get(mode);
          if (!library) { library = generateLibrary(mode); libraries.set(mode, library); }
          const totalWeight = library.reduce((sum, item) => sum + item.weight, 0);
          let pick = randomInt(totalWeight);
          const selected = library.find(item => { pick -= item.weight; return pick < 0; })!;
          const payout = prizeUnits(amount, selected.book.payoutMultiplier);
          session.balance -= amount * costOf(mode);
          session.round = { active: payout > 0, betID: randomBytes(12).toString('hex'), amount, payout,
            payoutMultiplier: selected.book.payoutMultiplier / 100, state: selected.book.events, mode, event: '0' };
          result = { balance: balanceOf(session), round: session.round };
        } else if (endpoint === 'wallet/end-round') {
          if (!session.round?.active) throw new GameError('No active round.', 400);
          session.balance += session.round.payout!; session.round.active = false;
          result = { balance: balanceOf(session) };
        } else if (endpoint === 'bet/event') {
          if (!session.round?.active || !body.event || !/^\d+$/.test(body.event)) throw new GameError('Invalid resume event.', 400);
          const next = Number(body.event), current = Number(session.round.event ?? 0);
          if (next < current || next > (session.round.state as unknown[]).length) throw new GameError('Invalid resume position.', 400);
          session.round.event = body.event; result = { event: body.event };
        } else result = { balance: balanceOf(session) };
        save(body.sessionID, session); db.exec('COMMIT');
        return result;
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    });
  }
}
