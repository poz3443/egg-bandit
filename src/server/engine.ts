import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import { ECONOMY, MATH, revealEgg } from '../shared/config.js';
import { snapshotSchema, type Action, type ActionResponse, type Reveal, type Snapshot, type Ticket } from '../shared/contracts.js';

export class GameError extends Error {
  constructor(message: string, public statusCode = 409) { super(message); }
}
export const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
export const hashSeed = (seed: string) => createHash('sha256').update(seed).digest('hex');
export function fairStream(serverSeed: string, clientSeed: string, nonce: number) {
  let cursor = 0, index = 8, buffer = Buffer.alloc(32);
  return () => {
    if (index === 8) { buffer = createHmac('sha256', serverSeed).update(`${clientSeed}:${nonce}:${cursor++}`).digest(); index = 0; }
    return buffer.readUInt32BE(index++ * 4) / 4294967296;
  };
}
export interface PrivateSession {
  snapshot: Snapshot;
  serverSeed: string;
  ticket: Ticket | null;
  reveals: number;
  pending: (Reveal & { success: boolean }) | null;
}
export function newSession(): PrivateSession {
  const serverSeed = randomBytes(32).toString('hex');
  return { serverSeed, ticket: null, reveals: 0, pending: null, snapshot: {
    revision: 0, phase: 'IDLE', balance: ECONOMY.START_BALANCE, bet: 0, level: 0, multiplier: MATH.BASE_MULT,
    reveal: null, stack: [], lastResult: null, history: [], stats: { rounds: 0, wagered: 0, returned: 0 },
    fairness: { pairId: 1, serverHash: hashSeed(serverSeed), clientSeed: randomBytes(8).toString('hex'), nonce: 0, retired: [] },
  } };
}
// Explicit public schema strips private fields. Never serialize the private session to HTTP.
export const publicSnapshot = (session: PrivateSession): Snapshot => snapshotSchema.parse(session.snapshot);
export function applyAction(session: PrivateSession, action: Action): ActionResponse {
  const s = session.snapshot;
  const requireState = (ok: boolean, message: string) => { if (!ok) throw new GameError(message); };
  const finish = (cashout: boolean, forced = false, crackedAt?: number) => {
    const payout = cashout ? round2(s.bet * s.multiplier) : 0;
    s.balance = round2(s.balance + payout);
    s.stats.returned = round2(s.stats.returned + payout);
    s.phase = cashout ? 'CASHED_OUT' : 'CRACKED';
    s.lastResult = { type: cashout ? 'cashout' : 'crack', bet: s.bet, level: s.level, multiplier: s.multiplier, payout,
      forced, crackedAt, hatched: cashout && randomInt(10000) < MATH.HATCH_AFTER_CASHOUT_CHANCE * 10000,
      fair: { ...session.ticket!, reveals: session.reveals, debug: false } };
    s.history.unshift({ ...s.lastResult, multiplier: cashout ? s.multiplier : 0 });
    s.history = s.history.slice(0, ECONOMY.MAX_HISTORY);
    s.reveal = null; session.pending = null;
  };
  let attempt: ActionResponse['attempt'];
  switch (action.type) {
    case 'start': {
      requireState(s.phase === 'IDLE', 'Finish the current round first.');
      requireState(ECONOMY.BET_STEPS.includes(action.bet) && action.bet <= s.balance, 'Invalid bet or insufficient credits.');
      s.bet = action.bet; s.balance = round2(s.balance - action.bet);
      s.level = 0; s.multiplier = MATH.BASE_MULT; s.stack = []; s.lastResult = null;
      s.stats.rounds++; s.stats.wagered = round2(s.stats.wagered + action.bet);
      const { retired: _, ...ticket } = s.fairness;
      session.ticket = { ...ticket }; s.fairness.nonce++; session.reveals = 0;
      s.phase = 'REVEAL';
      break;
    }
    case 'reveal': {
      requireState(s.phase === 'REVEAL' && !session.pending, 'An egg is already revealed or the round is closed.');
      if (s.level >= MATH.MAX_EGGS) { finish(true, true); break; }
      const ticket = session.ticket!;
      const nextFloat = fairStream(session.serverSeed, ticket.clientSeed, ticket.nonce);
      for (let i = 0; i < session.reveals * 3; i++) nextFloat();
      const e = revealEgg(s.multiplier, s.level + 1, { nextFloat });
      const reveal = { ...e, delta: round2(e.delta), level: s.level + 1 };
      session.pending = { ...reveal, success: nextFloat() < e.pSurvive };
      session.reveals++; s.reveal = reveal;
      break;
    }
    case 'attempt': {
      requireState(s.phase === 'REVEAL' && session.pending !== null, 'No revealed egg to attempt.');
      attempt = { ...session.pending! }; session.pending = null; s.reveal = null;
      if (!attempt.success) finish(false, false, attempt.level);
      else {
        s.level = attempt.level; s.multiplier = attempt.toMult; s.stack.push(attempt.cls);
        if (attempt.isMaxWin) finish(true, true);
      }
      break;
    }
    case 'cashout':
      requireState(s.phase === 'REVEAL' && s.level > 0, 'Cashout is unavailable.');
      finish(true); break;
    case 'idle':
      requireState(s.phase === 'CASHED_OUT' || s.phase === 'CRACKED', 'The round has not finished.');
      s.phase = 'IDLE'; s.level = 0; s.multiplier = MATH.BASE_MULT; s.stack = []; s.reveal = null; session.ticket = null;
      break;
    case 'reset':
      requireState(s.phase === 'IDLE', 'Finish the current round first.');
      s.balance = ECONOMY.START_BALANCE; s.stats = { rounds: 0, wagered: 0, returned: 0 }; s.history = []; break;
    case 'rotate': {
      requireState(s.phase === 'IDLE', 'Finish the current round first.');
      const { retired, ...old } = s.fairness;
      const oldSeed = session.serverSeed;
      session.serverSeed = randomBytes(32).toString('hex');
      s.fairness = { pairId: old.pairId + 1, nonce: 0, serverHash: hashSeed(session.serverSeed), clientSeed: action.clientSeed,
        retired: [{ ...old, serverSeed: oldSeed, rounds: old.nonce }, ...retired].slice(0, 30) };
      break;
    }
  }
  s.revision++;
  return { snapshot: publicSnapshot(session), ...(attempt ? { attempt } : {}) };
}
