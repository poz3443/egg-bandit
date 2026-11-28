# Egg Bandit

Egg Bandit includes the original interactive game and a separate Stake Engine version using the same canvas artwork, animations, fonts and synthesized audio. The Stake version lets the player choose an auto cash-out multiplier before Play. The RGS then selects the complete win/bust result for that target before animation starts.

In the Stake game, choose **Auto cash-out at** (2× by default), then press **Play** once. Reaching your chosen target automatically returns exactly that multiplier; getting caught first returns 0×. The target and play amount lock until settlement, including after a reload. The button shows **Playing → Collecting → Finishing**. There are 11 published target choices from 1.5× to 10,000×, each at a 1× cost and 96.5% theoretical RTP. Arbitrary typed targets are not offered because each available target has its own published RGS mode and math files.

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

This type-checks the code, generates the math and validates it independently, including Stake Studio's upload limits (RTP 96.0–96.7%, 0.1× payout steps, standard deviation of at least 0.6 per 1× mode). It then builds the static frontend, checks that demo/server code is absent from the upload, and writes SHA-256 hashes.

| Output | Purpose |
| --- | --- |
| `release/stake/frontend/` | Upload its contents as frontend assets; `index.html` is at the root |
| `release/stake/math/` | Upload `index.json`, compressed books and weighted lookup CSV |
| `release/stake/manifest.json` | File sizes, SHA-256 hashes and validation result |
| `reports/stake-math.json` | Exact distribution, RTP and example replay event IDs |

The uploaded frontend connects directly to the launch-provided Stake RGS. The Node server is **not** deployed to Stake. `npm run preview:stake` serves the production frontend on port 4173, but requires valid Stake launch parameters; use `npm run dev` and `/stake/` for local demo play.

Implemented: authentication, operator amounts/currency, one active round, event checkpoints, resume, settlement, unauthenticated replay, social wording, jurisdiction controls, local assets and rules/prize table. Math version `egg-bandit-target-v3`: **11 target modes** at 1× cost, exact weighted **96.5% RTP per target**, up to **10,000×**, and **25,344** event books.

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
