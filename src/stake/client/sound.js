
/* =============================================================================
 * AUDIO  —  fully synthesized cues via the Web Audio API (no asset files).
 *
 * Every sound is generated procedurally so the prototype ships with zero binary
 * dependencies. Intensity scales with the current egg level (see setTension()):
 * the catch "ping" climbs in pitch and a heartbeat fades in as danger rises.
 * mute() / unmute() cut the master gain.
 * ========================================================================== */

function createAudio() {
  let ctx = null;
  let master = null;      // final output gain (post-limiter)
  let dry = null;         // dry bus -> limiter
  let wet = null;         // reverb return -> limiter (light — keeps it punchy)
  let verb = null;
  let muted = false;
  let music = true;       // background tiptoe bed on/off (independent of master mute)
  let tension = 0;        // 0..1, driven by the game (level / maxLevel)
  let engine = null;      // cheeky "tiptoe" sneak loop that speeds up with danger

  function ensure() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();

    // A gentle limiter so the goofy stacked cues stay punchy, never harsh.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12; comp.knee.value = 24;
    comp.ratio.value = 3.2; comp.attack.value = 0.003; comp.release.value = 0.2;

    master = ctx.createGain();
    master.gain.value = 0.9;
    comp.connect(master).connect(ctx.destination);

    dry = ctx.createGain(); dry.gain.value = 1.0; dry.connect(comp);
    wet = ctx.createGain(); wet.gain.value = 0.6;   // just a touch of room
    verb = ctx.createConvolver(); verb.buffer = makeImpulse(1.2, 3.2);
    verb.connect(wet).connect(comp);
  }

  function makeImpulse(seconds, decay) {
    const rate = ctx.sampleRate, len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  // Browsers require a user gesture before audio can start.
  function resume() {
    ensure();
    if (ctx.state === 'suspended') ctx.resume();
  }

  function now() { return ctx.currentTime; }

  function sendVerb(node, amt) { if (amt > 0) { const s = ctx.createGain(); s.gain.value = amt; node.connect(s); s.connect(verb); } }

  // One oscillator voice. `verbAmt` (0..1) sends a copy into the reverb bus.
  function tone({ freq = 440, dur = 0.15, type = 'sine', gain = 0.3, attack = 0.005, decay = null, slideTo = null, when = 0, verbAmt = 0.12, detune = 0 }) {
    if (!ctx || muted) return;
    const t0 = now() + when;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.detune.value = detune;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + (decay ?? dur));
    osc.connect(g); g.connect(dry); sendVerb(g, verbAmt);
    osc.start(t0);
    osc.stop(t0 + (decay ?? dur) + 0.02);
  }

  function noise({ dur = 0.2, gain = 0.3, type = 'highpass', freq = 800, when = 0, verbAmt = 0.08 }) {
    if (!ctx || muted) return;
    const t0 = now() + when;
    const frames = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, frames, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < frames; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter).connect(g); g.connect(dry); sendVerb(g, verbAmt);
    src.start(t0);
    src.stop(t0 + dur);
  }

  // Cartoon rubber-band BOING — pitch springs and wobbles as it settles.
  function boing({ base = 180, dur = 0.3, gain = 0.22, when = 0, wob = 7, type = 'sine' }) {
    if (!ctx || muted) return;
    const t0 = now() + when;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    const N = 40, curve = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const p = i / (N - 1), env = Math.pow(1 - p, 1.4);
      curve[i] = base * (1 + env * Math.sin(p * wob * Math.PI) * 1.3) + 40;
    }
    osc.frequency.setValueCurveAtTime(curve, t0, dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(dry); sendVerb(g, 0.16);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }

  // The all-time comedy fail: womp — womp — womp — wooomp.
  function sadTrombone() {
    if (!ctx || muted) return;
    const notes = [311.13, 293.66, 277.18, 246.94]; // Eb4 D4 C#4 B3, walking down
    notes.forEach((f, i) => {
      const when = i * 0.26, long = i === notes.length - 1, d = long ? 0.55 : 0.26;
      // brassy sawtooth bent downward = the "waaah"
      tone({ freq: f * 1.05, slideTo: f * 0.9, dur: d, type: 'sawtooth', gain: 0.2, when, verbAmt: 0.12, attack: 0.02, detune: 6 });
      // body an octave below so it sounds like an actual trombone, not a beep
      tone({ freq: f * 0.5 * 1.05, slideTo: f * 0.5 * 0.9, dur: d, type: 'triangle', gain: 0.13, when, verbAmt: 0.1, attack: 0.02 });
    });
  }

  // Warm, rounded pizzicato pluck (filtered — NOT a raw chiptune blip). Used for
  // the sneaking bassline so the bed sounds playful-tense instead of pixelly.
  function pluck({ freq = 220, dur = 0.18, gain = 0.12, when = 0, verbAmt = 0.08 }) {
    if (!ctx || muted) return;
    const t0 = now() + when;
    const osc = ctx.createOscillator(); osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq * 1.03, t0);
    osc.frequency.exponentialRampToValueAtTime(freq, t0 + 0.05);  // tiny pitch drop = plucky
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 1;
    lp.frequency.setValueAtTime(freq * 6 + 500, t0);
    lp.frequency.exponentialRampToValueAtTime(freq * 2 + 200, t0 + dur);  // mellows as it decays
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(lp).connect(g); g.connect(dry); sendVerb(g, verbAmt);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }

  /* ---------------------- tense-but-fun background bed ----------------------
   * Two layers, both danger-reactive:
   *   1) a smooth warm PAD (low filtered drone) that swells and brightens as the
   *      basket fills — this is the *tension*, and it's rounded, not bleepy.
   *   2) a springy pizzicato SNEAK bassline that scampers faster with danger —
   *      this is the *fun*. Together: comedic suspense, like a cartoon heist. */
  function startEngine() {
    if (!ctx || muted || !music || engine) return;
    const oscA = ctx.createOscillator(); oscA.type = 'triangle'; oscA.frequency.value = 55;
    const oscB = ctx.createOscillator(); oscB.type = 'sine'; oscB.frequency.value = 82.41; oscB.detune.value = -7;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 240; lp.Q.value = 4;
    const pg = ctx.createGain(); pg.gain.value = 0.0001;
    oscA.connect(lp); oscB.connect(lp); lp.connect(pg); pg.connect(dry); sendVerb(pg, 0.25);
    oscA.start(); oscB.start();
    engine = { oscA, oscB, lp, pg, timer: null, i: 0 };
    applyPad();
    scheduleTiptoe();
  }
  function applyPad() {
    if (!engine || !ctx) return;
    const T = now();
    const lvl = muted ? 0.0001 : 0.02 + tension * 0.07;   // pad swells with danger
    const cut = 220 + tension * 720;                       // and opens up (tenser)
    engine.pg.gain.cancelScheduledValues(T); engine.pg.gain.linearRampToValueAtTime(lvl, T + 0.4);
    engine.lp.frequency.cancelScheduledValues(T); engine.lp.frequency.linearRampToValueAtTime(cut, T + 0.4);
  }
  function scheduleTiptoe() {
    if (!engine || !ctx) return;
    if (engine.timer) clearInterval(engine.timer);
    const interval = Math.max(110, 320 - tension * 190);   // scampers as danger climbs
    engine.timer = setInterval(() => {
      if (muted || !engine) return;
      const walk = [0, 3, 7, 10, 7, 3];                    // creeping little riff
      const semis = walk[engine.i % walk.length] + Math.round(tension * 4);
      const f = 130.81 * Math.pow(2, semis / 12);
      pluck({ freq: f, dur: 0.16, gain: 0.085 + tension * 0.045, verbAmt: 0.06 });
      // a soft "tick" on the beat once it gets tense — clock-ticking suspense
      if (tension > 0.55 && engine.i % 2 === 0) noise({ dur: 0.03, gain: 0.04 + tension * 0.05, freq: 2400, type: 'bandpass', verbAmt: 0.04 });
      engine.i++;
    }, interval);
  }
  function stopEngine() {
    if (!engine) return;
    const e = engine; engine = null;
    if (e.timer) clearInterval(e.timer);
    const T = now();
    e.pg.gain.cancelScheduledValues(T);
    e.pg.gain.setValueAtTime(Math.max(0.0002, e.pg.gain.value), T);
    e.pg.gain.linearRampToValueAtTime(0.0001, T + 0.25);
    e.oscA.stop(T + 0.3); e.oscB.stop(T + 0.3);
  }

  const cues = {
    click() { tone({ freq: 660, dur: 0.05, type: 'square', gain: 0.1, verbAmt: 0 }); tone({ freq: 990, dur: 0.04, type: 'square', gain: 0.05, when: 0.02, verbAmt: 0 }); },

    sneak() {
      // "heh-heh, here we go" — a cheeky warm descending pizzicato, then a boing
      [0, -2, -4].forEach((s, i) => pluck({ freq: 330 * Math.pow(2, s / 12), dur: 0.16, gain: 0.15, when: i * 0.11, verbAmt: 0.08 }));
      boing({ base: 150, dur: 0.26, gain: 0.16, when: 0.34 });
    },

    launch() {
      // the throw: quick rising slide-whistle "wheee!"
      tone({ freq: 400, slideTo: 1500, dur: 0.22, type: 'sine', gain: 0.16, attack: 0.01, verbAmt: 0.14 });
    },

    fall() {
      // the arc coming down: falling whistle "wheeoo"
      tone({ freq: 1400, slideTo: 520, dur: 0.34, type: 'sine', gain: 0.12, when: 0.18, verbAmt: 0.1 });
    },

    catch() {
      // big juicy BOINK that climbs the ladder + a cork "pop" + a happy yip
      const step = Math.round(tension * 12);
      const base = 190 * Math.pow(2, step / 24);
      boing({ base, dur: 0.3, gain: 0.24, wob: 7 });
      noise({ dur: 0.03, gain: 0.16, freq: 2600, type: 'bandpass', verbAmt: 0.08 }); // pop
      tone({ freq: 900 * Math.pow(2, step / 24), slideTo: 1400 * Math.pow(2, step / 24), dur: 0.09, type: 'triangle', gain: 0.1, when: 0.04, verbAmt: 0.14 }); // yip
    },

    // bubbly cartoon counter blip, stepping up the scale
    multiplierUp() {
      const step = Math.round(tension * 12);
      const f = 700 * Math.pow(2, step / 20);
      tone({ freq: f, dur: 0.07, type: 'triangle', gain: 0.11, when: 0.06, verbAmt: 0.12 });
      tone({ freq: f * 1.5, dur: 0.05, type: 'sine', gain: 0.06, when: 0.06, verbAmt: 0.1 });
    },

    wobble() {
      // giant egg jelly-wobble "wub-wub-wub" + a heavy boing
      for (let i = 0; i < 4; i++) tone({ freq: 120 + (i % 2) * 45, dur: 0.1, type: 'sine', gain: 0.16, when: i * 0.08, verbAmt: 0.04 });
      boing({ base: 90, dur: 0.4, gain: 0.2, when: 0.3, wob: 5 });
    },

    cashout() {
      // KA-CHING! cash register + goofy kazoo fanfare + coin sparkles
      noise({ dur: 0.04, gain: 0.14, freq: 3200, type: 'highpass' });                // "cha"
      tone({ freq: 1568, dur: 0.5, type: 'triangle', gain: 0.2, when: 0.03, verbAmt: 0.35 }); // "ching"
      tone({ freq: 2093, dur: 0.5, type: 'triangle', gain: 0.16, when: 0.07, verbAmt: 0.35 });
      // happy kazoo run up
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone({ freq: f, dur: 0.18, type: 'square', gain: 0.12, when: 0.18 + i * 0.09, verbAmt: 0.18 }));
      tone({ freq: 1318.5, dur: 0.55, type: 'triangle', gain: 0.16, when: 0.56, verbAmt: 0.45 }); // "taa-daa!"
      for (let i = 0; i < 6; i++) tone({ freq: 1800 + Math.random() * 1300, dur: 0.08, type: 'sine', gain: 0.055, when: 0.1 + Math.random() * 0.6, verbAmt: 0.3 }); // coins
    },

    escape() {
      // comedic getaway: coconut-clop gallop + a "zip" as he bolts
      for (let i = 0; i < 6; i++) tone({ freq: 90 + (i % 2) * 22, dur: 0.06, type: 'square', gain: 0.12, when: i * 0.09, verbAmt: 0.02 });
      tone({ freq: 300, slideTo: 1200, dur: 0.3, type: 'sawtooth', gain: 0.11, when: 0.16, verbAmt: 0.14 });
    },

    crack() {
      // THE SAD TROMBONE — the funny fail — plus a little splat underneath
      sadTrombone();
      noise({ dur: 0.12, gain: 0.2, freq: 500, type: 'lowpass' });
    },

    // egg REVEAL stingers — the "here's what's on offer" beat, one per class.
    reveal() {
      // normal: a soft, friendly two-note "ta-da" plink
      tone({ freq: 620, dur: 0.09, type: 'triangle', gain: 0.1, verbAmt: 0.14 });
      tone({ freq: 820, dur: 0.1, type: 'triangle', gain: 0.09, when: 0.07, verbAmt: 0.14 });
    },
    revealBlue() {
      // blue: a brighter, shimmery rising arpeggio — a little "ooh"
      [660, 880, 1100].forEach((f, i) => tone({ freq: f, dur: 0.11, type: 'triangle', gain: 0.1, when: i * 0.06, verbAmt: 0.2 }));
      tone({ freq: 2200, dur: 0.14, type: 'sine', gain: 0.04, when: 0.14, verbAmt: 0.3 }); // sparkle tail
    },
    revealGold() {
      // golden: a suspended, tempting bell chime + slow shimmer — "…do it."
      tone({ freq: 784, dur: 0.5, type: 'triangle', gain: 0.14, verbAmt: 0.4 });
      tone({ freq: 1175, dur: 0.5, type: 'triangle', gain: 0.1, when: 0.05, verbAmt: 0.4 });
      tone({ freq: 1568, dur: 0.6, type: 'sine', gain: 0.07, when: 0.14, verbAmt: 0.45 });
      for (let i = 0; i < 4; i++) tone({ freq: 2000 + Math.random() * 1400, dur: 0.09, type: 'sine', gain: 0.04, when: 0.1 + Math.random() * 0.4, verbAmt: 0.35 });
    },

    grab() {
      // a sneaky little "fwip" as the hand darts in
      tone({ freq: 520, slideTo: 980, dur: 0.08, type: 'triangle', gain: 0.09, verbAmt: 0.05 });
    },

    pop() {
      // the snot bubble bursts: wet "plip" + a tiny splash
      tone({ freq: 360, slideTo: 1500, dur: 0.07, type: 'sine', gain: 0.24, verbAmt: 0.08 });
      noise({ dur: 0.06, gain: 0.16, freq: 1800, type: 'bandpass', verbAmt: 0.05 });
    },

    roar() {
      // cartoon dino ROAR: gritty growl bending down, with a rumble underneath
      noise({ dur: 0.9, gain: 0.26, freq: 650, type: 'lowpass', verbAmt: 0.22 });
      tone({ freq: 160, slideTo: 72, dur: 0.85, type: 'sawtooth', gain: 0.22, attack: 0.03, verbAmt: 0.2 });
      tone({ freq: 240, slideTo: 100, dur: 0.8, type: 'square', gain: 0.09, attack: 0.03, verbAmt: 0.2, detune: 18 });
    },

    // Collect Heist cues
    collect() {
      // a bright "plink" into the sack, pitched up with the sack's size
      const f = 880 * Math.pow(2, Math.round(tension * 10) / 12);
      tone({ freq: f, dur: 0.07, type: 'triangle', gain: 0.12, verbAmt: 0.2 });
      tone({ freq: f * 1.5, dur: 0.09, type: 'sine', gain: 0.07, when: 0.05, verbAmt: 0.25 });
    },
    multUp() {
      // power-up: a fast rising arpeggio and a shimmer
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => tone({ freq: f, dur: 0.1, type: 'square', gain: 0.07, when: i * 0.045, verbAmt: 0.2 }));
      tone({ freq: 2093, dur: 0.3, type: 'sine', gain: 0.05, when: 0.22, verbAmt: 0.4 });
    },
    golden() {
      // a warm bell with sparkles
      tone({ freq: 1046.5, dur: 0.6, type: 'triangle', gain: 0.13, verbAmt: 0.45 });
      tone({ freq: 1568, dur: 0.6, type: 'sine', gain: 0.08, when: 0.06, verbAmt: 0.45 });
      for (let i = 0; i < 5; i++) tone({ freq: 2200 + Math.random() * 1500, dur: 0.07, type: 'sine', gain: 0.04, when: 0.08 + i * 0.07, verbAmt: 0.4 });
    },
    bonusStart() {
      // Free Heists: a sneaky-grand fanfare that settles into a lullaby chord
      [392, 523.25, 659.25, 783.99].forEach((f, i) => tone({ freq: f, dur: 0.22, type: 'square', gain: 0.1, when: i * 0.12, verbAmt: 0.25 }));
      [523.25, 659.25, 783.99, 1046.5].forEach(f => tone({ freq: f, dur: 1.2, type: 'triangle', gain: 0.07, when: 0.55, verbAmt: 0.55 }));
      boing({ base: 140, dur: 0.4, gain: 0.14, when: 0.5 });
    },
    winSmall() {
      tone({ freq: 1318.5, dur: 0.3, type: 'triangle', gain: 0.12, verbAmt: 0.35 });
      tone({ freq: 1760, dur: 0.35, type: 'triangle', gain: 0.1, when: 0.08, verbAmt: 0.35 });
    },
    winBig() {
      // fanfare that grows with the win tier
      const n = 4 + Math.round(tension * 4);
      for (let i = 0; i < n; i++) tone({ freq: 523.25 * Math.pow(2, [0, 4, 7, 12, 16, 19, 24, 28][i] / 12), dur: 0.2, type: 'square', gain: 0.1, when: i * 0.09, verbAmt: 0.25 });
      tone({ freq: 1046.5 * Math.pow(2, Math.round(tension * 4) / 12), dur: 0.9, type: 'triangle', gain: 0.14, when: n * 0.09, verbAmt: 0.5 });
      for (let i = 0; i < 10; i++) tone({ freq: 1800 + Math.random() * 1800, dur: 0.08, type: 'sine', gain: 0.045, when: 0.1 + Math.random() * 1.0, verbAmt: 0.35 });
    },
    tick() { tone({ freq: 1500 + Math.random() * 300, dur: 0.025, type: 'square', gain: 0.035, verbAmt: 0 }); },

    cluck() {
      // goofy Cluckasaurus squawk "buh-KAWK!" — angrier = higher & faster
      const p = 1 + tension * 0.5;
      tone({ freq: 420 * p, slideTo: 560 * p, dur: 0.08, type: 'sawtooth', gain: 0.14 });
      tone({ freq: 700 * p, slideTo: 480 * p, dur: 0.13, type: 'square', gain: 0.14, when: 0.09 });
      tone({ freq: 260, dur: 0.1, type: 'triangle', gain: 0.1, when: 0.02 }); // gurgle
    },
  };

  function play(name) {
    if (!ctx) return;
    (cues[name] || (() => {}))();
  }

  function setTension(t) {
    tension = Math.max(0, Math.min(1, t));
    applyPad();         // swell/brighten the suspense pad
    scheduleTiptoe();   // re-time the sneak loop to the new danger level
  }

  // No heartbeat in the funny build — the tiptoe carries the tension. Kept as a
  // safe no-op so existing call sites (audio.stopHeartbeat()) still work.
  function stopHeartbeat() {}

  function setMuted(m) {
    muted = m;
    if (master) master.gain.value = m ? 0 : 0.9;
    applyPad();
  }

  function setMusic(on) { music = !!on; if (!music) stopEngine(); }

  return { resume, play, setTension, setMuted, setMusic, stopHeartbeat, startEngine, stopEngine, isMuted: () => muted, isMusic: () => music };
}


export { createAudio };
