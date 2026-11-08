import { z } from 'zod';

export const eggClass = z.enum(['normal', 'blue', 'golden']);
export const phase = z.enum(['IDLE', 'REVEAL', 'CASHED_OUT', 'CRACKED']);
export const ticketSchema = z.object({ pairId: z.number().int(), serverHash: z.string(), clientSeed: z.string(), nonce: z.number().int() });
export const revealSchema = z.object({
  level: z.number().int(), cls: eggClass, delta: z.number(), fromMult: z.number(), toMult: z.number(),
  pSurvive: z.number(), isMaxWin: z.boolean(),
});
export const resultSchema = z.object({
  type: z.enum(['cashout', 'crack']), bet: z.number(), level: z.number().int(), multiplier: z.number(), payout: z.number(),
  crackedAt: z.number().nullable().optional(), forced: z.boolean().optional(), hatched: z.boolean().optional(),
  fair: ticketSchema.extend({ reveals: z.number().int(), debug: z.literal(false) }).optional(),
});
export const snapshotSchema = z.object({
  revision: z.number().int(), phase, balance: z.number(), bet: z.number(), level: z.number().int(), multiplier: z.number(),
  reveal: revealSchema.nullable(), stack: z.array(eggClass), lastResult: resultSchema.nullable(), history: z.array(resultSchema),
  stats: z.object({ rounds: z.number().int(), wagered: z.number(), returned: z.number() }),
  fairness: ticketSchema.extend({ retired: z.array(ticketSchema.extend({ serverSeed: z.string(), rounds: z.number().int() })) }),
});
export const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), bet: z.number().positive().finite() }).strict(),
  z.object({ type: z.literal('reveal') }).strict(),
  z.object({ type: z.literal('attempt') }).strict(),
  z.object({ type: z.literal('cashout') }).strict(),
  z.object({ type: z.literal('idle') }).strict(),
  z.object({ type: z.literal('reset') }).strict(),
  z.object({ type: z.literal('rotate'), clientSeed: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/) }).strict(),
]);
export const requestSchema = z.object({ requestId: z.uuid(), revision: z.number().int().nonnegative(), action: actionSchema }).strict();
export const responseSchema = z.object({ snapshot: snapshotSchema, attempt: revealSchema.extend({ success: z.boolean() }).optional() });
export type Ticket = z.infer<typeof ticketSchema>;
export type Reveal = z.infer<typeof revealSchema>;
export type Result = z.infer<typeof resultSchema>;
export type Snapshot = z.infer<typeof snapshotSchema>;
export type Action = z.infer<typeof actionSchema>;
export type ActionRequest = z.infer<typeof requestSchema>;
export type ActionResponse = z.infer<typeof responseSchema>;
