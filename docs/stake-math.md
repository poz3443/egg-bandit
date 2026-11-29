# Collect Heist math

Version: `egg-bandit-heist-v1`. It replaces the earlier pick-a-target versions (`egg-bandit-target-v2`/`v3`), which Engine's review rejected as a "Simple Burst" game. Do not mix these files with an earlier version or overwrite an already published version.

## How a round works

Each round is a heist. The bandit grabs eggs into his sack one at a time until the dinosaur's snot bubble pops. When it pops, the bandit escapes with the sack and the round pays **the sum of the egg values × the sack multiplier**. If the bubble pops before the first egg, the round pays 0×. There are no player decisions during a round: no cash-out, gamble, continuation or autoplay. Every round is independent.

| Egg | Effect |
| --- | --- |
| Normal | Adds 0.1×, 0.2×, 0.3×, 0.5× or 1× |
| Blue | Adds 0.5×, 1×, 2× or 5× |
| Multiplier | Adds +1, +2 or +3 to the sack multiplier (starts at ×1) |
| Golden | Adds 0.5×; 3 in one base heist start Free Heists; during Free Heists each adds one heist |

**Free Heists**: 8 heists at night. The sack multiplier is sticky: it starts at ×1 and keeps every multiplier egg until Free Heists end. Each heist pays its sack × the sticky multiplier. Golden eggs add heists, up to 20. A round ends as soon as its total reaches the **5,000× win cap**.

All values are multiples of the play amount. All payouts are multiples of 0.1×, as Studio requires.

## Modes

| Mode | Cost | RTP | Wins | Max win | Free Heists |
| --- | --- | --- | --- | --- | --- |
| `base` | 1× | 96.50% | about 1 in 3.15 rounds | 5,000×, about 1 in 2,500,000 | about 1 in 290 rounds, about 35% of RTP |
| `bonus` | 100× | 96.50% | every round | 5,000×, 1 in 25,000 | starts directly (confirmed bonus buy) |

Free Heists started from the button win at least their 100× about 35% of the time; the median is about 77×. The prize table shows the base mode's chance of each win size. A unit test checks the table, the hit rate and the Free Heists rate against the generated library.

## Event books

`src/stake/events.ts` defines the events in each book: `grab` (egg, value, multiplier add, running sack and multiplier, heist count during Free Heists), `wake` (heist win and running total), `cap` (win cap reached), `bonus` (Free Heists start), `heist` (next free heist and its sticky multiplier) and `finalWin`. `readEvents(state, mode)` replays a round and rejects anything that does not add up: unknown egg values, wrong running totals, grabs after the dino woke, Free Heists without 3 golden eggs, extra heists, wins past the cap or a final win that differs from the heists. The client runs it on every RGS result before animating or settling, and on every replay.

## Library and weights

`src/stake/math/generate.ts` simulates rounds with a reproducible SHA-256-seeded generator (120,000 base and 15,000 bonus rounds) and merges identical rounds into weighted books. The published weights, not the simulation probabilities, decide live outcomes:

- **Base**: extra weight on the 0× outcome brings the natural RTP down to exactly 96.5% while keeping the shape of the win distribution.
- **Bonus**: an exponential tilt over the payouts brings it to exactly 96.5%.
- **Rare wins**: separate groups of legal rounds make sure every win size up to the cap is reachable: the 5,000× max win (base 1 in 2,500,000; bonus 1 in 25,000) and big wins below it (base 1,000×–4,999.9× at 1 in 500,000; bonus 2,000×–4,999.9× at 1 in 10,000).

Every generated book passes `readEvents`. The RTP of both modes is 96.5% to within one part in a billion.

## Stake Studio limits and risk checks

`studioIssues()` and `riskChecks()` in `src/stake/math/validate.ts` apply Studio's rules (the math SDK's [`utils/rgs_verification.py`](https://github.com/StakeEngine/math-sdk/blob/main/utils/rgs_verification.py)), and `npm run build:stake` fails on any submission issue:

| Limit | Studio rule | This version |
| --- | --- | --- |
| RTP of every mode | 96.00%–96.70% | exactly 96.50% for both modes |
| Payout values | Multiples of 0.1× | all payouts |
| Standard deviation of a 1×-cost mode | At least 0.60 | base 9.2 |
| Top win / mode cost | At most 1,000,000× / 50,000× | 5,000× / 100× |
| Risk checks (warnings) | Volatility, tail RTP, worst 0.1%, big-win frequency | all six pass for both modes |

Reviewer guidance is also met: about 32% of base rounds win (guidance: at least 1 in 20), 68% pay nothing (guidance: under 90%), win sizes have no gaps up to the cap, and the max win is far more frequent than 1 in 10,000,000.

## Publication

`npm run build:stake` writes `index.json` plus one books file and one lookup table per mode (5 files), validates every mode independently and hashes the package into `release/stake/manifest.json`. `reports/stake-math.json` records each mode's distribution, standard deviation, chances and example event IDs for replays. Upload all math files together with the frontend from the same build.

The local development RGS (`npm run dev`) samples these same libraries, debits the mode's cost and settles once.
