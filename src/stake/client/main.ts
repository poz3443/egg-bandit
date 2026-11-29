import '@fontsource/fredoka/500.css';
import '@fontsource/fredoka/600.css';
import '@fontsource/fredoka/700.css';
import '@fontsource/lilita-one/400.css';
import { StakeRgs, parseStakeLaunch, type Balance, type Configuration, type Jurisdiction, type Round } from '../rgs.js';
import { betLevels, betLimits, formatMoney, prizeUnits } from '../money.js';
import { fetchReplay } from '../replay.js';
import { payoutOf, readEvents, type BookEvent } from '../events.js';
import { BASE_HIT_ODDS, BASE_WIN_CHANCES, BONUS_RETURN_CHANCE, FREE_HEISTS_ODDS, GOLDEN_TO_TRIGGER, MODE, RTP_PERCENT, costOf } from '../math/config.js';
import { Presentation, type HeistState } from './presentation.js';

const element = <T extends HTMLElement = HTMLElement>(id: string) => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing game control: ${id}`);
  return node as T;
};
const primary = element<HTMLButtonElement>('primaryBtn');
const bonusBtn = element<HTMLButtonElement>('bonusBtn');
const turboBtn = element<HTMLButtonElement>('turboBtn');
const amountBtn = element<HTMLButtonElement>('amountBtn');
const picker = element('amountPicker');
const presentation = new Presentation(element<HTMLCanvasElement>('scene'));
const params = new URLSearchParams(location.search);
const replayMode = params.get('replay') === 'true';
const BONUS = 'bonus';
let rgs: StakeRgs | null = null, replay: Awaited<ReturnType<typeof fetchReplay>> | null = null;
let balance: Balance = { amount: 0, currency: 'USD' }, config: Configuration | null = null;
let flags: Jurisdiction = {}, levels: number[] = [], selected = 0, busy = true, failed = false, replayed = false;
let roundPhase: 'starting' | 'playing' | 'finishing' | null = null, playingMode = MODE, bonusAvailable = true;
let openingBalance = 0, sessionStarted = Date.now(), muted = false, music = true, shake = true, speed = 1;
let lastFocus: HTMLElement | null = null, resumeRound: Round | null = null, toastTimer = 0, roundAmount = 0;
const store = {
  get(key: string, fallback: string) { try { return localStorage.getItem(`eb_stake_${key}`) ?? fallback; } catch { return fallback; } },
  set(key: string, value: string) { try { localStorage.setItem(`eb_stake_${key}`, value); } catch { /* optional preferences */ } },
};
const money = (amount: number, exact = false) => formatMoney(amount, balance.currency, exact);
const fmtX = (hundredths: number) => `${(hundredths / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}×`;
const playCost = (mode: string) => selected * costOf(mode);

function banner(title: string, detail: string, kind = 'info') {
  element('bannerTitle').textContent = title; element('bannerSub').textContent = detail;
  element('winBanner').className = `banner show ${kind}`;
}
function hideBanner() { element('winBanner').classList.remove('show'); }
function toast(text: string, kind = '', ms = 1400) {
  const node = element('toast'); node.textContent = text; node.className = `toast ${kind}`; node.hidden = false;
  window.clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { node.hidden = true; }, ms);
}
function fail(error: unknown) {
  failed = true; busy = true; presentation.stopAudio(); closePicker();
  banner('Unable to continue', error instanceof Error && error.name !== 'ZodError' ? error.message : 'The game response could not be read. Reload to restore your round.', 'loss');
  sync();
}
function sync() {
  element('balance').textContent = money(balance.amount, true);
  const tooLow = !replayMode && !resumeRound && !busy && !failed && playCost(MODE) > balance.amount;
  primary.disabled = busy || failed || (!replayMode && !resumeRound && playCost(MODE) > balance.amount);
  primary.classList.toggle('busy', busy && !!roundPhase); primary.classList.toggle('resume', !!resumeRound && !busy);
  const labels = { starting: 'STARTING', playing: 'PLAYING', finishing: 'FINISHING' };
  element('primaryLabel').textContent = failed ? 'RELOAD' : busy ? (roundPhase ? labels[roundPhase] : 'WAIT') : resumeRound ? 'RESUME' : replayMode ? (replayed ? 'PLAY AGAIN' : 'PLAY REPLAY') : 'PLAY';
  element('primarySub').textContent = replayMode && replay ? replaySummary() : tooLow ? 'Balance too low' : busy && roundPhase && playingMode === BONUS ? 'Free Heists' : selected ? money(selected, true) : 'Connecting…';
  element('amountValue').textContent = selected ? money(selected, true) : '—';
  const locked = busy || replayMode || !!resumeRound;
  amountBtn.disabled = locked;
  const index = levels.indexOf(selected);
  element<HTMLButtonElement>('betDec').disabled = locked || index <= 0;
  element<HTMLButtonElement>('betInc').disabled = locked || index < 0 || index === levels.length - 1;
  bonusBtn.hidden = !bonusAvailable;
  bonusBtn.disabled = locked || failed || playCost(BONUS) > balance.amount;
  element('bonusCost').textContent = selected ? money(playCost(BONUS), true) : `${costOf(BONUS)}×`;
  element('amountGrid').querySelectorAll<HTMLButtonElement>('button').forEach(button => button.classList.toggle('on', Number(button.dataset.amount) === selected));
}
function replaySummary() {
  if (!replay) return '';
  return replay.costMultiplier > 1 ? `Free Heists · ${money(replay.amount, true)} × ${replay.costMultiplier} = ${money(replay.amount * replay.costMultiplier, true)}` : `${money(replay.amount, true)} · 1×`;
}
function configureModes() {
  // Engine's authenticate may omit gameModes; when it lists them, Free Heists needs its published 100x mode.
  bonusAvailable = !flags.disabledBuyFeature && (!config!.gameModes || config!.gameModes[BONUS]?.costMultiplier === costOf(BONUS));
}
function configureAmounts() {
  levels = betLevels(config!, MODE);
  const desired = selected || config!.defaultBetLevel;
  selected = desired !== undefined && levels.includes(desired) ? desired : levels[0];
  element('amountGrid').replaceChildren(...levels.map(value => {
    const button = document.createElement('button'); button.textContent = money(value, true); button.dataset.amount = String(value);
    button.addEventListener('click', () => { if (!busy && !resumeRound) { selected = value; closePicker(); sync(); } }); return button;
  }));
  const limits = betLimits(config!, MODE);
  element('factMinBet').textContent = money(limits.min, true); element('factMaxBet').textContent = money(limits.max, true);
}
function configureSettings() {
  muted = store.get('muted', '0') === '1'; music = store.get('music', '1') === '1'; shake = store.get('shake', '1') === '1';
  const savedSpeed = Number(store.get('speed', '1')); speed = [0, 1, 2].includes(savedSpeed) ? savedSpeed : 1;
  if (flags.disabledTurbo) speed = 0; else if (flags.disabledSuperTurbo) speed = Math.min(speed, 1);
  presentation.audio.setMuted(muted); presentation.audio.setMusic(music); presentation.setShake(shake); presentation.setSpeed(speed, flags);
  for (const [id, enabled] of [['setSound', !muted], ['setMusic', music], ['setShake', shake]] as const) {
    element(id).classList.toggle('on', enabled); element(id).setAttribute('aria-checked', String(enabled));
  }
  const sound = element('soundBtn'); sound.setAttribute('aria-pressed', String(!muted));
  sound.querySelector('use')!.setAttribute('href', muted ? '#i-mute' : '#i-sound');
  document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach(button => {
    const value = Number(button.dataset.speed);
    button.disabled = (flags.disabledTurbo === true && value > 0) || (flags.disabledSuperTurbo === true && value === 2);
    button.hidden = button.disabled;
    button.classList.toggle('on', value === speed); button.setAttribute('aria-pressed', String(value === speed));
  });
  turboBtn.hidden = !!flags.disabledTurbo; turboBtn.dataset.level = String(speed); turboBtn.setAttribute('aria-pressed', String(speed > 0));
  turboBtn.setAttribute('aria-label', `Game speed: ${['normal', 'fast', 'turbo'][speed]}`);
}

/* ------------------------------------------------------------------ HUD */
function showHud(state: HeistState) {
  const sack = element('sackValue'), badge = element('multBadge');
  const sackText = fmtX(state.sack), multText = `×${state.mult}`;
  if (sack.textContent !== sackText) { sack.textContent = sackText; bump(sack); }
  if (badge.textContent !== multText) { badge.textContent = multText; bump(badge); }
  element('goldenTrack').hidden = state.bonus;
  element('goldenTrack').querySelectorAll('.gslot').forEach((slot, i) => slot.classList.toggle('on', i < Math.min(state.golden, GOLDEN_TO_TRIGGER)));
  element('heistPanel').hidden = !state.bonus;
  element('sackPanel').querySelector('.mult-badge')!.toggleAttribute('hidden', state.bonus);
  element('heistNo').textContent = String(Math.max(1, state.heist)); element('heistOf').textContent = String(state.heists);
  const sticky = element('stickyMult'), stickyText = `×${state.mult}`;
  if (sticky.textContent !== stickyText) { sticky.textContent = stickyText; bump(sticky); }
  const total = element('totalWin');
  total.hidden = !(state.total > 0 || state.bonus);
  element('totalWinValue').textContent = money(prizeUnits(roundAmount, state.total), true);
}
function bump(node: HTMLElement) { node.classList.remove('bump'); void node.offsetWidth; node.classList.add('bump'); }
function resetHud() {
  showHud({ sack: 0, mult: 1, golden: 0, total: 0, bonus: false, heist: 0, heists: 0, lastWin: null, capped: false });
  for (const id of ['bigWin', 'bonusIntro', 'toast']) element(id).hidden = true;
}
let countFrame = 0;
function finalWin(payout: number, tier: number, celebrateMs: number) {
  const prize = prizeUnits(roundAmount, payout);
  element('resultAmount').textContent = money(prize, true);
  if (tier < 0) { toast('No win this time', '', 1300); return; }
  if (tier === 0 || celebrateMs === 0) { if (payout > 0) toast(`WIN ${money(prize, true)}`, 'gold', Math.max(1300, celebrateMs)); return; }
  const overlay = element('bigWin'); overlay.hidden = false; overlay.dataset.tier = String(tier);
  element('bigWinTitle').textContent = ['', 'BIG WIN', 'MEGA WIN', 'EPIC WIN', 'MAX WIN'][tier];
  const amount = element('bigWinAmount'), started = performance.now(), countMs = celebrateMs * 0.72;
  let lastTick = 0;
  cancelAnimationFrame(countFrame);
  const step = (now: number) => {
    const t = Math.min(1, (now - started) / countMs), eased = 1 - Math.pow(1 - t, 3);
    amount.textContent = t < 1 ? money(Math.round(prize * eased)) : money(prize, true);
    if (now - lastTick > 70 && t < 1) { presentation.audio.play('tick'); lastTick = now; }
    if (t < 1) countFrame = requestAnimationFrame(step);
  };
  countFrame = requestAnimationFrame(step);
  window.setTimeout(() => { overlay.hidden = true; }, celebrateMs);
}
function heistBanner(kind: 'bonus' | 'extra' | 'heistWin' | 'cap', state: HeistState) {
  if (kind === 'bonus') {
    const node = element('bonusIntro'); node.hidden = false;
    element('bonusIntroSub').textContent = `${state.heists} heists · sticky multiplier · golden eggs add heists`;
    window.setTimeout(() => { node.hidden = true; }, 2000 * (speed === 2 ? 0.6 : 1));
  } else if (kind === 'extra') toast('+1 HEIST', 'night', 1100);
  else if (kind === 'cap') toast('MAX WIN REACHED', 'gold', 1600);
  else if (state.lastWin && state.bonus) toast(`HEIST +${money(prizeUnits(roundAmount, state.lastWin), true)}`, 'gold', 1300);
}

/* ----------------------------------------------------------- windows */
function modal(id: string) {
  closePicker();
  if (!document.querySelector('.modal.open')) lastFocus = document.activeElement as HTMLElement;
  document.querySelectorAll('.modal.open').forEach(m => m.classList.remove('open'));
  const node = element(id); node.classList.add('open'); node.querySelector<HTMLButtonElement>('button')?.focus();
}
function closeModal() {
  document.querySelectorAll('.modal.open').forEach(m => m.classList.remove('open'));
  lastFocus?.focus();
}
function openPicker() { if (amountBtn.disabled) return; picker.hidden = false; picker.querySelector<HTMLButtonElement>('button.on, button')?.focus(); }
function closePicker() { picker.hidden = true; }
for (const [button, id] of [['infoBtn', 'infoModal'], ['setRules', 'infoModal'], ['settingsBtn', 'settingsModal'], ['fairPill', 'paytableModal'], ['setFair', 'paytableModal']]) element(button).addEventListener('click', () => modal(id));
for (const id of ['infoClose', 'infoOk', 'setClose', 'setDone', 'paytableClose', 'paytableDone', 'buyCancel']) element(id).addEventListener('click', closeModal);
document.querySelectorAll('.modal').forEach(node => node.addEventListener('click', e => { if (e.target === node) closeModal(); }));
amountBtn.addEventListener('click', () => (picker.hidden ? openPicker() : closePicker()));
document.addEventListener('pointerdown', event => { if (!picker.hidden && !picker.contains(event.target as Node) && event.target !== amountBtn && !amountBtn.contains(event.target as Node)) closePicker(); });

// Outside the windows Space always does what Play does, even when another control has focus; it never scrolls the
// page or presses the focused control. Text fields would keep Space for typing. Space never starts Free Heists.
const spaceForPlay = (event: KeyboardEvent) => event.code === 'Space' && !document.querySelector('.modal.open') && picker.hidden
  && !(event.target instanceof HTMLElement && event.target.matches('input, textarea'));
document.addEventListener('keyup', event => { if (spaceForPlay(event)) event.preventDefault(); });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !picker.hidden) { closePicker(); amountBtn.focus(); return; }
  const open = document.querySelector<HTMLElement>('.modal.open');
  if (open) {
    if (event.key === 'Escape') closeModal();
    if (event.key === 'Tab') {
      const focusable = Array.from(open.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]'));
      const first = focusable[0], last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    return;
  }
  if (spaceForPlay(event)) {
    event.preventDefault();
    if (!event.repeat && !flags.disabledSpacebar) void play(MODE);
  }
});
for (const [id, step] of [['betDec', -1], ['betInc', 1]] as const) element(id).addEventListener('click', () => {
  if (busy || resumeRound) return;
  selected = levels[Math.max(0, Math.min(levels.length - 1, levels.indexOf(selected) + step))]; sync();
});
for (const [id, key] of [['setSound', 'muted'], ['setMusic', 'music'], ['setShake', 'shake']] as const) element(id).addEventListener('click', () => {
  presentation.audio.resume();
  store.set(key, key === 'muted' ? (muted ? '0' : '1') : key === 'music' ? (music ? '0' : '1') : (shake ? '0' : '1'));
  configureSettings();
});
element('soundBtn').addEventListener('click', () => { presentation.audio.resume(); store.set('muted', muted ? '0' : '1'); configureSettings(); });
document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach(button => button.addEventListener('click', () => {
  if (button.disabled) return;
  store.set('speed', button.dataset.speed!); configureSettings();
}));
turboBtn.addEventListener('click', () => {
  const max = flags.disabledSuperTurbo ? 1 : 2;
  store.set('speed', String(speed >= max ? 0 : speed + 1)); configureSettings();
});
primary.addEventListener('click', event => { if (event.detail > 0) primary.blur(); void play(MODE); });
bonusBtn.addEventListener('click', () => {
  if (bonusBtn.disabled) return;
  element('buyPrice').textContent = money(playCost(BONUS), true);
  element('buyDetail').textContent = `${costOf(BONUS)}× the play amount of ${money(selected, true)}`;
  modal('buyModal');
});
element('buyConfirm').addEventListener('click', () => { closeModal(); void play(BONUS); });

// Rules and prize table text that depends on the math.
document.querySelectorAll<HTMLElement>('[data-rtp]').forEach(node => { node.textContent = `${RTP_PERCENT}%`; });
document.querySelectorAll<HTMLElement>('[data-hit-odds]').forEach(node => { node.textContent = String(Math.round(BASE_HIT_ODDS)); });
document.querySelectorAll<HTMLElement>('[data-free-odds]').forEach(node => { node.textContent = String(FREE_HEISTS_ODDS); });
document.querySelectorAll<HTMLElement>('[data-bonus-return]').forEach(node => { node.textContent = `${Math.round(BONUS_RETURN_CHANCE * 100)}%`; });
const chanceBody = element<HTMLTableElement>('chanceTable').tBodies[0];
const odds = (chance: number) => chance >= 0.001 ? `${(chance * 100).toLocaleString('en-US', { maximumFractionDigits: chance < 0.01 ? 2 : 1 })}%` : `1 in ${Math.round(1 / chance).toLocaleString('en-US')}`;
for (const row of BASE_WIN_CHANCES) {
  const tr = chanceBody.insertRow();
  tr.insertCell().textContent = row.to === 0 ? 'No win' : row.to === null ? `${row.from.toLocaleString('en-US')}× (maximum)` : row.from === 0 ? `Under ${row.to}×` : `${row.from.toLocaleString('en-US')}× – under ${row.to.toLocaleString('en-US')}×`;
  tr.insertCell().textContent = odds(row.chance);
}

/* ------------------------------------------------------------ rounds */
async function presentRound(round: Round, amount: number, resumed: boolean, mode: string) {
  if (round.mode !== undefined && round.mode !== mode) throw new Error('This round belongs to a different mode.');
  const events = readEvents(round.state, mode), expected = prizeUnits(amount, payoutOf(events));
  if (round.payout !== undefined && round.payout !== expected) throw new Error('The prize does not match the round. Reload to restore it.');
  if (round.payoutMultiplier !== undefined && Math.abs(round.payoutMultiplier * 100 - payoutOf(events)) > 1e-6) throw new Error('The round multiplier could not be verified.');
  const raw = resumed ? round.event ?? '0' : '0';
  const start = Number(raw);
  if (!/^\d+$/.test(String(raw)) || !Number.isInteger(start) || start < 0 || start > events.length) throw new Error('The saved round position could not be read.');
  await animate(events, start, amount, mode, async next => { if (round.active) await rgs!.recordEvent(String(next)); });
  if (round.active) {
    roundPhase = 'finishing'; sync();
    balance = (await rgs!.endRound()).balance;
  }
}
async function animate(events: BookEvent[], start: number, amount: number, mode: string, progress: (next: number) => Promise<void>) {
  roundAmount = amount; playingMode = mode; roundPhase = 'playing'; resetHud(); sync();
  await presentation.play(events, start, costOf(mode), flags, { progress, hud: showHud, banner: heistBanner, final: finalWin });
}
async function play(mode: string) {
  if (busy || failed) return;
  // Never send a play the balance cannot cover; explain instead (Space can reach here while Play is disabled).
  if (!replayMode && !resumeRound && playCost(mode) > balance.amount) {
    banner('Balance too low', 'Your balance does not cover this play amount. Choose a smaller amount.');
    return;
  }
  busy = true; roundPhase = 'starting'; playingMode = mode; closePicker(); hideBanner(); sync(); presentation.audio.resume();
  try {
    if (replayMode) {
      if (!replay) throw new Error('Replay is not ready.');
      await animate(replay.events, 0, replay.amount, replay.mode, async () => {});
      replayed = true; presentation.idle(); resetHud();
    } else if (resumeRound) {
      const round = resumeRound;
      if (!round.amount || !round.mode) throw new Error('The saved play amount or mode is missing.');
      await presentRound(round, round.amount, true, round.mode); resumeRound = null;
      configureAmounts(); presentation.idle(); resetHud();
    } else {
      if (!rgs || playCost(mode) > balance.amount) throw new Error('Choose an amount within your balance.');
      const amount = selected;
      const response = await rgs.play(amount, mode); balance = response.balance; sync();
      await presentRound(response.round, amount, false, mode);
      presentation.idle(); resetHud();
    }
    busy = false; roundPhase = null; sync();
  } catch (error) { fail(error); }
}
async function boot() {
  // English is the documented fallback for unsupported launch languages.
  document.documentElement.lang = 'en';
  resetHud();
  if (replayMode) {
    document.body.classList.add('replay-mode');
    replay = await fetchReplay(location.search); balance.currency = replay.currency; resetHud();
    flags = { socialCasino: replay.social || ['XGC', 'XSC', 'XEC'].includes(replay.currency) }; configureSettings();
    element('sessionStatus').textContent = replay.costMultiplier > 1 ? 'Replay · Free Heists' : 'Replay';
    element('factMinBet').textContent = money(replay.amount, true); element('factMaxBet').textContent = money(replay.amount, true);
    selected = replay.amount;
  } else {
    const hasLaunch = params.has('sessionID') || params.has('rgs_url');
    let launch;
    if (!hasLaunch && import.meta.env.DEV) {
      const response = await fetch('/stake-local/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error('Start the game with npm run dev to use local play.');
      const data: unknown = await response.json();
      if (!data || typeof data !== 'object' || !('sessionID' in data) || typeof data.sessionID !== 'string') throw new Error('Could not create a local session.');
      launch = { sessionID: data.sessionID, baseURL: `${location.origin}/stake-local`, lang: 'en', social: false, demo: true };
      element('sessionStatus').textContent = 'Local preview · Demo balance';
    } else {
      launch = parseStakeLaunch(location.search);
      element('sessionStatus').textContent = launch.demo ? 'Demo play' : '';
    }
    rgs = new StakeRgs(launch);
    const auth = await rgs.authenticate(); balance = auth.balance; config = auth.config; resetHud();
    flags = { ...config.jurisdiction, socialCasino: launch.social || config.jurisdiction?.socialCasino || ['XGC', 'XSC', 'XEC'].includes(balance.currency) };
    resumeRound = auth.round?.active ? auth.round : null;
    openingBalance = balance.amount; configureModes(); configureAmounts(); configureSettings();
    if (resumeRound) {
      if (!resumeRound.amount) throw new Error('The saved play amount is missing.');
      selected = resumeRound.amount;
      banner('Unfinished heist', 'Press Resume to finish your saved round.');
    }
  }
  document.body.dataset.social = String(flags.socialCasino ?? false);
  busy = false; sync();
  window.setInterval(() => {
    const metrics: string[] = [];
    if (flags.displayNetPosition) metrics.push(`Session change: ${money(balance.amount - openingBalance, true)}`);
    if (flags.displaySessionTimer) { const seconds = Math.floor((Date.now() - sessionStarted) / 1000); metrics.push(`Session time: ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`); }
    element('sessionMetrics').hidden = metrics.length === 0; element('sessionMetrics').textContent = metrics.join(' · ');
  }, 1000);
}
void boot().catch(fail);
