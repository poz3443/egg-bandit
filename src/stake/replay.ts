import { z } from 'zod';
import { rgsHost } from './rgs.js';
import { readEvents, payoutOf } from './events.js';
import { costOf } from './math/config.js';

const schema = z.object({ payoutMultiplier: z.number().nonnegative().finite(), costMultiplier: z.number().positive().finite(), state: z.unknown() });
export async function fetchReplay(search: string, fetcher: typeof fetch = fetch) {
  const params = new URLSearchParams(search);
  const game = params.get('game'), version = params.get('version'), mode = params.get('mode'), event = params.get('event');
  if (params.get('replay') !== 'true' || !game || !/^[\w-]+$/.test(game) || !version || !/^\d+$/.test(version) || !mode || !event || !/^\d+$/.test(event)) throw new Error('Invalid replay link.');
  const cost = costOf(mode);
  const url = `${rgsHost(params.get('rgs_url'))}/bet/replay/${[game, version, mode, event].map(encodeURIComponent).join('/')}`;
  const response = await fetcher(url, { signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(response.status === 404 ? 'This replay could not be found.' : 'Replay could not load. Try again later.');
  const parsed = schema.safeParse(await response.json());
  if (!parsed.success) throw new Error(`Replay data could not be read (${parsed.error.issues[0]?.path.join('.') || 'format'}).`);
  const data = parsed.data, events = readEvents(data.state, mode);
  if (data.costMultiplier !== cost) throw new Error('Replay cost does not match its mode.');
  if (Math.abs(data.payoutMultiplier * 100 - payoutOf(events)) > 1e-6) throw new Error('Replay result does not match its events.');
  const rawAmount = Number(params.get('amount'));
  const amount = Number.isSafeInteger(rawAmount) && rawAmount > 0 && rawAmount <= 100_000_000_000 ? rawAmount : 1_000_000;
  const rawCurrency = params.get('currency') ?? 'USD';
  // Engine currency codes are 3 to 5 letters (USDT is 4); anything else falls back to USD.
  const currency = /^[A-Z]{3,5}$/.test(rawCurrency) ? rawCurrency : 'USD';
  return { events, amount, currency, mode, costMultiplier: cost, social: params.get('social') === 'true', lang: params.get('lang') || 'en' };
}
