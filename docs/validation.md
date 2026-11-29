# Validation

Local validation does not establish platform approval.

## Collect Heist redesign

Validated on 2026-11-29 after the redesign that answers Engine's review feedback ("Simple Burst", art, animation and bet bar).

- `npm test`: **22 passing tests**:
  - both modes regenerate reproducibly at exactly 96.5% RTP, with a reachable 5,000× and no gaps in win sizes;
  - every Studio limit and all six risk checks pass;
  - the prize table, hit rate, Free Heists rate and bonus-return chance match the library;
  - tampered rounds of every kind are rejected;
  - the local RGS debits Free Heists at 100×;
  - Engine's documented replies are read.
- `npm run build:stake` and `npm run build` pass. Upload: 5 math files and 21 frontend files.
- Browser suite: **29 passing scenarios** (8 original, 21 Stake):
  - exact prizes and single settlement for a loss, a small win, a big win, a Free Heists trigger and the max win;
  - the Free Heists confirmation (Cancel sends nothing; Space never starts it);
  - a wrong-mode result is rejected;
  - checkpoints, and resume with the round's amount;
  - replays of both modes, including a Free Heists replay showing the real total;
  - social wording with jurisdiction flags (buy feature, turbo and Space disabled);
  - the production bundle, lost play and settlement responses, and minimum round duration;
  - the Space bar, low balance, the 400×225 popout and no "$" drawn in social play.
- The review harness played the production upload against a mock RGS serving the real books at 1024×576, 400×225, 800×450 and 425×812 (touch). Every control was visible, nothing scrolled, and rounds of both modes settled with the expected prizes.
- Pacing: typical Free Heists rounds take about 65–77 s at normal speed (95% within about 2 min); the rare max-win rounds take about 2.5–3 min. Turbo cuts these to roughly a third.

## Engine self-check fixes (pick-a-target version)

Validated on 2026-11-28 after reviewing the game against Engine's self-check prompt (see the [submission guide](stake-readiness.md#engine-self-check)).

- `npm test`: **19 passing tests**. New assertions cover Engine's currency formats (JPY, BTC, USDT, XEC, symbol placement, negatives), `rgs_url` with a scheme, trailing slash or port, and USDT/BTC replay currencies.
- `npm run build:stake` and `npm run build` pass.
- Browser suite: **27 passing scenarios** (8 original, 19 Stake). The new ones cover Space after clicking another control, a play the balance cannot cover, the 400×225 popout layout, and no “$” drawn on the scene in social play.
- A separate review harness ran the production upload against a mock RGS serving the real books. Every main control was visible with no scrolling at 1024×576, 400×225, 800×450 and 425×812 (touch); the 400×225 scene grew from 17px to 108px tall. It also checked bet configuration from authenticate, resuming an open round at its own amount, no end-round after 0× rounds, invalid and scheme-prefixed `rgs_url`, replays at 400×225 in social mode, and nine currencies.

## Stake Studio limits update

Validated on 2026-11-28 using Node 22.23.5 and Chromium.

- `npm test`: **19 passing tests**. A new test checks that every target meets Studio's upload limits, and that the checker catches each one: the 96.0%–96.7% RTP window, 0.1× payout steps and the 0.6 minimum standard deviation.
- `npm run build:stake`: passes for **11 targets**, **25,344 books** and **23 math files** at exactly 96.5% RTP, math version `egg-bandit-target-v3`. The release check also confirms the copyright notice in the rules disclaimer.
- Browser suite: **23 passing scenarios** (8 original, 15 Stake). Scenarios that used 1.05× and 1.1× now use 1.5×.
- A separate script applying the math SDK's Studio rules to the generated files reported no submission issues.

## Preselected target update

Version v2 (97% RTP, 14 targets from 1.05×) was validated on 2026-11-09 using Node 22.23.2 and Chromium. It fails Studio's upload limits and was replaced by v3.

- `npm test`: **18 passing tests**, including every target’s exact 97% RTP, zero-or-target payouts, no catches beyond the target, target-specific operator limits, server mode selection, restart recovery and replay validation.
- `npm run build:stake`: TypeScript, deterministic generation and independent artifact checks pass for **14 targets**, **32,256 books** and **29 math files**. The generated manifest identifies the matching frontend and math version `egg-bandit-target-v2`.
- Stake browser suite: **15 passing scenarios** exercising the 2× default; selection of 1.05×, 3×, 10× and 10,000×; auto collection and busts; target lock against injected change events; mismatched-result rejection; saved target restoration despite changed preferences; replay; delayed settlement; production assets; social wording and jurisdiction flags. The final frontend rebuild also passed the three local-preview, replay and production-upload scenarios, with layout checks at 390×844, 480×320 and 1440×900.
- The target selector supports the 14 published modes. Arbitrary typed multipliers are not implemented. Live platform acceptance of the mechanic and its target distributions remains unverified.

The following records describe the earlier automatic-heist version and the original interactive game, validated on 2026-11-08.

## Earlier automated checks

- `npm test`: **18 passing tests**. Original math/rendering regression, server validation and persistence, RGS transport, replay, every published outcome, exact weighted RTP, amount precision, and the local RGS simulator.
- `npm run build`: original static frontend and compiled TypeScript Node backend passed.
- `npm run build:stake`: strict TypeScript, reproducible math generation, static upload build and artifact validation passed. Includes **5,632** books, **97% exact weighted RTP**, **10,000×** maximum prize, matching positive weights/payouts, and a SHA-256 file manifest.
- Original browser suite: **8 passing scenarios** for both local hostnames, original play/reload, three viewport sizes, rejected Stake launches at the original entry point, and lost-response recovery.
- Stake browser suite: **11 passing scenarios** for local preview; 0×, 1.05× and 10,000× outcomes; precise small prizes and balances; lost-play-response resume without a second debit; public replay twice; mobile/social wording and jurisdiction controls; production assets hosted below a URL prefix; missing production credentials; plain replay 404; lost-settlement-response recovery without a second credit; and minimum round duration.
- Production frontend asset checks reject source maps, databases, TypeScript source, raw math books, remote fonts, original demo actions and local RGS fallback code. Relative asset loading was exercised in Chromium.
- The original `egg-bandit.html` remains unchanged. The renderer's only extension accepts alternate idle speech; its drawing code, original default speech, audio and base CSS are regression-checked.

The original and Stake suites cover **19 passing browser scenarios** in total. The final balance-precision change also passed targeted development and production-bundle checks. Run `npm run build:stake` before `npm run test:e2e` to include the production bundle tests.

The browser tests use mocked documented RGS responses for deterministic rare outcomes and the real local simulator for preview play. They do not call a live Stake wallet. CI installs Chromium; this workstation used `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium`.

## Issues found and fixed

The local origin failure came from Vite rewriting the Host header. Both API proxies now preserve Host, and tests exercise the default origin behavior without an override.

Chromium caught an unbound native `fetch` call in the RGS client. The default transport now calls `globalThis.fetch` in its proper context. Browser tests cover the actual production transport.

The small replay view initially retained an empty grid column from the original amount controls. Its grid now gives the available width to replay and result controls. Operator session metrics are displayed on the main screen, and the required operation disclaimer is included in the rules.

## External verification

Live authentication/settlement/checkpoints and replay, account-specific flags and portal checks, promotional asset review, mobile Safari, production load, and platform acceptance remain unverified. The submission guide lists those steps. No upload, deployment or approval has been performed.
