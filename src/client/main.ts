import '@fontsource/fredoka/500.css';
import '@fontsource/fredoka/600.css';
import '@fontsource/fredoka/700.css';
import '@fontsource/lilita-one/400.css';
import '@fontsource/roboto/400.css';
import '@fontsource/roboto/500.css';
import '@fontsource/roboto/700.css';
import '@fontsource/roboto/900.css';
import { ECONOMY, MATH, TIMINGS, EGG_CLASSES, dangerFromMult, type EggClass } from '../shared/config.js';
import type { Reveal, Result } from '../shared/contracts.js';
import { createRenderer, clamp, clamp01 } from './visuals/render.js';
import { createAudio } from './visuals/audio.js';
import { createUI } from './visuals/ui.js';
import { replayRound, sha256, utf8, toHex } from './visuals/verify.js';
import { GameClient } from './api.js';

const PHASES = { IDLE: 'IDLE', REVEAL: 'REVEAL', CASHED_OUT: 'CASHED_OUT', CRACKED: 'CRACKED' } as const;
const CLIENT_SEED_RE = /^[A-Za-z0-9_-]{1,32}$/;
interface View {
  phase: string; level: number; multiplier: number; dangerFrac: number; stack: EggClass[]; speed: number;
  reveal: { cls: EggClass; risk: number; at: number } | null;
  grab: { cls: EggClass; caught: boolean; at: number; windup: number; dur: number } | null;
  popAt: number; catchAt: number; catchDur: number; cashAt: number; cashDur: number;
  bustAt: number; bustDur: number; bustEgg: EggClass;
  enter: { at: number; dur: number; p0: number } | null; bandaged: boolean;
}
async function main() {
const game = new GameClient();
const primary = document.getElementById('primaryBtn') as HTMLButtonElement;
primary.disabled = true;
const params = new URLSearchParams(location.search);
try {
  if (params.has('sessionID') || params.has('rgs_url') || params.has('replay')) {
    throw new Error('This version is not available through Stake Engine.');
  }
  await game.connect();
} catch (error) {
  document.getElementById('primaryLabel')!.textContent = 'UNAVAILABLE';
  document.getElementById('primarySub')!.textContent = 'Reload to connect';
  document.getElementById('winBanner')!.classList.add('show');
  document.getElementById('bannerTitle')!.textContent = 'Cannot start game';
  document.getElementById('bannerSub')!.textContent = error instanceof Error ? error.message : 'Connection failed';
  return;
}
let blocked = false;
const fail = (error: unknown) => {
  blocked = true; inDecision = false;
  ui.setPrimary('busy', { bet: currentBet() }); ui.setBetEnabled(false);
  ui.showBanner('Reload to resume', error instanceof Error ? error.message : 'Connection interrupted', 'info');
};
const run = (fn: () => Promise<unknown>) => { if (!blocked && !game.locked) void fn().catch(fail); };
const fair = {
  current: () => game.state.fairness,
  randomClientSeed: () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join(''),
  revealedSeed: (id: number) => game.state.fairness.retired.find(p => p.pairId === id)?.serverSeed ?? null,
  hashOf: (seed: string) => toHex(sha256(utf8(seed))),
};

/* =============================================================================
 * MAIN  —  the director. Wires config + RNG + game logic + renderer + audio +
 * UI together and sequences every round around the reveal-before-risk loop:
 *
 *   IDLE → (BET) → REVEAL egg 1 → beat → grab → resolve
 *        → catch → REVEAL next egg  ← the decision window lives HERE
 *                    → (CASH OUT)  → getaway sprint
 *                    → (timer out) → grab → resolve → ...
 *        → bubble pops → ROAR → bandit blasted off → IDLE (he sneaks back in)
 *
 * The RNG for each egg is decided in gameState.revealNextEgg — the instant the
 * egg is REVEALED, before any animation. Win and loss grabs look identical
 * until the halfway beat, where the animation plays back the fixed result.
 * The renderer reads `view` (timestamps + snapshot) and never mutates the game.
 * ========================================================================== */

let betIndex = ECONOMY.DEFAULT_BET_INDEX;

const canvas = document.getElementById('scene');
const renderer = createRenderer(canvas);
const audio = createAudio();

// The visual snapshot the renderer reads every frame.
const view: View = {
  phase: 'IDLE', level: 0, multiplier: MATH.BASE_MULT, dangerFrac: 0, stack: [], speed: 0.5,
  reveal: null,        // { cls, risk, at }          the egg on offer
  grab: null,          // { cls, caught, at, windup, dur }
  popAt: -1,           // snot bubble popped (failed grab)
  catchAt: -1, catchDur: TIMINGS.catchPopMs,
  cashAt: -1, cashDur: TIMINGS.cashoutAnimMs,
  bustAt: -1, bustDur: TIMINGS.failAnimMs, bustEgg: 'normal',
  enter: null,         // { at, dur, p0 } bandit tiptoeing back in after a round
  bandaged: false,     // wears a plaster after getting busted, until his next clean getaway
};

let decisionUntil = 0, decisionDur = 1, inDecision = false;
let shakeOn = true;

// Speed: relaxed (1×) → fast (the default) → turbo. Grab animations keep a
// small floor so the comedy still reads in turbo.
const TURBO_LEVELS = [1, 0.5, 0.28];
let turboLevel = 1;
let speedMul = TURBO_LEVELS[turboLevel];
const scaled = (ms: number, floor = 0) => Math.max(ms * speedMul, floor);

const store = {
  get(k: string, d: string) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } },
};

function setTurbo(lvl: number) {
  turboLevel = ((lvl % 3) + 3) % 3;
  speedMul = TURBO_LEVELS[turboLevel];
  view.speed = speedMul;
  ui.setTurboLevel(turboLevel, TIMINGS.decisionWindowMs * speedMul);
  store.set('eb_turbo', String(turboLevel));
}

// ------------------------------- controller --------------------------------
const ui = createUI({
  onPrimary() {
    if (blocked || game.locked) return;
    // While HOLDING eggs (and no grab is in flight), the primary button is CASH OUT.
    if (game.state.phase === PHASES.REVEAL && game.state.level > 0) return run(cashOut);
    if (view.phase === 'IDLE') return run(startRound);
  },
  onCashOutKey() { if (game.state.phase === PHASES.REVEAL && game.state.level > 0) run(cashOut); },
  onBetStep(dir: number) {
    if (view.phase !== 'IDLE' || game.busy || blocked) return;
    audio.resume();
    const next = clamp(betIndex + dir, 0, ECONOMY.BET_STEPS.length - 1);
    if (ECONOMY.BET_STEPS[next] > game.state.balance && dir > 0) return;
    betIndex = next;
    audio.play('click');
    refreshStatic();
  },
  onSetBet(i: number) {
    if (game.busy || blocked || view.phase !== 'IDLE' || ECONOMY.BET_STEPS[i] > game.state.balance) return;
    audio.resume(); betIndex = i; audio.play('click'); refreshStatic();
  },
  onAutoCashChange(v: number | null) { game.setAutoCashOut(v); },
  onToggleMute() { audio.resume(); const m = !audio.isMuted(); audio.setMuted(m); ui.setMuteIcon(m); store.set('eb_muted', m ? '1' : '0'); if (!m) audio.play('click'); },
  onToggleTurbo() { audio.resume(); setTurbo(turboLevel + 1); audio.play('click'); },
  onSetSpeed(lvl: number) { audio.resume(); setTurbo(lvl); audio.play('click'); },
  onToggleMusic() {
    audio.resume();
    const on = !audio.isMusic();
    audio.setMusic(on); ui.setMusicOn(on); store.set('eb_music', on ? '1' : '0');
    if (on && view.phase !== 'IDLE' && view.phase !== 'CASHOUT' && view.phase !== 'CRACK') { audio.startEngine(); audio.setTension(view.dangerFrac); }
  },
  onToggleShake() { shakeOn = !shakeOn; renderer.setShake(shakeOn); ui.setShakeOn(shakeOn); store.set('eb_shake', shakeOn ? '1' : '0'); },
  onOpenSettings() { ui.setResetEnabled(view.phase === 'IDLE'); },
  onResetBalance() { run(async () => {
    if (view.phase !== 'IDLE') return;
    await game.resetBalance(); betIndex = ECONOMY.DEFAULT_BET_INDEX; refreshStatic();
    ui.showBanner('Balance reset', 'Back to ' + ui.fmt(ECONOMY.START_BALANCE), 'info', 1600);
  }); },
  onOpenFair(key: string | null) { ui.renderFair(fairModel(), key); },
  onRandomClientSeed() { return fair.randomClientSeed(); },
  async onRotateSeeds(seed: string) {
    if (view.phase !== 'IDLE' || game.busy || blocked) return { ok: false, message: 'Finish this round to change seeds.' };
    if (!CLIENT_SEED_RE.test(seed)) return { ok: false, message: 'Client seed: use 1–32 letters, numbers, - or _.' };
    const retired = fair.current().pairId;
    try { await game.rotate(seed); } catch (error) { fail(error); return { ok: false, message: 'Reload to resume.' }; }
    ui.renderFair(fairModel());

    return { ok: true, message: `Server seed for pair ${retired} revealed. Its rounds can now be checked.` };
  },
  onForceWin() {}, onForceLoss() {},
  onSimulate() { return { rounds: 0, rtp: 0, mix: {}, hits: 0, busts: 0, maxWins: 0, maxMult: 0 }; },
});

const currentBet = () => ECONOMY.BET_STEPS[betIndex];

// -------------------------------- round flow --------------------------------
async function startRound() {
  audio.resume();
  if (game.state.balance < ECONOMY.BET_STEPS[0]) return refill();
  const bet = currentBet();
  if (!await game.startRound(bet)) {
    ui.showBanner('Not enough credits', 'Lower your bet to play', 'info', 1800);
    return;
  }

  const now = performance.now();
  // If he's still tiptoeing back in, hurry him to the nest.
  if (view.enter) {
    const p = clamp01(view.enter.p0 + (1 - view.enter.p0) * ((now - view.enter.at) / view.enter.dur));
    view.enter = p < 1 ? { at: now, dur: 160, p0: p } : null;
  }
  Object.assign(view, {
    phase: 'REVEAL', level: 0, multiplier: MATH.BASE_MULT, dangerFrac: 0, stack: [],
    reveal: null, grab: null, popAt: -1, catchAt: -1, cashAt: -1, bustAt: -1,
  });
  ui.hideBanner();
  refreshStatic();
  ui.setBetEnabled(false);
  audio.play('sneak'); audio.startEngine();
  await reveal(); // reveal egg 1
}

async function refill() {
  await game.resetBalance();
  betIndex = ECONOMY.DEFAULT_BET_INDEX;
  audio.play('cashout');
  ui.showBanner('Credits topped up!', 'Demo credits only', 'info', 1600);
  refreshStatic();
}

// Reveal the next egg (the RNG fires inside game.revealNextEgg).
async function reveal() {
  const r = await game.revealNextEgg();
  if (!r) {
    if (game.state.phase === PHASES.CASHED_OUT) onCashPresentation(true);
    return;
  }
  presentReveal(r);
}

function presentReveal(r: Reveal) {
  const now = performance.now();
  view.phase = 'REVEAL';
  view.reveal = { cls: r.cls, risk: 1 - r.pSurvive, at: now };

  // Danger of THIS decision = the revealed egg's real risk, blended with how
  // high the stakes already are. Drives the bandit's nerves and the music.
  const stepRisk = clamp((1 - r.pSurvive) * 1.5, 0, 1);
  view.dangerFrac = clamp(Math.max(stepRisk, dangerFromMult(view.multiplier) * 0.85), 0, 1);
  audio.play(r.cls === 'golden' ? 'revealGold' : r.cls === 'blue' ? 'revealBlue' : 'reveal');
  if (r.cls === 'golden') renderer.shake(4, 240);

  if (game.state.level >= 1) {
    // real decision window — CASH OUT is live, the timer bar drains
    inDecision = true;
    decisionDur = TIMINGS.decisionWindowMs * speedMul;
    decisionUntil = now + decisionDur;
    ui.setPrimary('cashout', { value: game.potentialReturn() });
  } else {
    // egg 1: nothing to cash yet — a short anticipation beat, then grab.
    inDecision = false;
    ui.setPrimary('wait');
    setTimeout(() => run(attempt), TIMINGS.firstEggBeatMs * speedMul);
  }
}

// The bandit reaches for the revealed egg (outcome already fixed).
async function attempt() {
  const o = await game.launchRevealed();
  if (!o) return;
  inDecision = false;
  const now = performance.now();
  view.phase = 'LAUNCHING';
  const windup = scaled(TIMINGS.eggWindupMs, 130);
  const dur = scaled(TIMINGS.eggFlightMs + (o.cls === 'golden' ? TIMINGS.goldenFlightBonusMs : 0), 360);
  view.grab = { cls: o.cls, caught: o.success, at: now, windup, dur };
  if (game.state.level >= 1) ui.setPrimary('locked', { value: game.potentialReturn() });
  audio.play('grab');
  setTimeout(() => {
    // Identical for win and loss until the halfway beat, then the result plays back.
    setTimeout(() => {
      if (o.success) { audio.play('launch'); audio.play('fall'); }
      else { view.popAt = performance.now(); audio.play('pop'); renderer.shake(5, 180); }
    }, dur * 0.5);
    setTimeout(() => resolve(o), dur);
  }, windup);
}

function resolve(o: Reveal) {
  view.grab = null;
  view.reveal = null;
  const res = game.resolveEgg();
  if (!res) return;
  if (res.type === 'crack' || game.state.phase === PHASES.CRACKED) return onCrack(o);
  onCatch(o);
  if (game.state.phase === PHASES.CASHED_OUT) return onCashPresentation(true); // max win
}

function onCatch(o: Reveal) {
  const lvl = game.state.level;
  view.level = lvl;
  view.multiplier = game.state.multiplier;
  view.stack = [...game.state.stack];
  view.dangerFrac = dangerFromMult(view.multiplier);
  view.catchAt = performance.now();
  view.catchDur = scaled(TIMINGS.catchPopMs, 220);

  audio.setTension(view.dangerFrac);
  audio.play('catch'); audio.play('multiplierUp');
  renderer.shake(o.cls === 'golden' ? 9 : o.cls === 'blue' ? 5 : 3, 220);
  if (o.cls === 'golden') audio.play('wobble');

  if (game.state.phase === PHASES.CASHED_OUT) return; // max-win handled by caller
  ui.setPrimary('cashout', { value: game.potentialReturn() });   // bank it right away if you like
  // straight into revealing the next egg after the catch hop settles
  setTimeout(() => { if (view.phase === 'LAUNCHING') run(reveal); }, view.catchDur);
}

async function cashOut() {
  if (game.state.phase !== PHASES.REVEAL || game.state.level < 1) return;
  inDecision = false;
  const res = await game.cashOut();
  if (res) onCashPresentation(false, res);
}

function onCashPresentation(forced: boolean, res: Result | null = null) {
  res = res || game.state.lastResult;
  if (!res) return;

  const now = performance.now();
  inDecision = false;
  view.phase = 'CASHOUT';
  view.reveal = null; view.grab = null;
  view.cashAt = now;
  view.cashDur = Math.max(TIMINGS.cashoutAnimMs * speedMul, 1100);
  view.bandaged = false;   // a clean getaway heals all wounds
  ui.setPrimary('busy', { bet: currentBet() });
  audio.play('cashout'); audio.play('escape'); audio.stopEngine();

  const m = res.multiplier;
  const title = forced ? 'MAX WIN!' : m >= 10 ? 'LEGENDARY HEIST!' : m >= 3 ? 'CLEAN GETAWAY!' : 'GOT AWAY!';
  ui.showBanner(title, '+' + ui.fmt(res.payout), 'win');
  refreshStatic();
  setTimeout(() => run(endRound), view.cashDur);
}

function onCrack(o?: Reveal) {
  const now = performance.now();
  const res = game.state.lastResult;

  inDecision = false;
  view.phase = 'CRACK';
  view.reveal = null; view.grab = null;
  if (view.popAt < 0) view.popAt = now;
  view.bustAt = now;
  view.bustDur = Math.max(TIMINGS.failAnimMs * speedMul, 1500);
  view.bustEgg = o ? o.cls : 'normal';
  ui.setPrimary('busy', { bet: currentBet() });
  audio.setTension(0); audio.stopEngine();
  audio.play('roar');
  setTimeout(() => audio.play('crack'), 420);   // …and the sad trombone
  renderer.shake(14, 460);
  const lost = res ? res.bet : currentBet();
  setTimeout(() => { if (view.phase === 'CRACK') ui.showBanner('BUSTED!', '−' + ui.fmt(lost), 'loss'); }, Math.min(650, view.bustDur * 0.4));
  refreshStatic();
  setTimeout(() => run(endRound), view.bustDur);
}

async function endRound() {
  const busted = view.phase === 'CRACK';
  await game.returnToIdle();
  inDecision = false;
  Object.assign(view, {
    phase: 'IDLE', level: 0, multiplier: MATH.BASE_MULT, dangerFrac: 0, stack: [],
    reveal: null, grab: null, popAt: -1, catchAt: -1, cashAt: -1, bustAt: -1,
  });
  if (busted) view.bandaged = true;
  view.enter = { at: performance.now(), dur: 900, p0: 0 };   // he tiptoes back in
  audio.setTension(0); audio.stopEngine();
  ui.hideBannerIn(900);   // let the result linger while he sneaks back in
  refreshStatic();
  if (ui.isFairOpen()) ui.renderFair(fairModel());
  renderer.forceDraw();
}

// ------------------------------- director tick ------------------------------
function tick(now: number) {
  // decision window: timer bar, auto-cash, auto-grab
  if (inDecision && game.state.phase === PHASES.REVEAL && game.state.level >= 1) {
    const remain = decisionUntil - now;
    ui.setTimer(remain / decisionDur);
    if (game.shouldAutoCashOut()) { run(cashOut); }
    else if (remain <= 0) { inDecision = false; run(attempt); }
  }
  if (view.enter && now - view.enter.at > view.enter.dur) view.enter = null;

  requestAnimationFrame(tick);
}

// -------------------------------- helpers -----------------------------------
function refreshStatic() {
  // never leave the bet above what the player can afford
  while (betIndex > 0 && ECONOMY.BET_STEPS[betIndex] > game.state.balance && view.phase === 'IDLE') betIndex--;
  ui.syncBalance(game.state);
  ui.syncBet(currentBet());
  ui.renderHistory(game.state.history);
  if (view.phase === 'IDLE' && !blocked && !game.busy) {
    const broke = game.state.balance < ECONOMY.BET_STEPS[0];
    ui.setPrimary(broke ? 'refill' : 'start', { bet: currentBet() });
    ui.setBetEnabled(!broke, betIndex > 0, betIndex < ECONOMY.BET_STEPS.length - 1 && ECONOMY.BET_STEPS[betIndex + 1] <= game.state.balance, game.state.balance, betIndex);
  }
}

// ------------------------------ provably fair --------------------------------
function fairModel() {
  const cur = fair.current();
  return {
    serverHash: cur.serverHash, clientSeed: cur.clientSeed, nonce: cur.nonce,
    canRotate: view.phase === 'IDLE',
    rounds: game.state.history.filter((h) => h.fair).map(verifyRecord),
  };
}

// Re-run a finished round from its seeds and compare with what actually happened.
function verifyRecord(h: Result) {
  const f = h.fair!;
  const r = {
    key: f.pairId + ':' + f.nonce, pairId: f.pairId, nonce: f.nonce, clientSeed: f.clientSeed, serverHash: f.serverHash,
    type: h.type, multiplier: h.multiplier, crackedAt: h.crackedAt, level: h.level, bet: h.bet, payout: h.payout,
    serverSeed: null as string | null, hashOk: false, eggs: null as (ReturnType<typeof replayRound>[number] & { taken: boolean })[] | null, status: 'wait',
  };
  const seed = fair.revealedSeed(f.pairId);
  r.serverSeed = seed;
  if (f.debug) { r.status = 'na'; return r; }
  if (!seed) return r;   // still the active pair: the seed stays secret
  r.hashOk = fair.hashOf(seed) === f.serverHash;
  const eggs = replayRound(seed, f.clientSeed, f.nonce, f.reveals);
  let same;
  if (h.type === 'crack') {
    same = eggs.length === h.crackedAt && !eggs[h.crackedAt! - 1].caught && eggs.slice(0, -1).every((e) => e.caught);
  } else {
    const bank = eggs.slice(0, h.level);
    same = bank.length === h.level && bank.every((e) => e.caught) && bank[bank.length - 1].toMult === h.multiplier;
  }
  r.eggs = eggs.map((e) => ({ ...e, taken: h.type === 'crack' || e.level <= h.level }));
  r.status = r.hashOk && same ? 'ok' : 'bad';
  return r;
}

// --------------------------------- boot -------------------------------------
function boot() {
  renderer.resize();
  // Re-fit the canvas whenever the viewport changes — window resize, device
  // rotation, or the mobile browser's URL bar showing/hiding. rAF-debounced.
  let rz = 0;
  const refit = () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => renderer.resize()); };
  window.addEventListener('resize', refit);
  window.addEventListener('orientationchange', () => { refit(); setTimeout(refit, 250); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', refit);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(refit);   // HUD heights settle once fonts load
  // Stop iOS pinch-zoom gestures (viewport meta already disables scaling).
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((t) =>
    document.addEventListener(t, (e) => e.preventDefault(), { passive: false }));

  renderer.start(() => view);
  const muted = store.get('eb_muted', '0') === '1';
  audio.setMuted(muted); ui.setMuteIcon(muted);
  const musicOn = store.get('eb_music', '1') === '1';
  audio.setMusic(musicOn); ui.setMusicOn(musicOn);
  shakeOn = store.get('eb_shake', '1') === '1';
  renderer.setShake(shakeOn); ui.setShakeOn(shakeOn);
  const savedSpeed = parseInt(store.get('eb_turbo', '1'), 10);
  setTurbo(Number.isFinite(savedSpeed) ? savedSpeed : 1);
  refreshStatic();
  requestAnimationFrame(tick);


}

boot();
// Recover durable state without placing another bet or generating a new seed.
if (game.state.phase !== 'IDLE') {
  view.level = game.state.level; view.multiplier = game.state.multiplier; view.stack = [...game.state.stack];
  view.dangerFrac = dangerFromMult(view.multiplier);
}
if (game.state.phase === 'REVEAL') {
  view.phase = 'LAUNCHING'; ui.setBetEnabled(false);
  if (game.state.reveal) presentReveal(game.state.reveal); else run(reveal);
} else if (game.state.phase === 'CASHED_OUT') onCashPresentation(Boolean(game.state.lastResult?.forced));
else if (game.state.phase === 'CRACKED') onCrack();

}
void main();
