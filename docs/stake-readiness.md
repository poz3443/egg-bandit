# Stake Engine submission guide

Updated on 2026-11-28 for Stake Studio's upload limits, using the official approval documentation source and the math SDK's upload checks. First written for preselected targets on 2026-11-09. This is an implemented, locally validated submission candidate, not a claim of platform approval.

## Ruleset

The player selects an auto cash-out multiplier before Play. The target and amount lock before the request. The RGS chooses a win or loss from that target’s published library, and the frontend animates the complete sequence. A successful round escapes exactly at the target and collects automatically; a failure returns zero before the target is banked. There are 11 target modes, each costing 1× and returning 96.5% theoretical RTP, with targets from 1.5× to 10,000×. The default is 2×.

Each target is a pre-play RGS mode, not an in-round decision. This is our interpretation of the documented stateless-round and no-early-cashout constraints, not a claim of platform approval. See the [official approval source](https://github.com/engineio/docs/blob/main/src/routes/docs/approval/%2Bpage.svx) and [RGS flow](https://stake-engine.com/docs/rgs). The original interactive game remains at the local root URL.

## Generate and upload

1. Run `npm install`, `npm test`, `npm run build:stake`, then `npm run test:e2e` (install Playwright Chromium once).
2. In your Engine team's game/version, upload the **contents** of `release/stake/frontend/` as frontend assets. The root entry is `index.html`; keep `assets/` and `licenses/` alongside it.
3. Upload all 23 files from `release/stake/math/` together: `index.json` plus `books_target_<hundredths>.jsonl.zst` and `lookUpTable_target_<hundredths>_0.csv` for every target. Their schema follows the [math file format](https://stake-engine.com/docs/math/math-file-format).
4. Configure/verify every `target_<hundredths>` mode at cost 1× and 96.5% RTP. Studio's math page should list no submission issues. The 10,000× maximum and probability distribution are documented in [the math specification](stake-math.md).
5. Retain `release/stake/manifest.json` and `reports/stake-math.json` with the submitted version. Match the frontend and math from the same build.
6. Test through the Studio launcher, including social mode and replay, then complete the account-specific review process.

Only the static frontend and math files are uploaded. Do not upload the repository root, SQLite files, `.env`, Node backend, reports, or `node_modules` as frontend assets.

## Launch and replay

The production launch is supplied by the platform:

```text
?sessionID=<session>&rgs_url=<host>&lang=en
```

The host usually has no scheme. An `https://` prefix, trailing slash or port is also accepted, and the client always uses HTTPS. It authenticates first and uses the returned currency, limits and levels. Missing or invalid credentials stop the game instead of creating demo credits. Never put real session tokens into source control.

A public replay needs no player session:

```text
?replay=true&game=<game-uuid>&version=<math-version>&mode=target_200&event=2049&rgs_url=<host>&amount=1000000&currency=USD&lang=en
```

Replay data loads automatically; Play Replay starts the animation and Play Again repeats it. Amount selectors and balance are hidden. Missing/invalid optional amount and currency use safe defaults; unsupported languages fall back to English. Unknown replay IDs show a readable error. See [replay requirements](https://stake-engine.com/docs/approval-guidelines/game-replay-requirements).

| Example | Mode | Event ID | Final multiplier |
| --- | --- | ---: | ---: |
| Loss at 2× target | `target_200` | 1 | 0× |
| Win at 2× target | `target_200` | 2049 | 2× |
| Win at 10× target | `target_1000` | 2049 | 10× |
| Win at maximum target | `target_1000000` | 2049 | 10,000× |

These IDs refer to this generated math version. The report generated with the upload is authoritative.

## Stake Studio limits

`npm run build:stake` fails if any mode breaks Studio's upload limits: RTP must be 96.0%–96.7%, payouts must use 0.1× steps, and every 1×-cost mode needs a standard deviation of at least 0.6. The release check also requires the trademark and copyright notice in the rules disclaimer. The [math specification](stake-math.md#stake-studio-upload-limits) has the values and the remaining reviewer-judgement items: hit rates for targets from 10× up, risk-check warnings and single-payout modes.

## Engine self-check

On 2026-11-28 the game was reviewed against Engine's self-check prompt (`https://studio.engine.io/docs-content/prompt.md`). The production upload ran in headless Chromium with a mock RGS serving the real math books, at 1024×576, 400×225, 800×450 and 425×812 (touch). The review found these problems, and all of them are fixed and covered by tests:

| Guideline | Problem | Fix |
| --- | --- | --- |
| [219] Currencies | JPY showed `¥10.00` and BTC `BTC 10.00` | Engine's currency table in `src/stake/money.ts` |
| [172] Replay parameters | 4–5 letter currencies such as USDT fell back to USD | Replay accepts 3–5 letter codes |
| [228] Space bar | After clicking −, + or the target menu, Space pressed that control instead of Play | Space always acts like Play outside windows |
| [235] Controls guide | Quick amounts, ?, Prize table, recent rounds and Play states were not explained | Controls table in How to play |
| [195] / [243] Popout S | At 400×225 the scene was 17px tall | Compact layout below 300px height: scene 108px |
| [181] Launch | `rgs_url` with `https://` was rejected | Scheme, trailing slash and port accepted; HTTPS only |
| [222] Low balance | Space with too little balance locked the game | “Balance too low” on Play; Space explains instead |
| [78] Social “$” | Loot sack, coins and win eyes drew “$” | No “$” artwork in social play |

Still for a person: [217] confirm the caveman does not read as a child; [253] the pick-a-multiplier mechanic resembles Limbo, so be ready to explain it; final visual checks at the four sizes, including `CA$`, `MX$` and `USDT` amounts.

## Live RGS reply format

The first Studio launch stopped at “The game response could not be read”: the live `/wallet/authenticate` reply differed from what the client required. The client now reads replies as Engine's [API reference](https://github.com/engineio/docs/tree/main/src/routes/docs/api) documents them:

- `round` in authenticate may be `null`, missing, empty or the last completed round. Only a round with `active: true` is resumed.
- Play replies may carry only `payoutMultiplier`, `costMultiplier` and `state`. A round with a payout stays open until end-round, and a 0× round is already closed.
- `config.jurisdiction` (documented as unused), `betLevels`, `defaultBetLevel` and `gameModes` may be missing or `null`; `betModes` and `meta` are ignored.

If a reply still cannot be read, the error names the endpoint and field, e.g. “The game server's /wallet/authenticate reply could not be read (config.stepBet)”.

## Implemented checks

- The browser consumes RGS outcomes; it does not generate or choose a paid result.
- Active rounds block new plays. The next animation index is checkpointed through `/bet/event`. Reload authenticates and offers Resume, with no second play/debit.
- Winning active rounds settle once through `/wallet/end-round`; already closed losing rounds do not call settlement. An ambiguous request stops play until re-authentication.
- Amounts use integer millionths and display in Engine's format for each currency: symbol, decimals and placement (JPY `¥10`, BTC `10.000000 BTC`, USDT `10.00 USDT`). Unlisted codes show the code after the amount. Small prizes remain visible at up to six decimals. All operator levels are available, and mode/global limits and steps are checked.
- The rules disclaimer covers every point on the [disclaimer page](https://github.com/engineio/docs/blob/main/src/routes/docs/approval/disclaimer/%2Bpage.svx), including the trademark and copyright notice “TM and © 2026 Egg Bandit. All rights reserved.” Replace “Egg Bandit” in `stake/index.html` with your studio or company name if you prefer. Do not name Stake there: social mode forbids that word.
- Rules describe preselected target play, provisional egg multipliers, per-target win/bust probabilities and maximum prize, RTP, button functions and the required operational disclaimer. The target is checked against the returned mode/events and restored during resume and replay.
- Sound/music/shake controls and keyboard play are provided. Space does what Play does even after another control was clicked, and nothing while a window is open. A play the balance cannot cover is never sent; Play shows “Balance too low”. Turbo and Space restrictions are respected. Requested session duration/net position are visible on the main screen; RTP is always visible. There is no autoplay, buy feature, slam-stop or fullscreen control to enable against a restriction.
- English social wording is used for social launches, including “Auto collect at”, replay and errors. XGC, XSC and XEC display GC, SC and SC without dollar signs, and the scene hides its “$” loot artwork in social play.
- Fonts and the icon are bundled with the frontend; the scene/audio are generated by the original code. Assets use relative paths suitable for a hosted version directory.

The controls and rules follow the [frontend requirements](https://stake-engine.com/docs/approval-guidelines/front-end-communication), [general disclaimer guidance](https://stake-engine.com/docs/approval-guidelines/general-disclaimer), and [social wording requirements](https://stake-engine.com/docs/approval-guidelines/jurisdiction-requirements).

## Complete in the Engine account

Live credentials and portal access were not available during implementation. Verify acceptance of the preselected-target mechanic and all target modes, their hit rates/volatility, actual authentication, event/checkpoint responses, settlement, reload after both play and settlement response loss, live replay IDs, operator bet ranges/currencies, and jurisdiction configuration. The client's minimum-round-duration value is interpreted in seconds; confirm that against the account's supplied configuration.

Complete the portal's [submission checklist](https://stake-engine.com/docs/approval-guidelines/submission-checklist), game tile/promotional assets and description. The owner must confirm rights to the original artwork/audio and that the game is suitable for publication. Mobile Safari, broader device coverage, platform load and operator acceptance remain live-review work.

Suggested description: “A sneaky caveman, a sleeping dinosaur, and a nest full of trouble. Choose your escape multiplier, then watch the bandit collect normal, blue and golden eggs. Reach your target to collect automatically, or get caught on the way.”

No upload, deployment or approval has been performed.
