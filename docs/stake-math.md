# Preselected auto cash-out math

Version: `egg-bandit-target-v3`. Each target is a separate published RGS mode at a 1× cost. The player chooses a target before Play; that choice is part of the play request and cannot change during the round. The default is 2× (`target_200`).

## Targets and outcomes

Supported targets: **1.5×, 2×, 3×, 5×, 10×, 20×, 50×, 100×, 250×, 1,000× and 10,000×**.

Mode names encode the target in hundredths: `target_150` is 1.5×; `target_1000` is 10×. Each mode has exactly two possible final payouts: zero or its selected target. Payout is the total return, including the original play amount. For example, a $1 play at 2× returns either $0 or $2.

For a target `H` in hundredths and integer scale `W = 1,000,000`:

```text
winning weight = 96.5 × W
losing weight  = (H − 96.5) × W
total weight   = H × W
P(win)         = 96.5 / H
RTP            = P(win) × (H / 100) = 0.965
```

Thus 2× wins with probability 48.25%, 5× with 19.3%, and 10× with 9.65%. The 10,000× target wins with probability 0.00965% (about 1 in 10,363 rounds at that target). Target probabilities are separate choices, not probabilities to sum across one round. The prize table shows win and bust probabilities for each choice. The generated `reports/stake-math.json` includes each mode’s exact weight total, distribution, standard deviation, replay examples and hashes.

The validator uses BigInt arithmetic, not simulation estimates. API prizes use integer millionths and truncate fractions smaller than one API unit. Bet increments divisible by 100 produce exact awards for all published targets.

## Stake Studio upload limits

Stake Engine Studio refuses math that breaks any of its submission limits. The official math SDK reproduces them in [`utils/rgs_verification.py`](https://github.com/StakeEngine/math-sdk/blob/main/utils/rgs_verification.py), and `studioIssues()` in `src/stake/math/validate.ts` applies the same rules during `npm run build:stake`:

| Limit | Studio rule | This version |
| --- | --- | --- |
| RTP of every mode | 96.00%–96.70%, rounded to 4 decimals | exactly 96.50% |
| Payout values | Multiples of 10 hundredths (0.1× steps) | 0 or the target; every target is a 0.1× step |
| Standard deviation of each 1×-cost mode | At least 0.60 | 0.72 (1.5×) up to 98.2 (10,000×) |
| Top win / mode cost | At most 1,000,000× / 50,000× | 10,000× / 1× |

Version v2 failed three of these: 97% RTP, a 1.05× payout that is not a 0.1× step, and standard deviations of 0.28, 0.36 and 0.47 for the 1.05×, 1.1× and 1.2× targets. At 96.5% RTP a zero-or-target mode reaches the 0.60 floor only from about 1.34×, so 1.5× is the lowest target.

Studio's risk checks are warnings, not rejections. Targets from 50× up return more than 0.9 of their RTP from wins of 40× or more, and the 10,000× target exceeds the standard deviation 60 and 10,000× tail measures. By the SDK's formula those two failed categories still allow the highest ($1,000) maximum base bet template.

The approval page's reviewer guidance is applied by people, not upload checks. It asks for a non-zero win at least once in 20 rounds and warns that 90% non-paying rounds may be grounds for rejection. Every target from 10× up is below that because each mode pays only 0 or its target. Explain this to reviewers as the selected-target mechanic, or remove those targets if they object.

## Event books

Each mode has 2,048 zero-prize animation variants and 256 winning variants: 2,304 books per mode and 25,344 across 11 modes. Each outcome’s integer mass is spread across its variants with weights differing by at most one. IDs start at 1 within each mode. Example event 1 is a loss; 2049 is a win, for every target mode.

The versioned SHA-256 generator makes reproducible animation variants. It does not select live outcomes. The RGS samples the weighted library of the selected mode. The local simulator uses cryptographic sampling from those same weights and books.

Winning sequences reach the selected multiplier exactly on their final catch, then escape automatically. Losing sequences fail before banking the target. All intermediate caught multipliers are strictly below the target. A failed egg may have offered a boost through the target, but it never enters the basket. Egg ranges remain normal ×1.05–×1.14, blue ×1.22–×1.60 and golden ×1.90–×4.00.

`readEvents(state, target)` verifies the entire sequence before presentation or settlement: legal classes, boosts, continuity, final placement, no continuation after a failed catch or reached target, and a final payout of either zero or the target. The client also verifies the returned mode and wallet payout. A UI-only target cannot replace or alter an RGS result.

## Publication and versions

`npm run build:stake` writes an index plus one compressed book file and lookup CSV per target, independently validates every mode, and hashes the package. Upload all 23 math files together with the matching frontend. Every mode has a 1× cost. Do not mix these files with the previous `egg-bandit-target-v2` (97%, 14 targets) or `egg-bandit-auto-v1` base-mode distributions, or overwrite an already published version.

Old local active `base` rounds can still be finished, and old `base` replays can still be viewed using their saved events. A local round left unfinished at a removed v2 target (1.05×, 1.1× or 1.2×) cannot be resumed; delete `data/` to reset the local simulator. New plays only use target modes. Resume and replay take their target from the recorded round mode, never from the player’s current preference.

This proves the local outcome contract and RTP, not platform approval. The [official RGS flow](https://stake-engine.com/docs/rgs) selects published modes before playback. The [approval rules](https://github.com/engineio/docs/blob/main/src/routes/docs/approval/%2Bpage.svx) prohibit early cash-out and require independent rounds. Using a locked target as a pre-play mode is our implementation of those constraints; mode selection, hit rates, volatility and the complete package still require Engine review.
