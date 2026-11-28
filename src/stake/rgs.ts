import { z } from 'zod';

const units = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const balanceSchema = z.object({ amount: units, currency: z.string().min(1).max(12) });
export const roundSchema = z.object({
  active: z.boolean(), state: z.unknown(), event: z.union([z.string(), z.number()]).nullable().optional(),
  betID: z.union([z.string(), units]).optional(), amount: units.optional(), payout: units.optional(),
  payoutMultiplier: z.number().nonnegative().finite().optional(), mode: z.string().optional(),
}).passthrough();
export const jurisdictionSchema = z.object({
  socialCasino: z.boolean().optional(), disabledTurbo: z.boolean().optional(), disabledSuperTurbo: z.boolean().optional(),
  disabledSpacebar: z.boolean().optional(), disabledAutoplay: z.boolean().optional(), disabledSlamstop: z.boolean().optional(),
  disabledFullscreen: z.boolean().optional(), disabledBuyFeature: z.boolean().optional(),
  displayNetPosition: z.boolean().optional(), displaySessionTimer: z.boolean().optional(), displayRTP: z.boolean().optional(),
  minimumRoundDuration: z.number().nonnegative().finite().optional(),
}).passthrough();
export const configSchema = z.object({
  minBet: units.positive(), maxBet: units.positive(), stepBet: units.positive(), defaultBetLevel: units.optional(), betLevels: z.array(units).default([]),
  jurisdiction: jurisdictionSchema.optional(),
  gameModes: z.record(z.string(), z.object({ costMultiplier: z.number().positive(), maxBet: units.optional() }).passthrough()).optional(),
}).passthrough();
export const authSchema = z.object({ balance: balanceSchema, config: configSchema, round: roundSchema.nullable().optional() });
const playSchema = z.object({ balance: balanceSchema, round: roundSchema });
export type Balance = z.infer<typeof balanceSchema>;
export type Round = z.infer<typeof roundSchema>;
export type Configuration = z.infer<typeof configSchema>;
export type Jurisdiction = z.infer<typeof jurisdictionSchema>;
export interface StakeLaunch { sessionID: string; baseURL: string; lang: string; social: boolean; demo: boolean; }
// rgs_url usually arrives as a bare host; an https:// prefix, trailing slash or port is accepted too. Always HTTPS.
export function rgsHost(value: string | null): string {
  const host = (value ?? '').trim().replace(/^https:\/\//i, '').replace(/\/+$/, '');
  if (!/^(?=[^:]{1,253}(?::|$))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/i.test(host) || host.includes('..')) throw new Error('Invalid game server address.');
  return `https://${host}`;
}
export function parseStakeLaunch(search: string): StakeLaunch {
  const p = new URLSearchParams(search);
  if (p.get('replay') === 'true') throw new Error('Replay must not authenticate a wallet session.');
  if (!p.get('sessionID')) throw new Error('Launch this game from your casino.');
  return { sessionID: p.get('sessionID')!, baseURL: rgsHost(p.get('rgs_url')), lang: p.get('lang') || 'en', social: p.get('social') === 'true', demo: p.get('demo') === 'true' };
}
export class StakeRgs {
  private authenticated: z.infer<typeof authSchema> | null = null;
  private active = false;
  private busy = false;
  private uncertain = false;
  constructor(private launch: StakeLaunch, private fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init)) {}
  private async request<T>(path: string, body: object, schema: z.ZodType<T>): Promise<T> {
    if (this.busy) throw new Error('An RGS request is already pending.');
    this.busy = true;
    try {
      const res = await this.fetcher(`${this.launch.baseURL}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionID: this.launch.sessionID, ...body }), signal: AbortSignal.timeout(12_000) });
      if (!res.ok) throw new Error(`Connection could not complete (${res.status}). Reload to restore your round.`);
      return schema.parse(await res.json());
    } finally { this.busy = false; }
  }
  async authenticate() {
    this.authenticated = await this.request('/wallet/authenticate', {}, authSchema);
    this.active = this.authenticated.round?.active ?? false; this.uncertain = false;
    return this.authenticated;
  }
  async play(amount: number, mode: string) {
    const c = this.authenticated?.config;
    if (!c || this.active || this.uncertain) throw new Error('Restore and finish the current round before playing.');
    const modeConfig = c.gameModes?.[mode];
    const maxBet = Math.min(c.maxBet, modeConfig?.maxBet ?? c.maxBet);
    if (!Number.isSafeInteger(amount) || amount < c.minBet || amount > maxBet || amount % c.stepBet !== 0 || !mode || (c.gameModes && !modeConfig)) throw new Error('Invalid play amount.');
    this.uncertain = true; // A lost response may already have debited the wallet. Never retry a play.
    const response = await this.request('/wallet/play', { amount, mode }, playSchema);
    this.active = response.round.active; this.uncertain = false;
    return response;
  }
  async endRound() {
    if (!this.authenticated || !this.active || this.uncertain) throw new Error('No known active round to settle.');
    this.uncertain = true;
    const response = await this.request('/wallet/end-round', {}, z.object({ balance: balanceSchema }));
    this.active = false; this.uncertain = false;
    return response;
  }
  async recordEvent(event: string) {
    if (!this.active || this.uncertain) throw new Error('No known active round.');
    return this.request('/bet/event', { event }, z.object({ event: z.string() }));
  }
  async balance() {
    if (!this.authenticated || this.uncertain) throw new Error('Restore your session first.');
    return this.request('/wallet/balance', {}, z.object({ balance: balanceSchema }));
  }
}
export const toApiUnits = (amount: number) => {
  const value = Math.round(amount * 1_000_000);
  if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(value)) throw new Error('Invalid money amount.');
  return value;
};
