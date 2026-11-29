# Egg Bandit

Egg Bandit includes the original interactive game and a separate Stake Engine version, **Collect Heist**, built from the same cartoon world with its own polished renderer fork, sound cues and UI skin.

In the Stake game, press **Play**: the bandit grabs eggs into his sack until the dinosaur's snot bubble pops, then escapes and the round pays the egg values added up × the sack multiplier. 3 golden eggs in one heist start **Free Heists**: 8 heists at night with a sticky multiplier, where every golden egg adds a heist. The **Free Heists** button starts them directly for 100× the play amount after a confirmation. Both modes return 96.5% theoretical RTP with a 5,000× maximum win; about 1 in 3 normal rounds wins.

## Test locally

Use Node **22.15 or newer** (the project was tested with 22.23.2):

```sh
cd ~/Documents/games/egg-bandit
nvm use
node --version # Must be v22.15.0 or newer
npm install
npm run dev
```

Open **http://localhost:5173/stake/** for the Stake version with local demo credits. Open **http://localhost:5173/** for the original continue/cashout game. Keep the terminal running. Do not open the HTML file directly.

Development starts Vite on port 5173 and the API on port 3001. No account, session token, or `.env` file is needed locally. Vite preserves the browser's Host header, fixing the previous origin error. If you previously set `PUBLIC_ORIGIN`, unset it for local testing; restart the dev server after configuration changes.

The Stake preview uses a SQLite-backed RGS simulator and the same outcome library as the upload. Completed prizes and unfinished rounds survive a restart. It uses demo credits only.

If the API reports `No such built-in module: node:sqlite`, that terminal is running an older Node version. Stop the dev process with Ctrl+C, run `nvm use 22` in the same terminal, check `node --version`, then run `npm run dev` again. If Node 22 is not installed, run `nvm install 22` first. The `/api/session` and `/stake-local/session` connection errors clear once the API starts. Startup now checks the Node version before launching either server.

## Build for Stake Engine

```sh
npm run build:stake
```

This type-checks the code, generates the math and validates it independently, including Stake Studio's upload limits (RTP 96.0–96.7%, 0.1× payout steps, standard deviation of at least 0.6 per 1× mode) and its risk checks. It then builds the static frontend, checks that demo/server code is absent from the upload, and writes SHA-256 hashes.

| Output | Purpose |
| --- | --- |
| `release/stake/frontend/` | Upload its contents as frontend assets; `index.html` is at the root |
| `release/stake/math/` | Upload `index.json`, compressed books and weighted lookup CSV |
| `release/stake/manifest.json` | File sizes, SHA-256 hashes and validation result |
| `reports/stake-math.json` | Exact distribution, RTP and example replay event IDs |

The uploaded frontend connects directly to the launch-provided Stake RGS. The Node server is **not** deployed to Stake. `npm run preview:stake` serves the production frontend on port 4173, but requires valid Stake launch parameters; use `npm run dev` and `/stake/` for local demo play.

Implemented: authentication, operator amounts/currency, one active round, event checkpoints, resume, settlement, unauthenticated replay, a confirmed Free Heists mode, social wording, jurisdiction controls, local assets and rules/prize table. Math version `egg-bandit-heist-v1`: **2 modes** (`base` 1×, `bonus` 100×), exact weighted **96.5% RTP each**, up to **5,000×**, and **29,322** event books in 5 math files.

See [submission guide](docs/stake-readiness.md), [math specification](docs/stake-math.md), [architecture](docs/architecture.md) and [validation](docs/validation.md). The files are locally validated; live RGS testing, portal checks, art ownership review and platform approval still require your Engine account.

## Verify changes

```sh
npm test
npm run build
npm run build:stake
npx playwright install chromium
npm run test:e2e
```

For the system Chromium installation, use `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:e2e`. Build the Stake package before the browser suite because it also tests the actual upload files.

`npm run build && npm start` serves the original standalone demo on port 3001. Configure environment variables as shown in `.env.example`. To load a `.env` file explicitly, run `node --env-file=.env build/server/main.js`. The local Stake simulator is disabled by default outside the development entry point.

## Source layout

| Path | Responsibility |
| --- | --- |
| `egg-bandit.html` | Untouched original prototype |
| `src/client/`, `src/shared/` | Original game's TypeScript director, contracts and math; preserved JS visuals |
| `src/server/` | Original demo API and SQLite storage; development RGS simulator |
| `stake/index.html`, `src/stake/client/` | Stake controls and event playback using the original scene |
| `src/stake/rgs.ts`, `replay.ts`, `money.ts`, `events.ts` | Validated RGS/replay transport, integer amounts and event contracts |
| `src/stake/math/`, `scripts/stake/` | Deterministic outcome generation and exact validation |
| `tests/` | Original-game regression, Stake math/API and browser coverage |

The original interactive math is preserved separately. The Stake version uses a separate win/bust distribution for each preselected target; mid-round cash-out decisions are unavailable. Font licenses are bundled in `public/licenses/`. No deployment or upload is performed by the build commands.
