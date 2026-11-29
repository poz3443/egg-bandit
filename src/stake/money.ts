import type { Configuration } from './rgs.js';
import { costOf, MODE } from './math/config.js';
export function prizeUnits(amount: number, multiplierHundredths: number): number {
  if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isSafeInteger(multiplierHundredths) || multiplierHundredths < 0) throw new Error('Invalid prize.');
  const value = BigInt(amount) * BigInt(multiplierHundredths) / 100n;
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Prize exceeds supported precision.');
  return Number(value);
}
// Display formats from Engine's currency reference (symbol, decimals, symbol placement). USDT, BTC and XEC
// come from Engine's approval self-check table. Unlisted codes use Engine's fallback: the code after the amount, 2 decimals.
const CURRENCIES: Record<string, { symbol: string; decimals: number; after?: boolean }> = {
  USD: { symbol: '$', decimals: 2 }, CAD: { symbol: 'CA$', decimals: 2 }, JPY: { symbol: '¥', decimals: 0 }, EUR: { symbol: '€', decimals: 2 },
  RUB: { symbol: '₽', decimals: 2 }, CNY: { symbol: 'CN¥', decimals: 2 }, PHP: { symbol: '₱', decimals: 2 }, INR: { symbol: '₹', decimals: 2 },
  IDR: { symbol: 'Rp', decimals: 0 }, KRW: { symbol: '₩', decimals: 0 }, BRL: { symbol: 'R$', decimals: 2 }, MXN: { symbol: 'MX$', decimals: 2 },
  DKK: { symbol: 'KR', decimals: 2, after: true }, PLN: { symbol: 'zł', decimals: 2, after: true }, VND: { symbol: '₫', decimals: 0, after: true },
  TRY: { symbol: '₺', decimals: 2 }, CLP: { symbol: 'CLP', decimals: 0, after: true }, ARS: { symbol: 'ARS', decimals: 2, after: true },
  PEN: { symbol: 'S/', decimals: 2 }, NGN: { symbol: '₦', decimals: 2 }, SAR: { symbol: 'SAR', decimals: 2, after: true },
  ILS: { symbol: 'ILS', decimals: 2, after: true }, AED: { symbol: 'AED', decimals: 2, after: true }, TWD: { symbol: 'NT$', decimals: 2 },
  NOK: { symbol: 'kr', decimals: 2 }, KWD: { symbol: 'KD', decimals: 2 }, JOD: { symbol: 'JD', decimals: 2 }, CRC: { symbol: '₡', decimals: 2 },
  TND: { symbol: 'TND', decimals: 2, after: true }, SGD: { symbol: 'SG$', decimals: 2 }, MYR: { symbol: 'RM', decimals: 2 },
  OMR: { symbol: 'OMR', decimals: 2, after: true }, QAR: { symbol: 'QAR', decimals: 2, after: true }, BHD: { symbol: 'BD', decimals: 2 },
  XGC: { symbol: 'GC', decimals: 2, after: true }, XSC: { symbol: 'SC', decimals: 2, after: true }, XEC: { symbol: 'SC', decimals: 2, after: true },
  USDT: { symbol: 'USDT', decimals: 2, after: true }, BTC: { symbol: 'BTC', decimals: 6, after: true },
};
// RGS amounts have 6 decimal places. `precise` keeps sub-unit prizes visible (up to 6 decimals) instead of rounding them away.
export function formatMoney(units: number, currency: string, precise = false): string {
  const meta = CURRENCIES[currency] ?? { symbol: currency, decimals: 2, after: true };
  const sign = units < 0 ? '-' : '';
  const text = (Math.abs(units) / 1_000_000).toLocaleString('en-US', { minimumFractionDigits: meta.decimals, maximumFractionDigits: precise ? Math.max(meta.decimals, 6) : meta.decimals });
  return meta.after ? `${sign}${text} ${meta.symbol}` : `${sign}${meta.symbol}${text}`;
}
export function betLimits(config: Configuration, mode = MODE) {
  const max = Math.min(config.maxBet, config.gameModes?.[mode]?.maxBet ?? config.maxBet);
  const min = Math.ceil(config.minBet / config.stepBet) * config.stepBet;
  if (min > max) throw new Error('No play amounts are available.');
  if (config.gameModes && (!config.gameModes[mode] || config.gameModes[mode].costMultiplier !== costOf(mode))) throw new Error('This mode is not published at its expected cost.');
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
