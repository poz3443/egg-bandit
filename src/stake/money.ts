import type { Configuration } from './rgs.js';
import { MODE } from './math/config.js';
export function prizeUnits(amount: number, multiplierHundredths: number): number {
  if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isSafeInteger(multiplierHundredths) || multiplierHundredths < 0) throw new Error('Invalid prize.');
  const value = BigInt(amount) * BigInt(multiplierHundredths) / 100n;
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Prize exceeds supported precision.');
  return Number(value);
}
export function formatMoney(units: number, currency: string, precise = false): string {
  const social: Record<string, string> = { XGC: 'GC', XSC: 'SC', XEC: 'EC' };
  const value = units / 1_000_000;
  const decimals = precise ? 6 : 2;
  if (social[currency]) return `${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: decimals })} ${social[currency]}`;
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: decimals }).format(value); }
  catch { return `${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: decimals })} ${currency}`; }
}
export function betLimits(config: Configuration, mode = MODE) {
  const max = Math.min(config.maxBet, config.gameModes?.[mode]?.maxBet ?? config.maxBet);
  const min = Math.ceil(config.minBet / config.stepBet) * config.stepBet;
  if (min > max) throw new Error('No play amounts are available.');
  if (config.gameModes && (!config.gameModes[mode] || config.gameModes[mode].costMultiplier !== 1)) throw new Error('This target requires a published mode at a 1x cost.');
  return { min, max, step: config.stepBet };
}
export function betLevels(config: Configuration, mode = MODE): number[] {
  const { min, max, step } = betLimits(config, mode);
  const levels = [...new Set(config.betLevels)].sort((a, b) => a - b);
  if (levels.some(level => level < config.minBet || level > config.maxBet || level % step)) throw new Error('The server returned invalid play amounts.');
  const available = levels.filter(level => level >= min && level <= max);
  if (levels.length && !available.length) throw new Error('No play amounts are available for this target.');
  return available.length ? available : [min];
}
