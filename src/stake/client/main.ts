import '@fontsource/fredoka/500.css';
import '@fontsource/fredoka/600.css';
import '@fontsource/fredoka/700.css';
import '@fontsource/lilita-one/400.css';
import '@fontsource/roboto/400.css';
import '@fontsource/roboto/500.css';
import '@fontsource/roboto/700.css';
import '@fontsource/roboto/900.css';
import { StakeRgs, parseStakeLaunch, type Balance, type Configuration, type Jurisdiction, type Round } from '../rgs.js';
import { betLevels, betLimits, formatMoney, prizeUnits } from '../money.js';
import { fetchReplay } from '../replay.js';
import { payoutOf, readEvents, type BookEvent } from '../events.js';
import { MODE, RTP_PERCENT, TARGETS, targetForMode, targetLabel } from '../math/config.js';
import { Presentation } from './presentation.js';

const element = <T extends HTMLElement = HTMLElement>(id: string) => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing game control: ${id}`);
  return node as T;
};
const primary = element<HTMLButtonElement>('primaryBtn');
const select = element<HTMLSelectElement>('betSelect');
const targetSelect = element<HTMLSelectElement>('targetSelect');
const presentation = new Presentation(element<HTMLCanvasElement>('scene'));
const params = new URLSearchParams(location.search);
const replayMode = params.get('replay') === 'true';
let rgs: StakeRgs | null = null, replay: Awaited<ReturnType<typeof fetchReplay>> | null = null;
let balance: Balance = { amount: 0, currency: 'USD' }, config: Configuration | null = null;
let flags: Jurisdiction = {}, levels: number[] = [], selected = 0, busy = true, failed = false, replayed = false;
let roundPhase: 'starting' | 'playing' | 'collecting' | 'finishing' | null = null;
let selectedMode = MODE, availableTargets = TARGETS;
let openingBalance = 0, sessionStarted = Date.now(), muted = false, music = true, shake = true, speed = 1;
let lastFocus: HTMLElement | null = null;
let resumeRound: Round | null = null;
const store = {
  get(key: string, fallback: string) { try { return localStorage.getItem(`eb_stake_${key}`) ?? fallback; } catch { return fallback; } },
  set(key: string, value: string) { try { localStorage.setItem(`eb_stake_${key}`, value); } catch { /* optional preferences */ } },
};
const money = (amount: number, exact = false) => formatMoney(amount, balance.currency, exact);
const currentMode = () => replay?.mode ?? resumeRound?.mode ?? selectedMode;
const currentTargetLabel = () => currentMode() === 'base' ? 'Previous round' : TARGETS.some(target => target.mode === currentMode()) ? targetLabel(currentMode()) : 'Unavailable target';
function banner(title: string, detail: string, kind = 'info') {
  element('bannerTitle').textContent = title; element('bannerSub').textContent = detail;
  element('winBanner').className = `banner show ${kind}`;
}
function fail(error: unknown) {
  failed = true; busy = true; presentation.stopAudio();
  banner('Unable to continue', error instanceof Error && error.name !== 'ZodError' ? error.message : 'The game response could not be read. Reload to restore your round.');
  sync();
}
function sync() {
  element('balance').textContent = money(balance.amount, true);
  primary.disabled = busy || failed || (!replayMode && !resumeRound && selected > balance.amount);
  const progressLabels = { starting: 'STARTING', playing: 'PLAYING', collecting: 'COLLECTING', finishing: 'FINISHING' };
  element('primaryLabel').textContent = failed ? 'RELOAD' : busy ? (roundPhase ? progressLabels[roundPhase] : 'PLEASE WAIT') : resumeRound ? 'RESUME' : replayMode ? (replayed ? 'PLAY AGAIN' : 'PLAY REPLAY') : 'PLAY';
  const tooLow = !replayMode && !resumeRound && !busy && !failed && selected > balance.amount;
  element('primarySub').textContent = replayMode && replay ? `${money(replay.amount, true)} · 1× cost` : tooLow ? 'Balance too low' : selected ? `${money(selected, true)} · ${currentTargetLabel()}` : 'Connecting…';
  targetSelect.disabled = busy || replayMode || !!resumeRound;
  targetSelect.value = currentMode();
  element('targetHint').textContent = replayMode ? `Recorded target: ${currentTargetLabel()}` : (resumeRound || busy && roundPhase) ? `Locked for this round · ${currentTargetLabel()}` : 'Choose your target before Play';
  element('factMaxWin').textContent = currentMode() === 'base' ? '10,000×' : currentTargetLabel();
  element('sessionFacts').textContent = `${currentTargetLabel()} target · 1× cost · ${RTP_PERCENT}% RTP`;
  document.querySelectorAll<HTMLElement>('[data-target]').forEach(node => { node.textContent = currentTargetLabel(); });
  select.disabled = busy || replayMode || !!resumeRound;
  select.value = String(selected);
  const index = levels.indexOf(selected);
  element<HTMLButtonElement>('betDec').disabled = busy || !!resumeRound || index <= 0;
  element<HTMLButtonElement>('betInc').disabled = busy || !!resumeRound || index < 0 || index === levels.length - 1;
  element('quickBets').querySelectorAll<HTMLButtonElement>('button').forEach(button => {
    button.disabled = busy || !!resumeRound; button.classList.toggle('on', Number(button.dataset.amount) === selected);
  });
}
function configureTargets() {
  availableTargets = TARGETS.filter(target => !config!.gameModes || config!.gameModes[target.mode]?.costMultiplier === 1);
  if (!availableTargets.length) throw new Error('No automatic collection targets are available.');
  const desired = resumeRound?.mode ?? store.get('target', MODE);
  selectedMode = (availableTargets.find(target => target.mode === desired) ?? availableTargets.find(target => target.mode === MODE) ?? availableTargets[0]).mode;
  targetSelect.replaceChildren(...availableTargets.map(target => {
    const option = document.createElement('option'); option.value = target.mode; option.textContent = targetLabel(target.mode); return option;
  }));
  if (resumeRound && !availableTargets.some(target => target.mode === resumeRound!.mode)) {
    if (!resumeRound.mode) throw new Error('The saved round target is missing.');
    const option = document.createElement('option'); option.value = resumeRound.mode;
    option.textContent = resumeRound.mode === 'base' ? 'Previous round' : targetLabel(resumeRound.mode); targetSelect.add(option);
  }
}
function configureAmounts() {
  levels = betLevels(config!, selectedMode);
  const desired = selected || config!.defaultBetLevel;
  selected = desired !== undefined && levels.includes(desired) ? desired : levels[0];
  select.replaceChildren(...levels.map(value => {
    const option = document.createElement('option'); option.value = String(value); option.textContent = money(value, true); return option;
  }));
  const quick = [...new Set([0, Math.floor(levels.length / 3), Math.floor(levels.length * 2 / 3), levels.length - 1])];
  element('quickBets').replaceChildren(...quick.map(index => {
    const value = levels[index], button = document.createElement('button');
    button.textContent = money(value, true); button.dataset.amount = String(value);
    button.addEventListener('click', () => { if (!busy && !resumeRound) { selected = value; sync(); } }); return button;
  }));
  const limits = betLimits(config!, selectedMode);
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
  document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach(button => {
    const value = Number(button.dataset.speed);
    button.disabled = (flags.disabledTurbo === true && value > 0) || (flags.disabledSuperTurbo === true && value === 2);
    button.hidden = button.disabled;
    button.classList.toggle('on', value === speed); button.setAttribute('aria-pressed', String(value === speed));
  });
}
function modal(id: string) {
  if (!document.querySelector('.modal.open')) lastFocus = document.activeElement as HTMLElement;
  document.querySelectorAll('.modal.open').forEach(m => m.classList.remove('open'));
  const node = element(id); node.classList.add('open'); node.querySelector<HTMLButtonElement>('button')?.focus();
}
function closeModal() {
  document.querySelectorAll('.modal.open').forEach(m => m.classList.remove('open'));
  lastFocus?.focus();
}
for (const [button, id] of [['infoBtn', 'infoModal'], ['setRules', 'infoModal'], ['settingsBtn', 'settingsModal'], ['fairPill', 'paytableModal'], ['setFair', 'paytableModal']]) element(button).addEventListener('click', () => modal(id));
for (const id of ['infoClose', 'infoOk', 'setClose', 'setDone', 'paytableClose', 'paytableDone']) element(id).addEventListener('click', closeModal);
document.querySelectorAll('.modal').forEach(node => node.addEventListener('click', e => { if (e.target === node) closeModal(); }));
// Outside the rules and settings windows Space always does what Play does, even when −, +, a quick amount or a menu
// has focus: it never scrolls the page or presses the focused control. Text fields would keep Space for typing.
const spaceForPlay = (event: KeyboardEvent) => event.code === 'Space' && !document.querySelector('.modal.open')
  && !(event.target instanceof HTMLElement && event.target.matches('input, textarea'));
document.addEventListener('keyup', event => { if (spaceForPlay(event)) event.preventDefault(); });
document.addEventListener('keydown', event => {
  const open = document.querySelector<HTMLElement>('.modal.open');
  if (open) {
    if (event.key === 'Escape') closeModal();
    if (event.key === 'Tab') {
      const focusable = Array.from(open.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), [tabindex="0"]'));
      const first = focusable[0], last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    return;
  }
  if (spaceForPlay(event)) {
    event.preventDefault();
    if (!event.repeat && !flags.disabledSpacebar) void play();
  }
});
select.addEventListener('change', () => { if (!busy && !resumeRound && levels.includes(Number(select.value))) selected = Number(select.value); sync(); });
targetSelect.addEventListener('change', () => {
  if (!busy && !replayMode && !resumeRound && availableTargets.some(target => target.mode === targetSelect.value)) {
    selectedMode = targetSelect.value; store.set('target', selectedMode);
    try { configureAmounts(); } catch (error) { fail(error); return; }
  }
  sync();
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
document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach(button => button.addEventListener('click', () => {
  if (button.disabled) return;
  store.set('speed', button.dataset.speed!); configureSettings();
}));
primary.addEventListener('click', event => { if (event.detail > 0) primary.blur(); void play(); });
const prizeBody = element<HTMLTableElement>('prizeTable').tBodies[0];
document.querySelectorAll<HTMLElement>('[data-rtp]').forEach(node => { node.textContent = `${RTP_PERCENT}%`; });
for (const target of TARGETS) {
  const chance = RTP_PERCENT / target.payout * 100;
  const row = prizeBody.insertRow(); row.insertCell().textContent = targetLabel(target.mode);
  row.insertCell().textContent = `${chance.toLocaleString('en-US', { maximumFractionDigits: 6 })}%`;
  row.insertCell().textContent = `${(100 - chance).toLocaleString('en-US', { maximumFractionDigits: 6 })}%`;
}
function showFinal(events: BookEvent[], amount: number) {
  const multiplier = payoutOf(events), prize = prizeUnits(amount, multiplier);
  roundPhase = multiplier ? 'collecting' : 'finishing'; sync();
  element('resultAmount').textContent = money(prize, true);
  banner(multiplier === 1_000_000 ? 'MAX PRIZE!' : multiplier ? 'GOT AWAY!' : 'BUSTED!', multiplier ? `${money(prize, true)} · ${multiplier / 100}×` : 'No prize this round', multiplier ? 'win' : 'loss');
}
function addHistory(events: BookEvent[]) {
  const payout = payoutOf(events), chip = document.createElement('button');
  chip.className = `hchip newest ${payout ? 'win' : 'loss'}`; chip.textContent = `${payout / 100}×`;
  chip.title = `Target: ${currentTargetLabel()} · Completed round`; chip.addEventListener('click', () => modal('paytableModal'));
  const history = element('history'); history.prepend(chip); while (history.childElementCount > 14) history.lastElementChild!.remove();
}
async function presentRound(round: Round, amount: number, resumed: boolean, mode: string) {
  if (round.mode !== undefined && round.mode !== mode) throw new Error('This round belongs to a different target.');
  const target = resumed && mode === 'base' ? undefined : targetForMode(mode).payout;
  const events = readEvents(round.state, target), expected = prizeUnits(amount, payoutOf(events));
  if (round.payout !== undefined && round.payout !== expected) throw new Error('The prize does not match the round. Reload to restore it.');
  if (round.payoutMultiplier !== undefined && Math.abs(round.payoutMultiplier * 100 - payoutOf(events)) > 1e-6) throw new Error('The round multiplier could not be verified.');
  const raw = resumed ? round.event ?? '0' : '0';
  const start = Number(raw);
  if (!/^\d+$/.test(String(raw)) || !Number.isInteger(start) || start < 0 || start > events.length) throw new Error('The saved round position could not be read.');
  roundPhase = 'playing'; sync();
  await presentation.play(events, start, flags, async next => {
    if (round.active) await rgs!.recordEvent(String(next));
  }, () => showFinal(events, amount));
  if (round.active) {
    roundPhase = 'finishing'; sync();
    balance = (await rgs!.endRound()).balance;
  }
  addHistory(events); presentation.idle();
}
async function play() {
  if (busy || failed) return;
  // Never send a play the balance cannot cover; explain instead (Space can reach here while Play is disabled).
  if (!replayMode && !resumeRound && selected > balance.amount) {
    banner('Balance too low', 'Your balance does not cover this play amount. Choose a smaller amount.');
    return;
  }
  busy = true; roundPhase = 'starting'; sync(); element('winBanner').classList.remove('show'); presentation.audio.resume();
  try {
    if (replayMode) {
      if (!replay) throw new Error('Replay is not ready.');
      roundPhase = 'playing'; sync();
      await presentation.play(replay.events, 0, flags, async () => {}, () => showFinal(replay!.events, replay!.amount));
      replayed = true; presentation.idle();
    } else if (resumeRound) {
      const round = resumeRound;
      if (!round.amount || !round.mode) throw new Error('The saved play amount or target is missing.');
      await presentRound(round, round.amount, true, round.mode); resumeRound = null;
      configureTargets(); configureAmounts();
    } else {
      if (!rgs || selected > balance.amount) throw new Error('Choose an amount within your balance.');
      const amount = selected, mode = selectedMode;
      const response = await rgs.play(amount, mode); balance = response.balance; sync();
      await presentRound(response.round, amount, false, mode);
    }
    busy = false; roundPhase = null; sync();
  } catch (error) { fail(error); }
}
async function boot() {
  // English is the documented fallback for unsupported launch languages.
  document.documentElement.lang = 'en';
  if (replayMode) {
    document.body.classList.add('replay-mode');
    replay = await fetchReplay(location.search); balance.currency = replay.currency;
    flags = { socialCasino: replay.social || ['XGC', 'XSC', 'XEC'].includes(replay.currency) }; configureSettings();
    element('sessionStatus').textContent = 'Replay · 1× cost';
    element('factMinBet').textContent = money(replay.amount, true); element('factMaxBet').textContent = money(replay.amount, true);
  } else {
    const hasLaunch = params.has('sessionID') || params.has('rgs_url');
    let launch;
    if (!hasLaunch && import.meta.env.DEV) {
      const response = await fetch('/stake-local/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error('Start the game with npm run dev to use local play.');
      const data: unknown = await response.json();
      if (!data || typeof data !== 'object' || !('sessionID' in data) || typeof data.sessionID !== 'string') throw new Error('Could not create a local session.');
      launch = { sessionID: data.sessionID, baseURL: `${location.origin}/stake-local`, lang: 'en', social: false, demo: true };
      element('sessionStatus').textContent = 'Local preview · Demo credits';
    } else {
      launch = parseStakeLaunch(location.search);
      element('sessionStatus').textContent = launch.demo ? 'Demo play' : '1× cost per play';
    }
    rgs = new StakeRgs(launch);
    const auth = await rgs.authenticate(); balance = auth.balance; config = auth.config;
    flags = { ...config.jurisdiction, socialCasino: launch.social || config.jurisdiction?.socialCasino || ['XGC', 'XSC', 'XEC'].includes(balance.currency) };
    resumeRound = auth.round?.active ? auth.round : null;
    openingBalance = balance.amount; configureTargets(); configureAmounts(); configureSettings();
    if (auth.round?.active) {
      resumeRound = auth.round;
      if (!resumeRound.amount) throw new Error('The saved play amount is missing.');
      selected = resumeRound.amount;
      if (!levels.includes(selected)) {
        const option = document.createElement('option'); option.value = String(selected); option.textContent = money(selected, true); select.add(option);
      }
      banner('Unfinished heist', `Press Resume to finish your saved ${currentTargetLabel()} round.`);
    }
  }
  document.body.dataset.social = String(flags.socialCasino ?? false);
  presentation.setLootGlyph(flags.socialCasino ? '' : '$'); // no "$" artwork in social play
  element('targetLabel').textContent = flags.socialCasino ? 'Auto collect at' : 'Auto cash-out at';
  busy = false; sync();
  window.setInterval(() => {
    const metrics: string[] = [];
    if (flags.displayNetPosition) metrics.push(`Session change: ${money(balance.amount - openingBalance, true)}`);
    if (flags.displaySessionTimer) { const seconds = Math.floor((Date.now() - sessionStarted) / 1000); metrics.push(`Session time: ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`); }
    element('sessionMetrics').hidden = metrics.length === 0; element('sessionMetrics').textContent = metrics.join(' · ');
  }, 1000);
}
void boot().catch(fail);
