# Preselected auto cash-out math

Version: `egg-bandit-target-v2`. Each target is a separate published RGS mode at a 1× cost. The player chooses a target before Play; that choice is part of the play request and cannot change during the round. The default is 2× (`target_200`).

## Targets and outcomes

Supported targets: **1.05×, 1.1×, 1.2×, 1.5×, 2×, 3×, 5×, 10×, 20×, 50×, 100×, 250×, 1,000× and 10,000×**.

Mode names encode the target in hundredths: `target_150` is 1.5×; `target_1000` is 10×. Each mode has exactly two possible final payouts: zero or its selected target. Payout is the total return, including the original play amount. For example, a $1 play at 2× returns either $0 or $2.

For a target `H` in hundredths and integer scale `W = 1,000,000`:

```text
winning weight = 97 × W
losing weight  = (H − 97) × W
total weight   = H × W
P(win)         = 97 / H
RTP            = P(win) × (H / 100) = 0.97
```

Thus 2× wins with probability 48.5%, 5× with 19.4%, and 10× with 9.7%. The 10,000× target wins with probability 0.0097% (about 1 in 10,309 rounds at that target). Target probabilities are separate choices, not probabilities to sum across one round. The prize table shows win and bust probabilities for each choice. The generated `reports/stake-math.json` includes each mode’s exact weight total, distribution, standard deviation, replay examples and hashes.

The validator uses BigInt arithmetic, not simulation estimates. API prizes use integer millionths and truncate fractions smaller than one API unit. Bet increments divisible by 100 produce exact awards for all published targets.

## Event books

Each mode has 2,048 zero-prize animation variants and 256 winning variants: 2,304 books per mode and 32,256 across 14 modes. Each outcome’s integer mass is spread across its variants with weights differing by at most one. IDs start at 1 within each mode. Example event 1 is a loss; 2049 is a win, for every target mode.

The versioned SHA-256 generator makes reproducible animation variants. It does not select live outcomes. The RGS samples the weighted library of the selected mode. The local simulator uses cryptographic sampling from those same weights and books.

Winning sequences reach the selected multiplier exactly on their final catch, then escape automatically. Losing sequences fail before banking the target. All intermediate caught multipliers are strictly below the target. A failed egg may have offered a boost through the target, but it never enters the basket. Egg ranges remain normal ×1.05–×1.14, blue ×1.22–×1.60 and golden ×1.90–×4.00.

`readEvents(state, target)` verifies the entire sequence before presentation or settlement: legal classes, boosts, continuity, final placement, no continuation after a failed catch or reached target, and a final payout of either zero or the target. The client also verifies the returned mode and wallet payout. A UI-only target cannot replace or alter an RGS result.

## Publication and versions

`npm run build:stake` writes an index plus one compressed book file and lookup CSV per target, independently validates every mode, and hashes the package. Upload all 29 math files together with the matching frontend. Every mode has a 1× cost. Do not mix these files with the previous `egg-bandit-auto-v1` base-mode distribution or overwrite an already published version.

Old local active `base` rounds can still be finished, and old `base` replays can still be viewed using their saved events. New plays only use target modes. Resume and replay take their target from the recorded round mode, never from the player’s current preference.

This proves the local outcome contract and RTP, not platform approval. The [official RGS flow](https://stake-engine.com/docs/rgs) selects published modes before playback. The [approval rules](https://github.com/engineio/docs/blob/main/src/routes/docs/approval/%2Bpage.svx) prohibit early cash-out and require independent rounds. Using a locked target as a pre-play mode is our implementation of those constraints; mode selection, hit rates, volatility and the complete package still require Engine review.
