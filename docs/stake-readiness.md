# Stake Engine submission guide

Updated on 2026-11-29 for the Collect Heist redesign that answers Engine's review feedback. It is a locally validated submission candidate, not a claim of platform approval.

## Ruleset

Press Play and the bandit grabs eggs into his sack until the dinosaur wakes; he escapes with the sack, and the round pays the egg values added up × the sack multiplier. 3 golden eggs in one heist start 8 Free Heists at night with a sticky multiplier, and each golden egg during them adds a heist. Free Heists can also be started directly for 100× the play amount, after a confirmation that shows the total. Both modes return 96.5% theoretical RTP with a 5,000× maximum win. The [math specification](stake-math.md) has the details.

The RGS chooses the whole round from the published books before any animation; the frontend only animates it. There are no in-round decisions, gambles, continuations, jackpots or autoplay.

## Engine review feedback and what changed

| Feedback | Change |
| --- | --- |
| "Simple Burst games do not perform well … players expect deeper, more engaging experiences" | New mechanic: a collect heist with four egg types, a sack multiplier, a golden-egg trigger, Free Heists with a sticky multiplier and retriggers, and a confirmed 100× Free Heists mode. Wins in about 1 of 3 rounds, with many win sizes up to 5,000×. |
| Generic art, standard fonts, emoji icons, gradient fills | A custom "sticker" UI that matches the cartoon art: thick ink outlines, flat colours and hard shadows. Lilita One and Fredoka only (Roboto removed). Custom SVG icons replace text symbols such as ✕ and ☰. No "$" artwork: the sack, coins and star-struck eyes are drawn as eggs and stars. |
| Janky or missing animation; character keyframes need easing, crossfades and secondary motion | A Stake-only fork of the renderer (`src/stake/client/scene.js`): poses crossfade over about 190 ms; grabs have an anticipation wind-up and an overshooting reach; spring-driven sack sway and hair/bone follow-through; breathing; squash and stretch on hops. New key moments: value pop-ups on every catch, the wake-and-escape with the dino's roar, a celebration loop that scales with the win tier, confetti, a night sky for Free Heists, and win-tier overlays with count-up. |
| Mismatched visual elements | One visual language across the HUD, bet bar, windows and overlays. The scene, HUD and controls share the same ink outline, palette and fonts. |
| Bet bar unclear, generic, un-styled components | A redesigned bet bar: − / play amount / + with an amount picker (no native dropdowns), a large Play button with clear states, a Free Heists button that shows its total, a speed (lightning) toggle and a last-win readout. Dedicated layouts for desktop, phones, short landscape and the 400×225 popout. |

The original interactive game at the root URL keeps its untouched renderer, audio and styles.

## Generate and upload

1. Run `npm install`, `npm test`, `npm run build:stake`, then `npm run test:e2e` (install Playwright Chromium once).
2. Upload the **contents** of `release/stake/frontend/` as frontend assets; `index.html` is at the root, with `assets/` and `licenses/` beside it.
3. Upload all 5 files from `release/stake/math/` together: `index.json`, `books_base.jsonl.zst`, `lookUpTable_base_0.csv`, `books_bonus.jsonl.zst` and `lookUpTable_bonus_0.csv`. The `base` mode costs 1× and `bonus` costs 100×; Studio's math page should list no submission issues and all risk checks passing.
4. Retain `release/stake/manifest.json` and `reports/stake-math.json` with the submitted version, and always upload frontend and math from the same build.
5. Test through the Studio launcher, including social mode, Free Heists and replay.

Only the static frontend and math files are uploaded. Do not upload the repository root, SQLite files, `.env`, Node backend, reports or `node_modules`.

## Launch and replay

The production launch is supplied by the platform: `?sessionID=<session>&rgs_url=<host>&lang=en`. The host usually has no scheme; an `https://` prefix, trailing slash or port is also accepted, and the client always uses HTTPS. Missing or invalid credentials stop the game instead of creating demo credits.

A public replay needs no session: `?replay=true&game=<game>&version=<math-version>&mode=base&event=<id>&rgs_url=<host>&amount=1000000&currency=USD`. It loads automatically; Play Replay starts it and Play Again repeats it. Play amount and balance controls are hidden. A Free Heists replay shows the real total, e.g. "Free Heists · €1.00 × 100 = €100.00".

| Example | Mode | Event ID | Total win |
| --- | --- | ---: | ---: |
| Loss | `base` | 1 | 0× |
| Small win | `base` | 2 | under 5× |
| Big win (10×+) | `base` | 10 | see report |
| Max win | `base` | 14239 | 5,000× |
| Free Heists | `bonus` | 193 | see report |
| Free Heists big win | `bonus` | 9079 | 1,000×+ |
| Free Heists max win | `bonus` | 15001 | 5,000× |

These IDs belong to math version `egg-bandit-heist-v1`; `reports/stake-math.json` from the same build is authoritative.

## Engine self-check

The 2026-11-28 review against Engine's self-check prompt (`https://studio.engine.io/docs-content/prompt.md`) and its fixes still apply to the redesign: Engine's currency formats, replay currencies of 3–5 letters, Space acting like Play after other controls were clicked, a full controls guide, the 400×225 popout layout, `rgs_url` with a scheme, the "Balance too low" path and no "$" in social play. The redesign was re-run through the same harness at 1024×576, 400×225, 800×450 and 425×812 (touch). Every control was visible, nothing scrolled, and rounds of both modes played and settled.

Still for a person: [217] confirm the caveman does not read as a child; [253] confirm the game is distinct from existing titles; final visual checks at the four sizes.

## Live RGS reply format

The client reads replies as Engine's [API reference](https://github.com/engineio/docs/tree/main/src/routes/docs/api) documents them: authenticate `round` may be `null`, missing, empty or the last completed round (only `active: true` resumes); play replies may carry only `payoutMultiplier`, `costMultiplier` and `state` (a round with a payout stays open until end-round); `jurisdiction`, `betLevels`, `defaultBetLevel` and `gameModes` may be missing or `null`. An unreadable reply names its endpoint and field on screen.

## Implemented checks

- The browser consumes RGS outcomes; it never generates or chooses a result. Every round and replay is validated by `readEvents` against the mode it was played in.
- Active rounds block new plays; the next animation index is checkpointed through `/bet/event`; reload offers Resume with the round's own amount and mode, with no second debit. Winning rounds settle once through `/wallet/end-round`; 0× rounds skip it. An ambiguous request stops play until re-authentication.
- Free Heists (100× cost) never starts from one press: a confirmation shows the total and the play amount; Space never starts it; it is hidden when the jurisdiction disables buy features or the mode is not published. The balance check uses the mode's real cost.
- Amounts display in Engine's format for each currency; small prizes keep up to six decimals; all operator bet levels are available.
- The rules describe every egg, the sack multiplier, Free Heists, retriggers, both modes' RTP and maximum win, the chance of each win size, every control, and Engine's general disclaimer word for word.
- All player-facing text uses social-safe wording in every mode ("play amount", "prize table", "Free Heists"); XGC/XSC/XEC show GC/SC/SC, and no "$" appears in text or artwork.
- Sound (speaker button and settings), music, screen shake and speed controls; turbo, super-turbo and Space restrictions are respected; session time and net position display when requested; RTP is always visible. There is no autoplay, slam-stop or fullscreen control.
- Fonts and the icon are bundled; artwork and audio are generated in code. No external requests.

## Complete in the Engine account

Upload the new math (5 files) and frontend, check Studio's math page, and test both modes through the Studio launcher: authentication, checkpoints, settlement, reload after a lost play or settlement response, replays of both modes, operator bet ranges, currencies and jurisdiction flags. Then complete the game tile (the tile art from before still fits the theme), description and submission checklist.

Suggested description: "A sneaky caveman, a sleeping dinosaur and a nest full of eggs. Grab normal, blue, golden and multiplier eggs into the sack until the snot bubble pops, then escape with the loot. Three golden eggs start Free Heists under the stars, where the sack multiplier sticks and golden eggs add more heists. Wins up to 5,000×."

No upload, deployment or approval has been performed.
