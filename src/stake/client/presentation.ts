import { createRenderer } from './scene.js';
import { createAudio } from './sound.js';
import { GOLDEN_TO_TRIGGER, type EggKind } from '../math/config.js';
import { type BookEvent } from '../events.js';
import type { Jurisdiction } from '../rgs.js';

const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
type Phase = 'IDLE' | 'REVEAL' | 'LAUNCHING' | 'CASHOUT' | 'ESCAPE' | 'CRACK' | 'CELEBRATE';
interface View {
  phase: Phase; level: number; multiplier: number; dangerFrac: number; stack: EggKind[]; speed: number;
  reveal: { cls: EggKind; risk: number; at: number } | null;
  grab: { cls: EggKind; caught: boolean; at: number; windup: number; dur: number } | null;
  popAt: number; catchAt: number; catchDur: number; cashAt: number; cashDur: number; bustAt: number; bustDur: number; bustEgg: EggKind;
  enter: { at: number; dur: number; p0: number } | null; bandaged: boolean; idleLines: string[];
  sackValue: number; sackMult: number; catchText: string; tier: number;
}

/** Everything the HUD shows, derived from the events played so far. */
export interface HeistState { sack: number; mult: number; golden: number; total: number; bonus: boolean; heist: number; heists: number; lastWin: number | null; capped: boolean }
export function heistState(events: BookEvent[], upto = events.length): HeistState {
  const state: HeistState = { sack: 0, mult: 1, golden: 0, total: 0, bonus: false, heist: 0, heists: 0, lastWin: null, capped: false };
  for (const e of events.slice(0, upto)) {
    if (e.type === 'grab') { state.sack = e.sack; state.mult = e.mult; if (e.egg === 'golden' && !state.bonus) state.golden++; if (e.heists) state.heists = e.heists; }
    else if (e.type === 'wake' || e.type === 'cap') { state.total = e.total; state.lastWin = e.win; state.sack = 0; if (!state.bonus) state.mult = 1; state.capped = e.type === 'cap'; }
    else if (e.type === 'bonus') { state.bonus = true; state.heists = e.heists; state.mult = 1; state.golden = 0; }
    else if (e.type === 'heist') { state.heist = e.n; state.heists = e.of; state.mult = e.mult; state.sack = 0; state.lastWin = null; }
  }
  return state;
}
/** Celebration tier from the total win as a multiple of what the round cost. */
export function winTier(payout: number, cost: number, capped: boolean) {
  const x = payout / 100 / cost;
  return capped ? 4 : x >= 250 ? 3 : x >= 50 ? 2 : x >= 10 ? 1 : x > 0 ? 0 : -1;
}
const fmtX = (hundredths: number) => `${(hundredths / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}×`;

export interface PlayHooks {
  progress: (next: number) => Promise<void>;
  hud: (state: HeistState) => void;
  banner: (kind: 'bonus' | 'extra' | 'heistWin' | 'cap', state: HeistState) => void;
  final: (payout: number, tier: number, celebrateMs: number) => void;
}

export class Presentation {
  private view: View = {
    phase: 'IDLE', level: 0, multiplier: 1, dangerFrac: 0, stack: [], speed: 0.5, reveal: null, grab: null,
    popAt: -1, catchAt: -1, catchDur: 380, cashAt: -1, cashDur: 1500, bustAt: -1, bustDur: 2200, bustEgg: 'normal',
    enter: null, bandaged: false, idleLines: ["Psst! Let's steal some eggs.", "Shhh… he's asleep.", 'Fill the sack before he wakes!'],
    sackValue: 0, sackMult: 1, catchText: '', tier: 0,
  };
  readonly audio = createAudio();
  private renderer: ReturnType<typeof createRenderer>;
  private speed = 1;
  constructor(canvas: HTMLCanvasElement) {
    this.renderer = createRenderer(canvas);
    const resize = () => this.renderer.resize();
    window.addEventListener('resize', resize); window.visualViewport?.addEventListener('resize', resize);
    void document.fonts.ready.then(resize);
    this.renderer.resize(); this.renderer.start(() => this.view);
  }
  setSpeed(value: number, flags: Jurisdiction) {
    this.speed = flags.disabledTurbo ? 0 : flags.disabledSuperTurbo ? Math.min(value, 1) : value;
    this.view.speed = [1, 0.62, 0.36][this.speed] ?? 1;
  }
  setShake(on: boolean) { this.renderer.setShake(on); }
  private bonusPace = 1;   // Free Heists play a little quicker than normal rounds
  private ms(value: number, floor = 0) { return Math.max(floor * this.bonusPace, value * this.view.speed * this.bonusPace); }
  private resetHeist(mult: number) {
    Object.assign(this.view, { level: 0, stack: [], sackValue: 0, sackMult: mult, multiplier: 1, dangerFrac: 0, reveal: null, grab: null,
      popAt: -1, catchAt: -1, cashAt: -1, bustAt: -1, catchText: '' });
  }
  private async enter() {
    this.resetHeist(this.view.sackMult);
    Object.assign(this.view, { phase: 'IDLE', enter: { at: performance.now(), dur: this.ms(700, 350), p0: 0 }, bandaged: false });
    await pause(this.ms(700, 350));
  }
  private async reveal(cls: EggKind, grabNo: number, bonus: boolean) {
    const risk = Math.min(0.92, (bonus ? 0.1 : 0.18) + grabNo * (bonus ? 0.07 : 0.11));
    Object.assign(this.view, { phase: 'REVEAL', dangerFrac: risk, reveal: { cls, risk, at: performance.now() } });
    this.audio.setTension(risk);
    this.audio.play(cls === 'golden' ? 'revealGold' : cls === 'blue' || cls === 'mult' ? 'revealBlue' : 'reveal');
    await pause(this.ms(grabNo === 1 ? 560 : 380, 160));
  }
  private async grabEgg(e: Extract<BookEvent, { type: 'grab' }>, grabNo: number, state: HeistState) {
    await this.reveal(e.egg, grabNo, state.bonus);
    const windup = this.ms(320, 140), dur = this.ms(e.egg === 'golden' ? 640 : 520, 320);
    Object.assign(this.view, { phase: 'LAUNCHING', grab: { cls: e.egg, caught: true, at: performance.now(), windup, dur } });
    this.audio.play('grab'); await pause(windup + dur / 2);
    this.audio.play('launch'); this.audio.play('fall');
    await pause(dur / 2);
    const text = e.egg === 'mult' ? `×${e.mult}` : e.egg === 'golden'
      ? (state.bonus ? '+1 HEIST' : `GOLD ${Math.min(state.golden + 1, GOLDEN_TO_TRIGGER)}/${GOLDEN_TO_TRIGGER}`) : `+${fmtX(e.value)}`;
    Object.assign(this.view, { grab: null, reveal: null, level: this.view.level + 1, stack: [...this.view.stack, e.egg].slice(-3),
      sackValue: e.sack, sackMult: e.mult, catchText: text, catchAt: performance.now(), catchDur: this.ms(300, 200) });
    this.audio.play('catch'); this.audio.play(e.egg === 'mult' ? 'multUp' : e.egg === 'golden' ? 'golden' : 'collect');
    this.renderer.shake(e.egg === 'golden' || e.egg === 'mult' ? 7 : 3, 200);
    await pause(this.view.catchDur);
  }
  private async wake(e: Extract<BookEvent, { type: 'wake' }>, grabNo: number, bonus: boolean) {
    if (e.win === 0) {
      // reached for one more egg and the bubble popped: blasted off, empty-handed
      const cls = e.near ?? 'normal';
      await this.reveal(cls, grabNo, bonus);
      const windup = this.ms(320, 140), dur = this.ms(520, 320);
      Object.assign(this.view, { phase: 'LAUNCHING', grab: { cls, caught: false, at: performance.now(), windup, dur } });
      this.audio.play('grab'); await pause(windup + dur / 2);
      this.view.popAt = performance.now(); this.audio.play('pop'); this.renderer.shake(5, 180);
      await pause(dur / 2);
      Object.assign(this.view, { phase: 'CRACK', bustAt: performance.now(), bustDur: this.ms(2000, 1300), bustEgg: cls, reveal: null, grab: null });
      this.audio.stopEngine(); this.audio.play('roar'); this.renderer.shake(14, 460);
      await pause(380); this.audio.play('crack'); await pause(this.view.bustDur - 380);
      this.view.bandaged = true;
    } else {
      // the bubble pops with loot in the sack: the dino roars, the bandit bolts with the sack
      this.view.popAt = performance.now(); this.audio.play('pop'); this.renderer.shake(5, 180);
      await pause(this.ms(260, 140));
      const now = performance.now();
      Object.assign(this.view, { phase: 'ESCAPE', bustAt: now, bustDur: this.ms(1600, 1100), cashAt: now, cashDur: this.ms(1600, 1100), reveal: null, grab: null });
      this.audio.play('roar'); this.audio.play('escape'); this.renderer.shake(10, 380);
      await pause(this.view.cashDur);
    }
  }
  /** Animate a validated round from event `start` (resume), reporting progress, HUD state and the final win. */
  async play(events: BookEvent[], start: number, cost: number, flags: Jurisdiction, hooks: PlayHooks) {
    const started = performance.now();
    let state = heistState(events, start), grabNo = 0;
    this.bonusPace = state.bonus ? 0.75 : 1;
    this.renderer.setNight(state.bonus);
    this.resetHeist(state.mult);
    Object.assign(this.view, { phase: 'IDLE', enter: null, sackValue: state.sack, tier: 0 });
    hooks.hud(state);
    this.audio.resume(); if (start === 0) this.audio.play('sneak'); this.audio.startEngine();
    for (const e of events.slice(start)) {
      if (e.type === 'grab') { grabNo++; await this.grabEgg(e, grabNo, state); }
      else if (e.type === 'wake') { grabNo++; await this.wake(e, grabNo, state.bonus); grabNo = 0; }
      else if (e.type === 'cap') {
        Object.assign(this.view, { phase: 'CASHOUT', cashAt: performance.now(), cashDur: this.ms(1600, 1100), reveal: null, grab: null });
        this.audio.play('cashout'); this.audio.play('escape'); await pause(this.view.cashDur); grabNo = 0;
      } else if (e.type === 'bonus') {
        this.audio.stopEngine(); this.audio.play('bonusStart');
        hooks.banner('bonus', heistState(events, e.index + 1));
        await pause(this.ms(700, 400)); this.renderer.setNight(true); await pause(this.ms(1500, 900)); this.bonusPace = 0.75;
        this.audio.startEngine();
      } else if (e.type === 'heist') {
        this.view.sackMult = e.mult; await this.enter();
      } else {
        this.bonusPace = 1;
        const payout = e.amount, final = heistState(events);
        const tier = winTier(payout, cost, final.capped), celebrate = tier < 0 ? 0 : this.ms([1100, 2200, 3200, 4200, 5200][tier], 900);
        this.audio.stopEngine(); this.audio.setTension(Math.max(0, tier) / 4);
        hooks.final(payout, tier, celebrate);
        if (tier >= 0) {
          this.audio.play(tier >= 1 ? 'winBig' : 'winSmall');
          Object.assign(this.view, { phase: 'CELEBRATE', tier, cashAt: performance.now(), popAt: -1, enter: null, bandaged: false });
          await pause(celebrate);
        }
      }
      const previous = state;
      state = heistState(events, e.index + 1);
      hooks.hud(state);
      if ((e.type === 'wake' || e.type === 'cap') && e.win > 0) hooks.banner(e.type === 'cap' ? 'cap' : 'heistWin', state);
      if (e.type === 'grab' && state.bonus && state.heists > previous.heists) hooks.banner('extra', state);
      await hooks.progress(e.index + 1);
    }
    if (start === events.length) { const s = heistState(events); hooks.final(s.total, winTier(s.total, cost, s.capped), 0); }
    const minimum = (flags.minimumRoundDuration ?? 0) * 1000;
    if (performance.now() - started < minimum) await pause(minimum - (performance.now() - started));
  }
  idle() {
    this.audio.stopEngine(); this.renderer.setNight(false);
    this.resetHeist(1);
    Object.assign(this.view, { phase: 'IDLE', tier: 0, enter: { at: performance.now(), dur: 900, p0: 0 } });
  }
  stopAudio() { this.audio.stopEngine(); }
}
