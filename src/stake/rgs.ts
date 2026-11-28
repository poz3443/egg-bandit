import { z } from 'zod';

// Response formats follow Engine's RGS reference. Only the fields the game needs are strict; optional fields
// may be missing or null, and anything Engine documents as unused is read if usable and otherwise ignored.
const units = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(value => value ?? undefined, schema.optional());
const flag = optional(z.boolean()).catch(undefined);
export const balanceSchema = z.object({ amount: units, currency: z.string().min(1).max(12) });
export const roundSchema = z.object({
  // Engine's play example has no `active`; StakeRgs.play derives it from the payout when it is missing.
  active: optional(z.boolean()), state: z.unknown(), event: optional(z.union([z.string(), z.number()])),
  betID: optional(z.union([z.string(), z.number()])), amount: optional(units), payout: optional(units),
  payoutMultiplier: optional(z.number().nonnegative().finite()), costMultiplier: optional(z.number().positive().finite()), mode: optional(z.string()),
}).passthrough();
export const jurisdictionSchema = z.object({
  socialCasino: flag, disabledTurbo: flag, disabledSuperTurbo: flag, disabledSpacebar: flag, disabledAutoplay: flag, disabledSlamstop: flag,
  disabledFullscreen: flag, disabledBuyFeature: flag, displayNetPosition: flag, displaySessionTimer: flag, displayRTP: flag,
  minimumRoundDuration: optional(z.number().nonnegative().finite()).catch(undefined),
}).passthrough();
export const configSchema = z.object({
  minBet: units.positive(), maxBet: units.positive(), stepBet: units.positive(), defaultBetLevel: optional(units).catch(undefined),
  betLevels: z.preprocess(value => value ?? [], z.array(units)),
  jurisdiction: optional(jurisdictionSchema).catch(undefined),
  gameModes: optional(z.record(z.string(), z.object({ costMultiplier: z.number().positive(), maxBet: optional(units) }).passthrough())).catch(undefined),
}).passthrough();
// `round` is null with no round, the unfinished round, or the last completed one. Only an unfinished round matters,
// so a round that is not explicitly active is treated as none rather than rejected.
const authRound = z.preprocess(value => value && typeof value === 'object' && (value as { active?: unknown }).active === true ? value : null, roundSchema.nullable());
export const authSchema = z.object({ balance: balanceSchema, config: configSchema, round: authRound });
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
      const parsed = schema.safeParse(await res.json());
      // Name the unreadable field so a format difference can be diagnosed from a screenshot.
      if (!parsed.success) throw new Error(`The game server's ${path} reply could not be read (${parsed.error.issues[0]?.path.join('.') || 'format'}). Reload to restore your round.`);
      return parsed.data;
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
    // Engine closes 0x rounds itself; a round with a payout stays open until end-round.
    if (response.round.active === undefined) {
      if (response.round.payoutMultiplier === undefined) throw new Error('The play result has no payout. Reload to restore your round.');
      response.round.active = response.round.payoutMultiplier > 0;
    }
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
    return this.request('/bet/event', { event }, z.object({ event: optional(z.union([z.string(), z.number()])) }).passthrough());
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
