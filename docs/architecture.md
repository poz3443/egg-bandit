# Architecture

There are two entry points. `/` runs the original interactive game using the Node demo backend. `/stake/` in development, or the root of the Stake upload in production, runs the automatic-heist version. Both share the original canvas renderer and synthesized audio; the only renderer extension accepts alternate idle speech for social wording.

## Original interactive game

The browser renders the original canvas and audio. It sends actions, never outcomes or payout values. `src/shared/config.ts` contains the original probabilities, growth ranges and timings. A deterministic parity test compares it with `egg-bandit.html` over 10,000 offers.

`POST /api/session` creates or restores a demo session through an HttpOnly, SameSite cookie. It returns a validated public snapshot. `POST /api/action` accepts a UUID request ID, expected state revision and a strict action union: start, reveal, attempt, cashout, idle, reset or rotate. The server checks every transition and bet; only reset while idle can replenish demo credits. No debug force-result endpoint exists.

A round moves through:

```mermaid
stateDiagram-v2
    IDLE --> REVEAL: start / deduct bet
    REVEAL --> REVEAL: reveal offer / hide success
    REVEAL --> REVEAL: attempt successful / bank egg
    REVEAL --> CRACKED: attempt failed
    REVEAL --> CASHED_OUT: cashout or cap
    CRACKED --> IDLE: presentation finished
    CASHED_OUT --> IDLE: presentation finished
```

The server commits an attempt before revealing its result to the browser. The browser buffers the new snapshot while playing the existing flight animation, then applies it when that animation ends. Reloading resumes the saved offer or presents the completed result. A disconnected decision window resumes when the browser returns; server-side timing enforcement is not implemented. Timing never determines the RNG result.

Each round consumes the same HMAC-SHA256 float stream as the prototype: egg class, growth and catch roll. Only a retired seed is public. Seed rotation is allowed only while idle. SQLite contains private seeds and must never be shipped with frontend files or served as an asset. The application sets a restrictive umask and creates its data directory privately.

SQLite transactions atomically save the session and the response receipt. Repeating the same request ID and payload returns its original response; reusing an ID for another payload is rejected. Revision checks reject stale actions from another tab. API input is size-limited and validated, rate-limited, checked for cross-site origins, and returned with no-store caching. Request bodies, cookies, seeds and game events are not logged.

The service is for demo credits and a single database deployment. Cookie expiration is 30 days; server-side session/receipt cleanup, backups, restore procedures and database growth limits need an operational policy before prolonged public hosting. There is no real-money payment integration or financial audit ledger. Database files contain sensitive seed state even though balances are virtual.

## Stake Collect Heist

The production frontend connects directly to the HTTPS RGS host supplied in the launch URL. Stake owns authentication, wallet accounting and selection from the uploaded weighted books. No Node backend or client RNG determines a paid result. `src/stake/math/` generates the weighted book library for each mode (`base` and the 100× `bonus`); `src/stake/events.ts` replays and validates the returned heist sequence before presentation. The Stake frontend has its own renderer fork (`src/stake/client/scene.js`), sound fork (`sound.js`), presentation driver (`presentation.ts`) and stylesheet, so the original game's renderer, audio and CSS stay identical to the prototype.

```mermaid
sequenceDiagram
    participant Player
    participant Frontend
    participant RGS
    Frontend->>RGS: authenticate(sessionID)
    RGS-->>Frontend: balance, limits, optional active round
    Player->>Frontend: Play (or confirm Free Heists)
    Frontend->>RGS: play(amount, base | bonus)
    RGS-->>Frontend: balance and predetermined event sequence
    loop Each event
        Frontend->>Frontend: Animate original scene
        Frontend->>RGS: checkpoint next index (active rounds only)
    end
    opt Round remains active
        Frontend->>RGS: end-round
        RGS-->>Frontend: settled balance
    end
```

The client allows one wallet request at a time. An uncertain play or settlement response stops further plays until re-authentication; it never retries a possibly committed debit. Play sends the `base` mode; the Free Heists button sends `bonus` only after a confirmation showing the total. On reload, an active round produces a Resume control and restores its own amount and mode. The events before the checkpoint rebuild the sack, multiplier, golden-egg count, heist number and night sky; the remaining sequence plays and then settles. The checkpoint is presentation progress only and cannot change a payout. Losing rounds already closed by the RGS skip settlement.

Replay is a separate launch path using an unauthenticated GET to `/bet/replay/{game}/{version}/{mode}/{event}`. It uses the same event validator and animation player, hides wallet controls and cannot transition into betting. Production code contains no local-credit fallback. English is the fallback language, and all player-facing text uses social-safe wording.

During `npm run dev`, a SQLite-backed simulator provides `/stake-local/` endpoints. It samples exactly the generated library for the requested mode, debits the mode's cost, persists balances/active rounds/checkpoints transactionally and rejects a second settlement. The development server explicitly enables it; `npm start` does not. It is a development aid, not a production RGS or casino wallet.

`build:stake` emits only static frontend assets and math publication files. `check:stake` decompresses and validates all books, compares every payout to its lookup weight row, proves the exact distribution/RTP, checks frontend assets for demo/server leaks, and writes a file hash manifest. Publication and live RGS approval remain external steps.
