import { createRenderer } from '../../client/visuals/render.js';
import { createAudio } from '../../client/visuals/audio.js';
import { TIMINGS, dangerFromMult, type EggClass } from '../../shared/config.js';
import { type BookEvent, type EggEvent, payoutOf } from '../events.js';
import type { Jurisdiction } from '../rgs.js';

const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
interface View {
  phase: string; level: number; multiplier: number; dangerFrac: number; stack: EggClass[]; speed: number;
  reveal: { cls: EggClass; risk: number; at: number } | null;
  grab: { cls: EggClass; caught: boolean; at: number; windup: number; dur: number } | null;
  popAt: number; catchAt: number; catchDur: number; cashAt: number; cashDur: number; bustAt: number; bustDur: number; bustEgg: EggClass;
  enter: { at: number; dur: number; p0: number } | null; bandaged: boolean; idleLines: string[];
}
export class Presentation {
  private view: View = {
    phase: 'IDLE', level: 0, multiplier: 1, dangerFrac: 0, stack: [], speed: 0.5, reveal: null, grab: null,
    popAt: -1, catchAt: -1, catchDur: 380, cashAt: -1, cashDur: 1500, bustAt: -1, bustDur: 2200, bustEgg: 'normal',
    enter: null, bandaged: false, idleLines: ["Psst! Let's steal some eggs.", "Shhh… he's asleep.", 'One more sneaky heist!'],
  };
  readonly audio = createAudio();
  private renderer: ReturnType<typeof createRenderer>;
  private speed = 1;
  constructor(canvas: HTMLCanvasElement) {
    this.renderer = createRenderer(canvas);
    this.renderer.setLootGlyph(''); // no "$" until the launch is known not to be social play
    const resize = () => this.renderer.resize();
    window.addEventListener('resize', resize); window.visualViewport?.addEventListener('resize', resize);
    void document.fonts.ready.then(resize);
    this.renderer.resize(); this.renderer.start(() => this.view);
  }
  setSpeed(value: number, flags: Jurisdiction) {
    this.speed = flags.disabledTurbo ? 0 : flags.disabledSuperTurbo ? Math.min(value, 1) : value;
    this.view.speed = [1, 0.5, 0.28][this.speed] ?? 1;
  }
  setShake(on: boolean) { this.renderer.setShake(on); }
  private scaled(ms: number, floor = 0) { return Math.max(floor, ms * this.view.speed); }
  private bank(egg: EggEvent) {
    this.view.level = egg.level; this.view.multiplier = egg.toMult;
    this.view.stack.push(egg.cls); this.view.dangerFrac = dangerFromMult(egg.toMult);
  }
  async play(events: BookEvent[], start: number, flags: Jurisdiction, onProgress: (next: number) => Promise<void>, onFinal: (payout: number) => void) {
    const started = performance.now();
    Object.assign(this.view, { phase: 'REVEAL', level: 0, multiplier: 1, dangerFrac: 0, stack: [], reveal: null, grab: null,
      popAt: -1, catchAt: -1, cashAt: -1, bustAt: -1, enter: null });
    for (const event of events.slice(0, start)) if (event.type === 'egg' && event.caught) this.bank(event);
    this.audio.resume(); this.audio.play('sneak'); this.audio.startEngine();
    for (const event of events.slice(start)) {
      if (event.type === 'finalWin') {
        const payout = payoutOf(events);
        this.audio.stopEngine(); this.audio.setTension(0); onFinal(payout);
        if (payout > 0) {
          Object.assign(this.view, { phase: 'CASHOUT', cashAt: performance.now(), cashDur: this.scaled(TIMINGS.cashoutAnimMs, 1100), reveal: null, grab: null, bandaged: false });
          this.audio.play('cashout'); this.audio.play('escape');
          await pause(this.view.cashDur);
        } else {
          const failed = events.find(e => e.type === 'egg' && !e.caught) as EggEvent;
          Object.assign(this.view, { phase: 'CRACK', bustAt: performance.now(), bustDur: this.scaled(TIMINGS.failAnimMs, 1500), bustEgg: failed.cls, reveal: null, grab: null });
          if (this.view.popAt < 0) this.view.popAt = performance.now();
          this.audio.play('roar'); this.renderer.shake(14, 460);
          await pause(420); this.audio.play('crack'); await pause(this.view.bustDur - 420);
          this.view.bandaged = true;
        }
      } else {
        this.view.phase = 'REVEAL';
        this.view.reveal = { cls: event.cls, risk: event.cls === 'golden' ? 0.65 : event.cls === 'blue' ? 0.35 : 0.1, at: performance.now() };
        this.audio.play(event.cls === 'golden' ? 'revealGold' : event.cls === 'blue' ? 'revealBlue' : 'reveal');
        await pause(this.scaled(event.level === 1 ? TIMINGS.firstEggBeatMs : TIMINGS.revealInMs, 180));
        const windup = this.scaled(TIMINGS.eggWindupMs, 130), dur = this.scaled(TIMINGS.eggFlightMs + (event.cls === 'golden' ? TIMINGS.goldenFlightBonusMs : 0), 360);
        this.view.phase = 'LAUNCHING'; this.view.grab = { cls: event.cls, caught: event.caught, at: performance.now(), windup, dur };
        this.audio.play('grab'); await pause(windup + dur / 2);
        if (event.caught) { this.audio.play('launch'); this.audio.play('fall'); }
        else { this.view.popAt = performance.now(); this.audio.play('pop'); this.renderer.shake(5, 180); }
        await pause(dur / 2); this.view.grab = null; this.view.reveal = null;
        if (event.caught) {
          this.bank(event); this.view.catchAt = performance.now(); this.view.catchDur = this.scaled(TIMINGS.catchPopMs, 220);
          this.audio.play('catch'); this.audio.play('multiplierUp'); this.audio.setTension(this.view.dangerFrac);
          this.renderer.shake(event.cls === 'golden' ? 9 : event.cls === 'blue' ? 5 : 3, 220);
          await pause(this.view.catchDur);
        }
      }
      await onProgress(event.index + 1);
    }
    if (start === events.length) onFinal(payoutOf(events));
    const minimum = (flags.minimumRoundDuration ?? 0) * 1000;
    if (performance.now() - started < minimum) await pause(minimum - (performance.now() - started));
  }
  setLootGlyph(glyph: string) { this.renderer.setLootGlyph(glyph); }
  idle() {
    this.audio.stopEngine();
    Object.assign(this.view, { phase: 'IDLE', level: 0, multiplier: 1, stack: [], reveal: null, grab: null, popAt: -1,
      catchAt: -1, cashAt: -1, bustAt: -1, dangerFrac: 0, enter: { at: performance.now(), dur: 900, p0: 0 } });
  }
  stopAudio() { this.audio.stopEngine(); }
}
