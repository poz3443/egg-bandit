import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { createApp } from './app.js';

process.umask(0o077);
const app = await createApp({
  database: process.env.DATABASE_PATH,
  origin: process.env.PUBLIC_ORIGIN?.trim() || undefined,
  secureCookie: process.env.SECURE_COOKIE === '1',
  stakeDemo: process.env.STAKE_DEMO === '1',
  staticRoot: existsSync('dist/index.html') ? resolve('dist') : undefined,
});
await app.listen({ host: process.env.HOST ?? '127.0.0.1', port: Number(process.env.PORT ?? 3001) });
console.log(`Egg Bandit demo server listening on port ${process.env.PORT ?? 3001}`);
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => { void app.close(); });
