import { readFileSync } from 'node:fs';

const { engines } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const minimum = engines.node.replace(/^>=/, '').split('.').map(Number);
const current = process.versions.node.split('.').map(Number);
const difference = current.findIndex((value, index) => value !== minimum[index]);
if (difference !== -1 && current[difference] < minimum[difference]) {
  console.error(`Egg Bandit requires Node.js ${engines.node}; this terminal is using ${process.version}.`);
  console.error('The API needs the built-in node:sqlite module. Switch Node versions before starting the game.');
  console.error('Run: nvm use 22');
  console.error('Then: npm run dev');
  process.exit(1);
}
