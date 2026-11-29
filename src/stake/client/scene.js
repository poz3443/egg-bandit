import { MATH, TIMINGS, EGG_CLASSES } from '../../shared/config.js';

/* =============================================================================
 * STAKE SCENE — the Stake build's fork of the original renderer (src/client/visuals/render.js stays untouched for
 * the original game). Adds the Collect Heist presentation: multiplier eggs, value pop-ups, the wake-and-escape and
 * celebration sequences, a night sky for Free Heists, pose crossfades, anticipation and secondary motion.
 *
 * RENDER  —  bold "sticker" cartoon renderer (thick ink outlines, cel shading).
 *
 * The story on stage, readable in half a second on a phone:
 *   • A big green dino naps on its nest in sunglasses. Its SNOT BUBBLE is the
 *     tension meter: the riskier the revealed egg, the bigger and wobblier it is.
 *   • A masked caveman burglar crouches by the nest and yoinks eggs into a sack
 *     that swells with the multiplier.
 *   • CASH OUT → he sprints off with the loot while the dino snores on.
 *   • BUST → the bubble POPS, the shades fly off, the dino ROARS and blasts him
 *     into the sky. The sack drops and the eggs go splat.
 *
 * Static scenery is painted once into an offscreen canvas on resize; only the
 * characters, particles and text are drawn per frame. Every animation is
 * derived from timestamps in the view (see main.js), so the renderer never
 * touches game state and a frame can be drawn at any time.
 *
 * Public interface:  createRenderer(canvas) -> { resize, start, stop, shake, forceDraw }
 * ========================================================================== */

let W = 1280, H = 720, L = null;   // CSS-pixel canvas size + current layout
const INK = '#2a1b14';
const TAU = Math.PI * 2;

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const clamp01 = (x) => clamp(x, 0, 1);
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeIn = (t) => t * t;
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const easeOutBack = (t) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const seg = (t, a, b) => clamp01((t - a) / (b - a));   // progress of t through [a, b]
// Compact multiplier text so big wins never overflow: 7.34× · 128.4× · 3,204×
const fmtMult = (m) => (m < 100 ? m.toFixed(2) : m < 1000 ? m.toFixed(1) : Math.round(m).toLocaleString('en-US')) + '×';
const tierColor = (m) => (m < 2 ? '#7be06a' : m < 5 ? '#ffd23f' : m < 20 ? '#ff9a3c' : '#ff5ea8');
function rgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
const mix = (a, b, t) => { const pa = rgb(a), pb = rgb(b); return `rgb(${Math.round(lerp(pa[0], pb[0], t))},${Math.round(lerp(pa[1], pb[1], t))},${Math.round(lerp(pa[2], pb[2], t))})`; };

const PAL = {
  dino: '#62c74e', dinoSh: '#3f9a3b', dinoDk: '#2d7a2c',
  belly: '#fcefc6', bellySh: '#e8cd8f',
  spike: '#ffa53f', spikeSh: '#e0701f',
  mouth: '#6e1f2c', tongue: '#ff7f91', tooth: '#fffdf5',
  skin: '#f7c08b', skinSh: '#dc9462', nose: '#f2a47a',
  hair: '#3a2417', hairSh: '#24160d', mask: '#211a19',
  tunic: '#f3aa3c', tunicSh: '#cf842a', spot: '#6d3e18',
  bone: '#f6eedb', boneSh: '#d6c7a3',
  sack: '#cf9f5f', sackSh: '#a5763b', sackIn: '#4f3219', patch: '#ecca92',
  straw: '#e0ab47', strawSh: '#b27a2a', strawLt: '#f6d27a', nestIn: '#7a4f24',
};
const EGG = {
  normal: { base: '#fff7e6', sh: '#e6cfa6', mark: '#d9ba8b' },
  blue:   { base: '#5a9cff', sh: '#2f67d6', mark: '#dbe9ff' },
  golden: { base: '#ffd540', sh: '#e2930f', mark: '#fff6b8' },
  mult:   { base: '#c77dff', sh: '#8b3fd6', mark: '#ffffff' },
};

// Deterministic scatter so the scenery is stable between frames and resizes.
function seeded(seed, n, make) {
  let s = seed >>> 0;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  return Array.from({ length: n }, () => make(rnd));
}
const TUFTS = seeded(7, 30, (r) => ({ x: r(), y: r(), s: 0.6 + r() * 0.7 }));
const FLOWERS = seeded(9, 12, (r) => ({ x: r(), y: r(), c: r() }));
const PEBBLES = seeded(13, 8, (r) => ({ x: r(), y: r(), s: 0.5 + r() * 0.7 }));
const CLOUDS = seeded(21, 4, (r) => ({ x: r(), y: r(), s: 0.7 + r() * 0.6, v: 0.5 + r() * 0.7 }));
const STARS = seeded(41, 46, (r) => ({ x: r(), y: r(), b: r() }));
const STRAW = seeded(31, 54, (r) => ({ x: r() * 2 - 1, y: r(), a: (r() - 0.5) * 1.1, l: 8 + r() * 11, c: r() }));

// Hand-placed body landmarks (dino-local units; the dino faces left).
const BACK_SPIKES = [[-3, -150, 17, -0.35], [27, -151, 20, 0.0], [55, -142, 20, 0.4], [78, -123, 18, 0.8], [92, -99, 15, 1.2]];
const TAIL_SPIKES = [[32, -28, 12, 0.05], [68, -27, 11, 0.2], [94, -33, 9, 0.6]];
const NEST_EGGS = [[-66, 11, 'normal', -0.25], [-34, 9, 'blue', 0.08], [-2, 14, 'normal', 0.0], [31, 9, 'golden', -0.1], [63, 11, 'normal', 0.22]];
const SPOTS = [[-12, -66, 4.2, 3], [6, -72, 3.4, 2.4], [15, -55, 4.4, 3.2], [-3, -48, 3.8, 2.8], [-17, -42, 3.2, 2.4], [9, -38, 3.6, 2.6], [20, -69, 2.8, 2], [-20, -58, 2.6, 2], [-6, -78, 2.6, 2]];
const IDLE_LINES = ["Psst! Let's steal some eggs.", "Shhh… he's asleep.", 'Cash out before he wakes!'];
const CATCH_WORDS = ['YOINK!', 'SWIPED!', 'GOTCHA!', 'MINE!', 'SNEAKY!'];

/* ---------------------------------------------------------------------------
 * LAYOUT — everything is positioned inside the "stage": the band of canvas
 * between the top HUD and the bottom tray. Portrait stacks the multiplier over
 * the characters; landscape gives the dino room to dominate.
 * ------------------------------------------------------------------------- */
function computeLayout(w, h, insetTop, insetBot) {
  const portrait = h > w * 1.02;
  const top = insetTop, bot = Math.max(insetTop + 150, h - insetBot);
  const sh = bot - top;
  const o = { portrait, top, bot, sh };
  if (portrait) {
    o.s = clamp(Math.min(w / 405, sh / 440), 0.5, 1.7);
    o.floorY = bot - clamp(sh * 0.05, 10, 40);
    o.nestX = w * 0.665;
    o.horizonY = top + sh * 0.40;
    o.multY = top + clamp(sh * 0.1, 46, 90);
    o.multScale = clamp(w / 430, 0.66, 1.3);
    o.sun = { x: w * 0.84, y: top + sh * 0.22 };
    o.volcano = { x: w * 0.2, w: 118, h: 92 };
  } else {
    o.s = clamp(Math.min(sh / 405, w / 820), 0.4, 1.9);
    o.floorY = bot - clamp(sh * 0.06, 10, 50);
    o.nestX = w * 0.585;
    o.horizonY = top + sh * 0.44;
    o.multY = top + clamp(sh * 0.12, 46, 110);
    o.multScale = clamp(sh / 470, 0.72, 1.5);
    o.sun = { x: w * 0.87, y: top + sh * 0.2 };
    o.volcano = { x: w * 0.21, w: 170, h: 128 };
  }
  o.multX = portrait ? w / 2 : w * 0.36;   // landscape: keep the numbers clear of the dino's head
  if (!portrait && sh < 330) {
    // short phone-landscape stage: the big numbers move to the open sky on the left
    o.multX = w * 0.22; o.multY = top + sh * 0.3; o.multScale = clamp(sh / 330, 0.55, 1);
  }
  const s = o.s;
  o.nest = { x: o.nestX, y: o.floorY - 34 * s };
  o.dino = { x: o.nest.x + 20 * s, y: o.nest.y + 2 * s, s };
  o.egg = { x: o.nest.x - 100 * s, y: o.nest.y - 16 * s };   // where the revealed egg sits
  o.bandit = { x: o.egg.x - 74 * s, y: o.floorY, s: s * 1.1 };   // his spot beside the nest
  o.bannerY = o.multY + 6;
  return o;
}

function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const bg = document.createElement('canvas');   // cached scenery
  let dpr = 1;
  const parts = [], floats = [], rings = [];
  let shakeMag = 0, shakeUntil = 0, shakeX = 0, shakeY = 0;
  let running = false, getView = null, lastT = 0;
  const BUBBLE_MIN = 12, BUBBLE_SPAN = 32;
  const fx = { level: 0, popAt: -1, bustAt: -1, cashAt: -1, revealKey: '', dropped: false, sackDropped: false, twinkled: false, ringsFired: 0, bubbleR: BUBBLE_MIN, dustT: 0, shades: null, word: 0 };
  const bubbleRisk = () => clamp01((fx.bubbleR - BUBBLE_MIN) / BUBBLE_SPAN);
  const anchor = { hand: null, sack: null, sackMouth: null, sackR: 24, bubble: null, mouth: null, zzz: null, shades: null, shadesRot: 0 };
  let reduced = false;
  let night = false;     // Free Heists happen under the stars
  try { reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* ignore */ }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    W = Math.max(1, Math.round(rect.width));
    H = Math.max(1, Math.round(rect.height));
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    // The Stake stage is its own box: only small HUD stickers overlap it, so the scene gets almost all of it.
    const it = clamp(H * 0.09, 12, 60), ib = clamp(H * 0.03, 4, 18);
    L = computeLayout(W, H, it, ib);
    document.documentElement.style.setProperty('--banner-y', Math.round(L.bannerY) + 'px');
    document.documentElement.style.setProperty('--banner-x', Math.round(L.multX) + 'px');
    paintBackground();
  }

  let shakeOn = true;
  function setShake(on) { shakeOn = !!on; if (!shakeOn) shakeUntil = 0; }
  function shake(mag, durMs) {
    if (reduced || !shakeOn) return;
    shakeMag = Math.max(shakeMag, mag); shakeUntil = performance.now() + durMs;
  }

  function start(v) { getView = v; running = true; lastT = performance.now(); requestAnimationFrame(frame); }
  function stop() { running = false; }
  function frame(now) {
    if (!running) return;
    const dt = Math.min(48, now - lastT); lastT = now;
    try { draw(getView(), now, dt); }
    catch (err) { console.error('Egg Bandit render error (frame skipped):', err); }
    // Keep the loop alive even if a single frame threw.
    requestAnimationFrame(frame);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && running && getView) forceDraw();
    });
  }
  function forceDraw() {
    if (!getView) return;
    try { draw(getView(), performance.now(), 0); } catch (err) { console.error('Egg Bandit render error (forceDraw):', err); }
  }

  /* ------------------------------ helpers -------------------------------- */
  function toWorld(x, y) {
    const m = ctx.getTransform();
    return { x: (m.a * x + m.c * y + m.e) / dpr - shakeX, y: (m.b * x + m.d * y + m.f) / dpr - shakeY };
  }
  function ell(x, y, rx, ry, rot = 0) { ctx.beginPath(); ctx.ellipse(x, y, Math.max(0.01, rx), Math.max(0.01, ry), rot, 0, TAU); }
  function circ(x, y, r) { ctx.beginPath(); ctx.arc(x, y, Math.max(0.01, r), 0, TAU); }
  function rrect(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath(); ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function inkStroke(w, col = INK) { ctx.lineWidth = w; ctx.strokeStyle = col; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke(); }
  // Sticker cel-shading: fill in the shade tone, then the lit tone shifted up-left
  // (clipped), leaving a crisp shadow crescent on the lower-right. Then outline.
  function cel(path, base, shade, dx = -5, dy = -6, lw = 4, gloss = null) {
    path(); ctx.fillStyle = shade; ctx.fill();
    ctx.save(); path(); ctx.clip(); ctx.translate(dx, dy); path(); ctx.fillStyle = base; ctx.fill(); ctx.restore();
    if (gloss) { ctx.save(); path(); ctx.clip(); ctx.fillStyle = gloss.c; ell(gloss.x, gloss.y, gloss.rx, gloss.ry, gloss.r || 0); ctx.fill(); ctx.restore(); }
    if (lw) { path(); inkStroke(lw); }
  }
  function limb(pts, w, color, lw = 3.4) {
    ctx.beginPath(); ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = INK; ctx.lineWidth = w + lw * 2; ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke();
  }
  // Two-bone IK: elbow/knee for a limb from (sx,sy) toward (tx,ty).
  function ik(sx, sy, tx, ty, a, b, bend) {
    let dx = tx - sx, dy = ty - sy, d = Math.hypot(dx, dy) || 0.001;
    const maxD = a + b - 0.5;
    if (d > maxD) { tx = sx + (dx / d) * maxD; ty = sy + (dy / d) * maxD; dx = tx - sx; dy = ty - sy; d = maxD; }
    const ang = Math.atan2(dy, dx);
    const A = Math.acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1)) * bend;
    return { ex: sx + Math.cos(ang + A) * a, ey: sy + Math.sin(ang + A) * a, hx: tx, hy: ty };
  }
  function star4(x, y, r) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4, rr = i % 2 ? r * 0.38 : r; const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
    ctx.closePath(); ctx.fill();
  }
  function outlinedText(txt, x, y, size, fill, lw) {
    ctx.font = `400 ${size}px "Lilita One", "Arial Rounded MT Bold", "Trebuchet MS", sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    ctx.lineWidth = lw ?? size * 0.22; ctx.strokeStyle = INK; ctx.strokeText(txt, x, y);
    ctx.fillStyle = fill; ctx.fillText(txt, x, y);
  }

  /* --------------------------- cached scenery ---------------------------- */
  function paintBackground() {
    bg.width = canvas.width; bg.height = canvas.height;
    const g = bg.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const s = L.s, hz = L.horizonY;

    // sky
    const sky = g.createLinearGradient(0, 0, 0, hz + 30 * s);
    if (night) { sky.addColorStop(0, '#2a3b86'); sky.addColorStop(0.6, '#6b78c9'); sky.addColorStop(1, '#ffc9a8'); }
    else { sky.addColorStop(0, '#4db4ea'); sky.addColorStop(0.55, '#9bdcf7'); sky.addColorStop(1, '#fff1c6'); }
    g.fillStyle = sky; g.fillRect(0, 0, W, hz + 60 * s);

    // sun (the moon replaces it at night, painted after the tint below)
    const { x: sx, y: sy } = L.sun, sr = 30 * s + 8;
    if (!night) {
    const halo = g.createRadialGradient(sx, sy, sr * 0.8, sx, sy, sr * 3.4);
    halo.addColorStop(0, 'rgba(255,246,176,0.6)'); halo.addColorStop(1, 'rgba(255,246,176,0)');
    g.fillStyle = halo; g.beginPath(); g.arc(sx, sy, sr * 3.4, 0, TAU); g.fill();
    g.fillStyle = '#ffe98a'; g.beginPath(); g.arc(sx, sy, sr, 0, TAU); g.fill();
    g.fillStyle = '#fff7c2'; g.beginPath(); g.arc(sx - sr * 0.12, sy - sr * 0.12, sr * 0.82, 0, TAU); g.fill();
    }

    // volcano, hazy behind the hills (the prehistoric tell)
    const vx = L.volcano.x, vb = hz + 10 * s, vw = L.volcano.w * s, vh = L.volcano.h * s, tw = vw * 0.24;
    const cone = () => { g.beginPath(); g.moveTo(vx - vw, vb); g.quadraticCurveTo(vx - vw * 0.42, vb - vh * 0.5, vx - tw, vb - vh); g.lineTo(vx + tw, vb - vh); g.quadraticCurveTo(vx + vw * 0.42, vb - vh * 0.5, vx + vw, vb); g.closePath(); };
    cone(); g.fillStyle = '#b595aa'; g.fill();
    g.save(); cone(); g.clip();
    g.fillStyle = '#9e7c93'; g.beginPath(); g.moveTo(vx + tw * 0.3, vb - vh - 2); g.lineTo(vx + vw * 1.2, vb - vh); g.lineTo(vx + vw * 1.2, vb); g.lineTo(vx + vw * 0.2, vb); g.closePath(); g.fill();
    g.fillStyle = '#ff8a3d';
    g.beginPath(); g.ellipse(vx, vb - vh + 2 * s, tw * 1.05, 8 * s, 0, 0, TAU); g.fill();
    for (const [dx, len] of [[-0.72, 16], [-0.2, 30], [0.32, 12], [0.78, 22]]) {
      const x = vx + dx * tw; g.beginPath(); g.moveTo(x - 4 * s, vb - vh); g.lineTo(x - 4 * s, vb - vh + len * s); g.arc(x, vb - vh + len * s, 4 * s, Math.PI, 0, true); g.lineTo(x + 4 * s, vb - vh); g.closePath(); g.fill();
    }
    g.restore();
    g.fillStyle = '#7d5a70'; g.beginPath(); g.ellipse(vx, vb - vh, tw, 5 * s, 0, 0, TAU); g.fill();
    g.fillStyle = '#ffb347'; g.beginPath(); g.ellipse(vx, vb - vh + 1, tw * 0.66, 2.6 * s, 0, 0, TAU); g.fill();

    // rolling hills: far (hazy) then near
    const hills = (baseY, waves, color) => {
      g.beginPath(); g.moveTo(0, H);
      for (let x = 0; x <= W + 8; x += 8) {
        let y = baseY;
        for (const [amp, f, ph] of waves) y -= amp * s * (0.5 + 0.5 * Math.sin((x / s) * f + ph));
        g.lineTo(x, y);
      }
      g.lineTo(W, H); g.closePath(); g.fillStyle = color; g.fill();
    };
    hills(hz + 2 * s, [[30, 0.0062, 0.9], [12, 0.017, 2.1]], '#a9dcb0');
    // two far-off palm silhouettes
    const palm = (x, y, hgt) => {
      g.strokeStyle = '#7fb98a'; g.lineCap = 'round'; g.lineWidth = 4 * s;
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 6 * s, y - hgt * 0.5, x + 2 * s, y - hgt); g.stroke();
      g.fillStyle = '#7fb98a';
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + (i - 2) * 0.62;
        g.save(); g.translate(x + 2 * s, y - hgt); g.rotate(a);
        g.beginPath(); g.ellipse(13 * s, 0, 14 * s, 4 * s, 0.18, 0, TAU); g.fill(); g.restore();
      }
    };
    palm(W * (L.portrait ? 0.46 : 0.4), hz + 2 * s, 44 * s);
    palm(W * (L.portrait ? 0.05 : 0.04), hz + 8 * s, 56 * s);
    hills(hz + 18 * s, [[14, 0.009, 1.7], [7, 0.023, 0.3]], '#8fcf6c');

    // meadow
    const gy = hz + 20 * s;
    const mg = g.createLinearGradient(0, gy, 0, H);
    mg.addColorStop(0, '#a8dc64'); mg.addColorStop(1, '#80bf48');
    g.fillStyle = mg; g.fillRect(0, gy + 6 * s, W, H - gy);
    hills(gy + 8 * s, [[5, 0.012, 0.4], [3, 0.03, 1.1]], '#a8dc64');
    g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(0, gy + 6 * s, W, 3 * s);

    // ground dressing: tufts, pebbles, flowers (sparse; the centre stays calm)
    const gh = H - gy - 20 * s;
    g.lineCap = 'round';
    for (const t of TUFTS) {
      const x = t.x * W, y = gy + 18 * s + t.y * gh, k = t.s * s * (0.7 + t.y * 0.6);
      g.strokeStyle = '#6aa83a'; g.lineWidth = 2.4 * k;
      g.beginPath(); g.moveTo(x - 5 * k, y); g.lineTo(x - 7 * k, y - 8 * k); g.moveTo(x, y); g.lineTo(x, y - 11 * k); g.moveTo(x + 5 * k, y); g.lineTo(x + 7 * k, y - 8 * k); g.stroke();
    }
    for (const p of PEBBLES) {
      const x = p.x * W, y = gy + 24 * s + p.y * gh, k = p.s * s;
      g.fillStyle = '#9aa0a8'; g.beginPath(); g.ellipse(x, y, 9 * k, 5.5 * k, 0, 0, TAU); g.fill();
      g.fillStyle = '#c3c8cf'; g.beginPath(); g.ellipse(x - 2 * k, y - 1.5 * k, 6 * k, 3.4 * k, 0, 0, TAU); g.fill();
    }
    for (const f of FLOWERS) {
      const x = f.x * W, y = gy + 16 * s + f.y * gh, k = s * (0.7 + f.y * 0.5);
      g.fillStyle = f.c < 0.4 ? '#ffffff' : f.c < 0.75 ? '#ff9ec2' : '#ffe066';
      for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU; g.beginPath(); g.arc(x + Math.cos(a) * 3.4 * k, y + Math.sin(a) * 3.4 * k, 2.6 * k, 0, TAU); g.fill(); }
      g.fillStyle = '#ffb02e'; g.beginPath(); g.arc(x, y, 2 * k, 0, TAU); g.fill();
    }

    // big prehistoric ferns framing the bottom corners
    const fern = (x, y, k, flip) => {
      g.save(); g.translate(x, y); g.scale(flip * k, k);
      for (let i = 0; i < 6; i++) {
        const a = -1.45 + i * 0.36;
        g.save(); g.rotate(a);
        g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(40, -18, 92, -6); g.quadraticCurveTo(44, 8, 0, 0); g.closePath();
        g.fillStyle = i % 2 ? '#3f9d48' : '#4fb055'; g.fill();
        g.strokeStyle = '#2c7a35'; g.lineWidth = 2; g.beginPath(); g.moveTo(6, 0); g.quadraticCurveTo(44, -6, 88, -5); g.stroke();
        g.restore();
      }
      g.restore();
    };
    fern(-6, L.floorY + 26 * s, 0.95 * s, 1);
    fern(W + 6, L.floorY + 20 * s, 0.9 * s, -1);
    if (night) {
      g.save(); g.globalCompositeOperation = 'multiply'; g.fillStyle = '#aab0e6'; g.fillRect(0, 0, W, H); g.restore();
      for (const st of STARS) {
        g.globalAlpha = 0.45 + st.b * 0.55; g.fillStyle = st.b > 0.8 ? '#fff6c8' : '#ffffff';
        g.beginPath(); g.arc(st.x * W, L.top + st.y * (hz - L.top) * 0.8, (0.9 + st.b * 1.7) * clamp(s, 0.7, 1.4), 0, TAU); g.fill();
      }
      g.globalAlpha = 1;
      const glow = g.createRadialGradient(sx, sy, sr * 0.8, sx, sy, sr * 3.2);
      glow.addColorStop(0, 'rgba(220,230,255,0.55)'); glow.addColorStop(1, 'rgba(220,230,255,0)');
      g.fillStyle = glow; g.beginPath(); g.arc(sx, sy, sr * 3.2, 0, TAU); g.fill();
      g.fillStyle = '#f6f3dc'; g.beginPath(); g.arc(sx, sy, sr, 0, TAU); g.fill();
      g.fillStyle = 'rgba(190,184,150,0.55)';
      for (const [dx, dy, r] of [[-0.3, -0.2, 0.22], [0.25, 0.15, 0.16], [-0.05, 0.38, 0.12]]) { g.beginPath(); g.arc(sx + dx * sr, sy + dy * sr, r * sr, 0, TAU); g.fill(); }
    }
  }

  /* --------------------------- per-frame draw ---------------------------- */
  function draw(view, now, dt) {
    if (!L) resize();
    detect(view, now);
    shakeX = shakeY = 0;
    if (now < shakeUntil) { const k = shakeMag * ((shakeUntil - now) / 320); shakeX = (Math.random() - 0.5) * k; shakeY = (Math.random() - 0.5) * k; }
    else shakeMag = 0;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(bg, 0, 0);
    if (shakeX || shakeY) ctx.drawImage(bg, shakeX * dpr, shakeY * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, shakeX * dpr, shakeY * dpr);

    drawSky(now);
    drawNestBack();
    drawDino(view, now, dt);
    drawNestFront(now);
    drawTargetEgg(view, now);
    drawShades(now, dt);
    drawBandit(view, now);
    drawZzz(view, now);
    drawFx(now, dt);
    drawSpeech(view, now);
  }

  function drawSky(now) {
    const s = L.s;
    // volcano smoke puffs
    const cx = L.volcano.x, cy = L.horizonY + 10 * s - L.volcano.h * s - 6 * s;
    for (let i = 0; i < 3; i++) {
      const p = (now * 0.00011 + i / 3) % 1;
      ctx.globalAlpha = 0.6 * (1 - p);
      ctx.fillStyle = night ? '#a49fc4' : '#efe6ee';
      circ(cx + Math.sin(p * 3 + i) * 8 * s + p * 26 * s, cy - p * 80 * s, (7 + p * 18) * s); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // drifting clouds
    for (const c of CLOUDS) {
      const span = W + 320, r = 22 * c.s * clamp(s, 0.75, 1.4);
      const x = ((c.x * span + now * 0.006 * c.v) % span) - 160;
      const y = L.top + 12 + c.y * (L.horizonY - L.top) * 0.5;
      ctx.fillStyle = night ? '#7d86c4' : '#d8eef9';
      circ(x - r * 0.9, y + r * 0.35, r * 0.72); ctx.fill(); circ(x + r * 0.95, y + r * 0.3, r * 0.78); ctx.fill(); circ(x, y + r * 0.3, r); ctx.fill();
      ctx.fillStyle = night ? '#a8b0e4' : '#ffffff';
      circ(x - r * 0.9, y + r * 0.2, r * 0.66); ctx.fill(); circ(x + r * 0.95, y + r * 0.15, r * 0.72); ctx.fill(); circ(x, y, r); ctx.fill(); circ(x + r * 0.35, y - r * 0.45, r * 0.62); ctx.fill();
    }
  }

  /* --------------------------------- nest -------------------------------- */
  function drawNestBack() {
    const { x, y } = L.nest, s = L.s;
    ctx.fillStyle = 'rgba(40,80,20,0.22)'; ell(x + 8 * s, L.floorY - 1, 150 * s, 15 * s); ctx.fill();
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    ell(0, 0, 122, 30); ctx.fillStyle = PAL.straw; ctx.fill(); inkStroke(4);
    ell(0, 3, 104, 19); ctx.fillStyle = PAL.nestIn; ctx.fill();
    ctx.restore();
  }

  function drawNestFront(now) {
    const { x, y } = L.nest, s = L.s;
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    for (const [ex, ey, cls, rot] of NEST_EGGS) egg(ex, ey, 15, 19, cls, rot, now, cls === 'golden');
    const wall = () => {
      ctx.beginPath();
      ctx.moveTo(-122, 0);
      ctx.bezierCurveTo(-122, 30, -72, 42, 0, 42);
      ctx.bezierCurveTo(72, 42, 122, 30, 122, 0);
      ctx.bezierCurveTo(114, 14, 66, 22, 0, 22);
      ctx.bezierCurveTo(-66, 22, -114, 14, -122, 0);
      ctx.closePath();
    };
    cel(wall, PAL.straw, PAL.strawSh, -4, -6, 0);
    ctx.save(); wall(); ctx.clip();
    ctx.lineCap = 'round'; ctx.lineWidth = 2.6;
    for (const st of STRAW) {
      const sx = st.x * 118, sy = 8 + st.y * 34, dx = Math.cos(st.a) * st.l * 0.5, dy = Math.sin(st.a) * st.l * 0.5;
      ctx.strokeStyle = st.c < 0.5 ? PAL.strawLt : PAL.strawSh;
      ctx.beginPath(); ctx.moveTo(sx - dx, sy - dy); ctx.lineTo(sx + dx, sy + dy); ctx.stroke();
    }
    ctx.restore();
    // bright rolled rim along the front lip
    ctx.beginPath(); ctx.ellipse(0, 1, 113, 20, 0, 0.05, Math.PI - 0.05);
    ctx.strokeStyle = PAL.strawLt; ctx.lineWidth = 5; ctx.stroke();
    wall(); inkStroke(4);
    // a few stray sticks poking out
    ctx.strokeStyle = PAL.strawSh; ctx.lineWidth = 3;
    for (const [sx, sy, ex, ey] of [[-118, 8, -134, 2], [-96, 30, -110, 40], [104, 26, 122, 34], [118, 6, 136, -2]]) { ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke(); }
    ctx.restore();
  }

  /* --------------------------------- eggs -------------------------------- */
  function eggPath(rx, ry) {
    ctx.beginPath();
    ctx.moveTo(0, -ry);
    ctx.bezierCurveTo(rx * 0.62, -ry, rx, -ry * 0.3, rx, ry * 0.2);
    ctx.bezierCurveTo(rx, ry * 0.72, rx * 0.58, ry, 0, ry);
    ctx.bezierCurveTo(-rx * 0.58, ry, -rx, ry * 0.72, -rx, ry * 0.2);
    ctx.bezierCurveTo(-rx, -ry * 0.3, -rx * 0.62, -ry, 0, -ry);
    ctx.closePath();
  }
  function egg(x, y, rx, ry, cls, rot = 0, now = 0, twinkle = false) {
    const e = EGG[cls] || EGG.normal;
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
    const path = () => eggPath(rx, ry);
    path(); ctx.fillStyle = e.sh; ctx.fill();
    ctx.save(); path(); ctx.clip();
    ctx.translate(-rx * 0.2, -ry * 0.14); path(); ctx.fillStyle = e.base; ctx.fill(); ctx.translate(rx * 0.2, ry * 0.14);
    ctx.fillStyle = e.mark;
    if (cls === 'normal') { for (const [dx, dy, r] of [[0.3, 0.2, 0.09], [-0.25, 0.45, 0.07], [0.45, -0.25, 0.06]]) { circ(dx * rx, dy * ry, r * rx * 1.4); ctx.fill(); } }
    else if (cls === 'blue') { for (const [dx, dy, r] of [[0.35, 0.3, 0.14], [-0.3, 0.52, 0.11], [0.05, 0.05, 0.08], [0.5, -0.2, 0.08]]) { circ(dx * rx, dy * ry, r * rx * 1.3); ctx.fill(); } }
    else if (cls === 'mult') {   // white zig-zag band: the multiplier egg
      ctx.beginPath(); ctx.moveTo(-rx, ry * 0.12);
      for (let i = 0; i <= 6; i++) ctx.lineTo(-rx + (i / 6) * rx * 2, ry * (i % 2 ? -0.06 : 0.16));
      ctx.lineTo(rx, ry * 0.4); for (let i = 6; i >= 0; i--) ctx.lineTo(-rx + (i / 6) * rx * 2, ry * (i % 2 ? 0.2 : 0.42));
      ctx.closePath(); ctx.globalAlpha = 0.92; ctx.fill(); ctx.globalAlpha = 1;
    }
    else { ctx.globalAlpha = 0.6; ctx.fillRect(-rx, ry * 0.22, rx * 2, ry * 0.16); ctx.globalAlpha = 1; }
    ctx.fillStyle = 'rgba(255,255,255,0.85)'; ell(-rx * 0.38, -ry * 0.4, rx * 0.2, ry * 0.26, -0.4); ctx.fill();
    ctx.restore();
    path(); inkStroke(Math.max(2, rx * 0.17));
    if (cls === 'golden' && twinkle) {
      const k = 0.55 + 0.45 * Math.sin(now * 0.008 + x);
      ctx.fillStyle = '#ffffff'; star4(rx * 0.55, -ry * 0.62, rx * 0.5 * k);
    }
    ctx.restore();
  }

  // The egg on offer, perched on the rim. Golden gets rotating rays.
  function drawTargetEgg(view, now) {
    const r = view.reveal;
    if (!r) return;
    const g = view.grab;
    if (g && now >= g.at + g.windup) return;   // the bandit's hand has it now
    const s = L.s;
    const t = clamp01((now - r.at) / Math.max(150, 300 * view.speed));
    const pop = easeOutBack(t);
    const size = r.cls === 'golden' ? 1.2 : r.cls === 'blue' || r.cls === 'mult' ? 1.1 : 1;
    const bob = Math.sin(now * 0.006) * 2 * s;
    const x = L.egg.x, y = L.egg.y + (1 - clamp01(pop)) * 18 * s + bob;
    if (r.cls !== 'normal') {
      const col = r.cls === 'golden' ? '255,214,64' : r.cls === 'mult' ? '199,125,255' : '120,180,255';
      ctx.save(); ctx.translate(x, y); ctx.rotate(now * 0.0009);
      const R = (r.cls === 'golden' ? 74 : 52) * s * clamp01(pop);
      for (let i = 0; i < 12; i++) {
        ctx.fillStyle = `rgba(${col},${i % 2 ? 0.22 : 0.5})`;
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R, (i / 12) * TAU, ((i + 1) / 12) * TAU); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
      const glow = ctx.createRadialGradient(x, y, 4 * s, x, y, 40 * s);
      glow.addColorStop(0, `rgba(${col},0.55)`); glow.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = glow; circ(x, y, 40 * s); ctx.fill();
    }
    egg(x, y, 17 * size * s * pop, 22 * size * s * pop, r.cls, Math.sin(now * 0.004) * 0.08, now, true);
    if (r.cls === 'golden') {
      ctx.fillStyle = '#fff6b8';
      for (let i = 0; i < 3; i++) { const a = now * 0.003 + i * 2.1; star4(x + Math.cos(a) * 30 * s, y + Math.sin(a) * 24 * s, (3 + Math.sin(now * 0.01 + i) * 1.4) * s); }
    }
  }

  /* --------------------------------- dino -------------------------------- */
  function drawDino(view, now, dt) {
    const s = L.dino.s;
    const crack = view.phase === 'CRACK' || view.phase === 'ESCAPE';
    const awake = view.popAt >= 0 && view.phase !== 'IDLE';
    const tw = awake ? now - view.popAt : 0;
    const pb = crack && view.bustAt >= 0 ? clamp01((now - view.bustAt) / view.bustDur) : 0;
    const roar = crack ? (pb < 0.6 ? clamp01(easeOutBack(seg(pb, 0.02, 0.14))) : 1 - easeInOut(seg(pb, 0.6, 0.78))) : 0;
    const smug = crack && pb > 0.78;

    // snot-bubble size tracks the risk of the egg on offer
    let target = BUBBLE_MIN + BUBBLE_SPAN * clamp01((view.reveal ? view.reveal.risk : 0.03) * 1.25);
    const g = view.grab;
    if (g) { const gt = (now - g.at - g.windup) / g.dur; if (gt < 0.5) target *= 1.12; else if (g.caught) target = BUBBLE_MIN; }
    if (view.phase === 'IDLE' || view.phase === 'CASHOUT' || view.phase === 'CELEBRATE') target = BUBBLE_MIN + 2;
    fx.bubbleR += (target - fx.bubbleR) * (1 - Math.pow(0.02, dt / 1000));
    const riskVis = bubbleRisk();
    const period = lerp(2600, 1250, riskVis);
    const b = 0.5 + 0.5 * Math.sin((now / period) * TAU);

    ctx.save();
    const jitter = roar > 0.2 && pb < 0.6 ? Math.sin(now * 0.09) * 2.5 * s : 0;
    ctx.translate(L.dino.x + jitter, L.dino.y);
    ctx.scale(s, s);
    const br = awake ? 0 : b;
    ctx.scale(1 + br * 0.008, 1 + br * 0.02);

    // TAIL (behind)
    ctx.save(); ctx.translate(72, -36);
    ctx.rotate(awake ? Math.sin(now * 0.03) * 0.12 * roar : Math.sin(now * 0.0017) * (0.04 + riskVis * 0.08));
    const tail = () => { ctx.beginPath(); ctx.moveTo(-10, -30); ctx.bezierCurveTo(40, -34, 80, -20, 108, -44); ctx.bezierCurveTo(118, -54, 130, -48, 124, -37); ctx.bezierCurveTo(100, 6, 50, 22, -6, 16); ctx.closePath(); };
    for (const [x, y, h, a] of TAIL_SPIKES) spike(x, y, h, a);
    cel(tail, PAL.dino, PAL.dinoSh, -6, -8, 4);
    ctx.restore();

    // NECK (under body + head so only the throat line shows)
    cel(() => ell(-36, -150, 30, 30, 0.3), PAL.dino, PAL.dinoSh, -5, -6, 4);

    // BODY + belly
    const body = () => { ctx.beginPath(); ctx.moveTo(-64, 6); ctx.bezierCurveTo(-86, -52, -66, -128, -18, -150); ctx.bezierCurveTo(30, -170, 92, -142, 98, -82); ctx.bezierCurveTo(102, -32, 86, 6, 56, 14); ctx.closePath(); };
    for (const [x, y, h, a] of BACK_SPIKES) spike(x, y, h, a);
    cel(body, PAL.dino, PAL.dinoSh, -10, -12, 0, { c: 'rgba(255,255,255,0.16)', x: 10, y: -140, rx: 34, ry: 14, r: 0.2 });
    ctx.save(); body(); ctx.clip();
    cel(() => ell(-28, -62, 44, 68, -0.1), PAL.belly, PAL.bellySh, -6, -8, 3);
    ctx.strokeStyle = PAL.bellySh; ctx.lineWidth = 3; ctx.lineCap = 'round';
    for (const y of [-104, -80, -56, -32]) { ctx.beginPath(); ctx.moveTo(-60, y + 4); ctx.quadraticCurveTo(-30, y + 11, 4, y); ctx.stroke(); }
    ctx.restore();
    body(); inkStroke(4);
    cel(() => ell(50, -30, 40, 32, -0.2), PAL.dino, PAL.dinoSh, -6, -7, 4);   // haunch

    // TINY ARMS (the funniest part of any T-rex)
    const up = roar;
    const arm = (sx, sy, far) => {
      const flail = Math.sin(now * 0.05 + sx) * 6 * up;
      const ex = lerp(sx - 14, sx - 22, up), ey = lerp(sy + 16, sy - 10, up);
      const hx = lerp(sx - 4, sx - 30 + flail, up), hy = lerp(sy + 28, sy - 30, up);
      limb([sx, sy, ex, ey, hx, hy], 10, far ? PAL.dinoSh : PAL.dino, 3.4);
      ctx.fillStyle = PAL.bone;
      for (const k of [-1, 1]) { ctx.beginPath(); ctx.moveTo(hx + k * 3, hy); ctx.lineTo(hx + k * 5 - 4, hy + 6); ctx.lineTo(hx + k * 1, hy + 3); ctx.closePath(); ctx.fill(); inkStroke(1.5); }
    };
    arm(-38, -124, true);
    arm(-54, -114, false);

    // HEAD — sleeps tipped back (snout to the sky), snaps down to face the thief
    const wakeK = awake ? clamp01(easeOutBack(clamp01(tw / 220))) : 0;
    const headRot = lerp(0.5 + b * 0.05, -0.14, wakeK) + Math.sin(now * 0.07) * 0.03 * roar;
    ctx.save(); ctx.translate(-34, -172 - wakeK * 6); ctx.rotate(headRot);
    spike(10, -54, 13, -0.2); spike(32, -44, 11, 0.4);
    const jawA = awake ? roar * 0.62 : 0;
    const hinge = [20, 8];
    const rp = (x, y) => { const dx = x - hinge[0], dy = y - hinge[1], c = Math.cos(-jawA), sn = Math.sin(-jawA); return [hinge[0] + dx * c - dy * sn, hinge[1] + dx * sn + dy * c]; };
    // mouth cavity
    const f1 = rp(-100, 8), f2 = rp(-60, 10);
    ctx.beginPath(); ctx.moveTo(26, 8); ctx.lineTo(-98, 7); ctx.lineTo(f1[0], f1[1]); ctx.lineTo(f2[0], f2[1]); ctx.lineTo(hinge[0], hinge[1]); ctx.closePath();
    ctx.fillStyle = PAL.mouth; ctx.fill();
    if (jawA > 0.12) { const tg = rp(-44, 12); ctx.fillStyle = PAL.tongue; ell(tg[0], tg[1] - 4, 28, 8, -jawA * 0.8); ctx.fill(); }
    // lower jaw
    ctx.save(); ctx.translate(hinge[0], hinge[1]); ctx.rotate(-jawA); ctx.translate(-hinge[0], -hinge[1]);
    const jaw = () => { ctx.beginPath(); ctx.moveTo(46, 4); ctx.bezierCurveTo(50, 22, 28, 34, -10, 34); ctx.bezierCurveTo(-50, 34, -88, 28, -102, 16); ctx.bezierCurveTo(-108, 12, -106, 6, -98, 6); ctx.bezierCurveTo(-60, 10, -20, 10, 20, 8); ctx.bezierCurveTo(34, 7, 44, 6, 46, 4); ctx.closePath(); };
    if (jawA > 0.15) { ctx.fillStyle = PAL.tooth; for (let i = 0; i < 5; i++) { const tx = -92 + i * 17; ctx.beginPath(); ctx.moveTo(tx - 5, 9); ctx.lineTo(tx, -1); ctx.lineTo(tx + 5, 9); ctx.closePath(); ctx.fill(); inkStroke(2); } }
    cel(jaw, PAL.dino, PAL.dinoSh, -4, -6, 4);
    ctx.restore();
    // upper head
    const head = () => { ctx.beginPath(); ctx.moveTo(46, 2); ctx.bezierCurveTo(50, -38, 22, -60, -16, -58); ctx.bezierCurveTo(-48, -56, -80, -48, -98, -30); ctx.bezierCurveTo(-112, -18, -110, 2, -98, 8); ctx.bezierCurveTo(-72, 13, -30, 13, 12, 10); ctx.bezierCurveTo(30, 9, 44, 8, 46, 2); ctx.closePath(); };
    ctx.fillStyle = PAL.tooth;
    if (jawA > 0.15) { for (let i = 0; i < 6; i++) { const tx = -90 + i * 16; ctx.beginPath(); ctx.moveTo(tx - 5, 8); ctx.lineTo(tx, 19); ctx.lineTo(tx + 5, 8); ctx.closePath(); ctx.fill(); inkStroke(2); } }
    else { ctx.beginPath(); ctx.moveTo(-80, 9); ctx.lineTo(-76, 18); ctx.lineTo(-72, 9); ctx.closePath(); ctx.fill(); inkStroke(2); }
    cel(head, PAL.dino, PAL.dinoSh, -7, -9, 4, { c: 'rgba(255,255,255,0.2)', x: -30, y: -44, rx: 30, ry: 9, r: -0.12 });
    // nostrils + a happy snoozing cheek
    ctx.fillStyle = PAL.dinoDk; ell(-99, -21, 4.2, 3, 0.4); ctx.fill(); ell(-88, -27, 3, 2.2, 0.4); ctx.fill();
    if (!awake) { ctx.fillStyle = 'rgba(255,130,120,0.32)'; ell(6, -4, 12, 7, 0); ctx.fill(); }
    // eyes / shades
    if (!awake) {
      sunglasses(-52, -30, -14, -35);
      anchor.shades = toWorld(-33, -32); anchor.shadesRot = headRot;
    } else {
      dinoEye(-52, -28, 13, smug); dinoEye(-14, -33, 13.5, smug);
      ctx.strokeStyle = INK; ctx.lineWidth = 7; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-70, -48); ctx.lineTo(-40, -39); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-26, -45); ctx.lineTo(4, -55); ctx.stroke();
    }
    // SNOT BUBBLE — breathes in and out; big and wobbly = risky grab
    if (!awake) {
      const r = fx.bubbleR * (0.66 + 0.34 * b);
      const wob = (0.03 + riskVis * 0.1) * Math.sin(now * 0.021);
      const nx = -103, ny = -24, cx = nx - r * 0.72, cy = ny - r * 0.62;
      ctx.fillStyle = 'rgba(210,240,255,0.6)'; ell(cx, cy, r * (1 + wob), r * (1 - wob)); ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(42,27,20,0.8)'; ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.lineWidth = Math.max(2, r * 0.14); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(cx, cy, r * 0.66, Math.PI * 1.1, Math.PI * 1.45); ctx.stroke();
      ctx.fillStyle = '#ffffff'; circ(cx + r * 0.38, cy + r * 0.36, Math.max(1.4, r * 0.09)); ctx.fill();
      anchor.bubble = toWorld(cx, cy);
    }
    anchor.mouth = toWorld(-104, 18);
    anchor.zzz = toWorld(-6, -64);
    ctx.restore(); // head
    ctx.restore(); // dino
  }

  function spike(x, y, h, a) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(a);
    cel(() => { ctx.beginPath(); ctx.moveTo(-h * 0.55, 4); ctx.quadraticCurveTo(-h * 0.2, -h * 0.7, 0, -h); ctx.quadraticCurveTo(h * 0.25, -h * 0.6, h * 0.55, 4); ctx.closePath(); }, PAL.spike, PAL.spikeSh, -2, -2, 3.2);
    ctx.restore();
  }
  function lensPath(x, y) {
    ctx.beginPath();
    ctx.moveTo(x - 18, y - 11); ctx.lineTo(x + 18, y - 12);
    ctx.quadraticCurveTo(x + 19, y + 10, x + 4, y + 11); ctx.lineTo(x - 6, y + 11);
    ctx.quadraticCurveTo(x - 19, y + 10, x - 18, y - 11); ctx.closePath();
  }
  function sunglasses(x1, y1, x2, y2) {
    ctx.strokeStyle = INK; ctx.lineCap = 'round';
    ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(x2 + 17, y2 - 6); ctx.lineTo(x2 + 50, y2 + 8); ctx.stroke();   // temple arm
    ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(x1 + 15, y1 - 6); ctx.quadraticCurveTo((x1 + x2) / 2, y1 - 12, x2 - 15, y2 - 6); ctx.stroke();   // bridge
    for (const [x, y] of [[x1, y1], [x2, y2]]) {
      const lg = ctx.createLinearGradient(x, y - 12, x, y + 12); lg.addColorStop(0, '#2f4a55'); lg.addColorStop(1, '#0b1418');
      lensPath(x, y); ctx.fillStyle = lg; ctx.fill();
      ctx.save(); lensPath(x, y); ctx.clip();
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(x - 12, y + 12); ctx.lineTo(x + 6, y - 14); ctx.stroke();
      ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x - 2, y + 12); ctx.lineTo(x + 14, y - 10); ctx.stroke();
      ctx.restore();
      lensPath(x, y); inkStroke(4);
    }
  }
  function dinoEye(x, y, r, smug) {
    ell(x, y, r, r * 1.05); ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.save(); ell(x, y, r, r * 1.05); ctx.clip();
    ctx.fillStyle = INK; circ(x - 4, y + 3, r * 0.34); ctx.fill();
    ctx.fillStyle = '#ffffff'; circ(x - 5.5, y + 1, r * 0.1); ctx.fill();
    if (smug) { ctx.fillStyle = PAL.dino; ctx.fillRect(x - r - 2, y - r - 2, r * 2 + 4, r + 2); }
    ctx.restore();
    if (smug) { ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x - r, y); ctx.lineTo(x + r, y); ctx.stroke(); }
    ell(x, y, r, r * 1.05); inkStroke(3.5);
  }

  // Sunglasses knocked off by the wake-up: fly, spin, land in the grass.
  function drawShades(now, dt) {
    const sh = fx.shades;
    if (!sh) return;
    const k = dt / 16.67, s = L.dino.s;
    if (!sh.landed) {
      sh.vy += 0.55 * s * k; sh.x += sh.vx * k; sh.y += sh.vy * k; sh.rot += sh.vr * k;
      if (sh.y >= L.floorY - 6 * s && sh.vy > 0) { sh.y = L.floorY - 6 * s; sh.landed = true; sh.rot = 0.1; }
    }
    ctx.save(); ctx.translate(sh.x, sh.y); ctx.rotate(sh.rot); ctx.scale(s * 0.9, s * 0.9);
    sunglasses(-19, 2, 19, -2);
    ctx.restore();
  }

  function drawZzz(view, now) {
    if (!anchor.zzz || view.popAt >= 0 || view.phase === 'CRACK' || view.phase === 'ESCAPE') return;
    const s = L.s, calm = 1 - bubbleRisk() * 0.75;
    for (let i = 0; i < 3; i++) {
      const p = (now * 0.00042 + i / 3) % 1;
      const size = (14 + p * 16 + i * 2) * s;
      ctx.globalAlpha = Math.min(1, p * 4) * (1 - p) * calm;
      outlinedText('Z', anchor.zzz.x + (p * 46 + Math.sin(p * 6 + i) * 6) * s, anchor.zzz.y - p * 78 * s, size, '#ffffff', size * 0.2);
    }
    ctx.globalAlpha = 1;
  }

  /* -------------------------------- bandit ------------------------------- */
  function sackSize(view) {
    if (!view.sackValue) return 0.82;
    const k = clamp01(Math.log(1 + view.sackValue * (view.sackMult || 1) / 100) / Math.log(80));
    return Math.min(L.portrait ? 1.8 : 2.1, 1 + k * 1.15);
  }

  function banditPose(view, now) {
    const s = L.bandit.s;
    const p = {
      x: L.bandit.x, y: L.bandit.y, rot: 0, flip: 1, scale: 1, sqy: 1,
      crouch: 0.5, lean: 0.1, step: null, run: false, ground: true,
      hand: 'rest', hx: 26, hy: -46, finger: false,
      eyes: 'normal', look: 1, mouth: 'grin', brow: 0,
      sweat: false, hairUp: 0, exclaim: false, tremble: false,
      sack: sackSize(view), sackBump: 0, peek: (view.stack || []).slice(-3),
      hold: null, toss: null, visible: true, bandage: !!view.bandaged,
    };
    const ex = (L.egg.x - L.bandit.x) / s, ey = (L.egg.y - L.bandit.y) / s;   // egg in bandit units
    const grip = [ex - 4, ey + 10];                                              // hand just under the egg
    const hover = [ex - 8, ey - 14 + Math.sin(now * 0.02) * 2.5];
    const ph = view.phase;

    if (ph === 'IDLE') {
      const q = enterProgress(view, now);
      if (q < 1) {       // tiptoeing back in from the left
        p.x = lerp(-80 * s, L.bandit.x, q);
        p.step = now * 0.011; p.crouch = 0.55; p.lean = 0.24;
        p.hand = 'paw'; p.eyes = 'shifty'; p.look = 1; p.mouth = 'grin';
      } else {           // hiding by the nest: finger to lips
        p.crouch = 0.62 + Math.sin(now * 0.003) * 0.04; p.lean = 0.06;
        p.hand = 'shh'; p.finger = true; p.eyes = 'shifty'; p.look = (now % 5200) < 2600 ? 1 : -1; p.mouth = 'shh';
      }
    } else if (ph === 'REVEAL' || ph === 'LAUNCHING') {
      const cls = view.reveal ? view.reveal.cls : null;
      p.crouch = 0.45; p.lean = 0.2; p.look = 1;
      p.sweat = view.dangerFrac > 0.5;
      p.eyes = cls === 'golden' ? 'dollar' : 'normal';
      p.mouth = cls === 'golden' ? 'grinBig' : view.dangerFrac > 0.55 ? 'worried' : 'grin';
      if (view.reveal) { p.hand = 'hover'; [p.hx, p.hy] = hover; }
      const g = view.grab;
      if (g) {
        const tw = clamp01((now - g.at) / g.windup);
        const tf = clamp01((now - g.at - g.windup) / g.dur);
        if (now < g.at + g.windup) {                                // anticipation: draw back, then reach
          const back = [hover[0] - 16, hover[1] + 8];
          if (tw < 0.34) {
            const k = easeInOut(tw / 0.34);
            p.hand = 'hover'; p.hx = lerp(hover[0], back[0], k); p.hy = lerp(hover[1], back[1], k);
            p.lean = lerp(0.2, 0.06, k); p.crouch = lerp(0.45, 0.64, k); p.eyes = 'shifty'; p.look = 1;
          } else {
            const u = (tw - 0.34) / 0.66, k = easeOutBack(u);
            p.hand = 'reach'; p.hx = lerp(back[0], grip[0], k); p.hy = lerp(back[1], grip[1], k);
            p.lean = lerp(0.06, 0.36, easeOut(u)); p.crouch = lerp(0.64, 0.4, easeOut(u)); p.eyes = 'shifty';
          }
        } else if (tf < 0.5 || !g.caught) {                        // got it… lifting… (same for win and loss)
          const lift = easeOut(clamp01(tf / 0.5)) * 10;
          p.hand = 'hold'; p.hx = grip[0]; p.hy = grip[1] - lift; p.hold = g.cls;
          p.lean = 0.32; p.eyes = 'shifty'; p.mouth = 'grin';
          if (!g.caught && view.popAt >= 0) { p.eyes = 'wide'; p.hairUp = clamp01((now - view.popAt) / 120); p.exclaim = true; p.mouth = 'o'; p.tremble = true; p.sweat = true; }
        } else {                                                    // YANK and toss it over the shoulder
          const u = (tf - 0.5) / 0.5, yank = easeOut(clamp01(u / 0.3));
          p.hand = 'toss'; p.hx = lerp(grip[0], -6, yank); p.hy = lerp(grip[1] - 10, -150, yank);
          p.lean = lerp(0.32, -0.16, yank); p.eyes = 'happy'; p.mouth = 'grinBig';
          if (u < 0.3) p.hold = g.cls; else p.toss = { cls: g.cls, v: clamp01((u - 0.3) / 0.7) };
        }
      }
    } else if (ph === 'CASHOUT') {
      const q = clamp01((now - view.cashAt) / view.cashDur);
      p.flip = -1; p.eyes = 'happy'; p.mouth = 'grinBig'; p.crouch = 0.25;
      if (q < 0.16) { p.y -= Math.sin((q / 0.16) * Math.PI) * 18 * s; p.hand = 'up'; p.lean = -0.05; }
      else {
        const k = easeIn(seg(q, 0.16, 0.74));
        p.x = lerp(L.bandit.x, -170 * s, k); p.run = true; p.step = now * 0.045; p.lean = 0.3; p.hand = 'run';
        if (q > 0.74) p.visible = false;
      }
    } else if (ph === 'ESCAPE') {
      // the bubble pops with loot in the sack: freeze ("uh-oh"), clutch the sack, then bolt with it
      const q = clamp01((now - view.cashAt) / view.cashDur);
      if (q < 0.2) {
        const k = seg(q, 0.05, 0.2);
        p.eyes = 'wide'; p.hairUp = 1; p.exclaim = true; p.mouth = 'o'; p.tremble = q < 0.08; p.sweat = true;
        p.crouch = lerp(0.5, 0.2, easeOut(k)); p.lean = -0.14; p.hand = 'up'; p.y -= Math.sin(k * Math.PI) * 16 * s;
      } else {
        const k = easeIn(seg(q, 0.2, 0.82));
        p.flip = -1; p.x = lerp(L.bandit.x, -190 * s, k); p.run = true; p.step = now * 0.05; p.lean = 0.34; p.hand = 'run';
        p.eyes = 'happy'; p.mouth = 'grinBig'; p.crouch = 0.25; p.sackBump = Math.abs(Math.sin(now * 0.025)) * 0.5;
        if (q > 0.82) p.visible = false;
      }
    } else if (ph === 'CELEBRATE') {
      // victory hop loop: bigger, faster and star-struck for bigger wins
      const tier = view.tier || 0, beat = 560 - tier * 45, t = now - view.cashAt;
      const k = (t % beat) / beat, hop = Math.sin(k * Math.PI);
      p.y -= hop * (9 + tier * 6) * s;
      p.sqy = k < 0.1 ? 1 - 0.08 * (1 - k / 0.1) : k > 0.92 ? 1 - 0.08 * ((k - 0.92) / 0.08) : 1 + 0.05 * hop;
      p.hand = 'up'; p.eyes = tier >= 2 ? 'dollar' : 'happy'; p.mouth = 'grinBig'; p.crouch = lerp(0.45, 0.15, hop);
      p.lean = Math.sin(t * 0.006) * 0.07; p.sackBump = hop * 0.8; p.look = 1;
    } else if (ph === 'CRACK') {
      const pb = clamp01((now - view.bustAt) / view.bustDur);
      if (pb < 0.42) {
        p.eyes = 'wide'; p.hairUp = 1; p.exclaim = true; p.mouth = 'o'; p.tremble = true; p.sweat = true;
        p.crouch = 0.3; p.lean = -0.14;
        if (pb < 0.18) { p.hand = 'hold'; p.hx = grip[0]; p.hy = grip[1] - 10; p.hold = view.bustEgg; }
        else { p.hand = 'up'; }
      } else {
        const q = seg(pb, 0.42, 0.95);
        const tx = W * 0.1, ty = L.top + 6;
        p.x = lerp(L.bandit.x, tx, easeOut(q)); p.y = lerp(L.bandit.y, ty, easeOut(q));
        p.rot = -q * 11; p.scale = lerp(1, 0.18, easeIn(q)); p.ground = false;
        p.eyes = 'spiral'; p.mouth = 'o'; p.hairUp = 1; p.hand = 'up'; p.sack = 0; p.crouch = 0.1; p.lean = 0;
        if (q >= 1) p.visible = false;
      }
    }

    // catch hop overlays whatever pose is active
    if (view.catchAt >= 0 && now - view.catchAt < view.catchDur && ph !== 'CASHOUT' && ph !== 'CRACK' && ph !== 'ESCAPE' && ph !== 'CELEBRATE') {
      const k = clamp01((now - view.catchAt) / view.catchDur);
      // hop with stretch on the way up and a squash on landing
      p.y -= Math.sin(k * Math.PI) * 12 * s; p.sqy = k > 0.85 ? 1 - 0.07 * Math.sin(((k - 0.85) / 0.15) * Math.PI) : 1 + Math.sin(k * Math.PI) * 0.06;
      p.sackBump = 1 - k; p.eyes = 'happy'; p.mouth = 'grinBig';
      if (p.hand === 'rest') { p.hand = 'up'; }
    }
    return p;
  }

  function enterProgress(view, now) {
    const e = view.enter;
    if (!e) return 1;
    return clamp01(e.p0 + (1 - e.p0) * ((now - e.at) / e.dur));
  }

  // Numeric pose values crossfade when the pose changes; springs add follow-through to the sack, hair and bone.
  const BLEND = ['x', 'y', 'rot', 'scale', 'sqy', 'crouch', 'lean', 'hx', 'hy', 'look', 'hairUp', 'sack', 'sackBump'];
  const motion = { key: '', from: null, at: 0, last: null, t: 0, sway: 0, swayV: 0, jig: 0, jigV: 0, px: 0, py: 0 };
  function animatedPose(view, now) {
    const raw = banditPose(view, now);
    const key = view.phase + ':' + raw.hand + ':' + raw.flip;
    if (key !== motion.key) { motion.from = motion.last; motion.at = now; motion.key = key; }
    const blendMs = view.phase === 'CRACK' ? 90 : 190;
    const k = motion.from && raw.visible && motion.from.visible ? easeInOut(clamp01((now - motion.at) / blendMs)) : 1;
    const p = { ...raw };
    if (k < 1) for (const f of BLEND) p[f] = lerp(motion.from[f], raw[f], k);
    // idle breathing
    if (view.phase === 'IDLE' || view.phase === 'REVEAL') p.sqy *= 1 + Math.sin(now * 0.0042) * 0.012;
    // springs, integrated in small steps for stability
    const dt = clamp(now - (motion.t || now), 0, 50); motion.t = now;
    const vx = dt ? (p.x - motion.px) / dt : 0, vy = dt ? (p.y - motion.py) / dt : 0;
    motion.px = p.x; motion.py = p.y;
    const swayTarget = clamp(-vx * 0.9 * (p.flip || 1), -0.55, 0.55) + (p.hand === 'toss' ? -0.18 : 0);
    for (let step = 0; step < dt; step += 8) {
      const h = Math.min(8, dt - step) / 1000;
      motion.swayV += (-(motion.sway - swayTarget) * 140 - motion.swayV * 9) * h; motion.sway += motion.swayV * h;
      motion.jigV += (-(motion.jig) * 260 - motion.jigV * 11 - vy * 40) * h; motion.jig += motion.jigV * h;
    }
    p.sackSway = clamp(motion.sway, -0.7, 0.7);
    p.jiggle = clamp(motion.jig, -1, 1);
    motion.last = p;
    return p;
  }

  function drawBandit(view, now) {
    const p = animatedPose(view, now);
    if (!p.visible) return;
    const s = L.bandit.s * p.scale;
    if (p.ground) { ctx.fillStyle = 'rgba(40,80,20,0.25)'; ell(p.x, L.floorY + 1, 32 * s, 7 * s); ctx.fill(); }

    // run dust
    if (p.run && now - fx.dustT > 45) { fx.dustT = now; parts.push({ kind: 'dust', x: p.x + 16 * s, y: L.floorY - 4 * s, vx: 1.2 + Math.random(), vy: -0.6 - Math.random() * 0.6, g: 0, life: 0, max: 480, size: (8 + Math.random() * 7) * s }); }

    ctx.save();
    ctx.translate(p.x, p.y);
    if (p.rot) { ctx.translate(0, -70 * s); ctx.rotate(p.rot); ctx.translate(0, 70 * s); }
    ctx.scale(s * p.flip, s * p.sqy);

    const co = p.crouch * 12, hipY = -30 + co;
    // LEGS (root frame)
    const leg = (hx, fx0, phase, far) => {
      let fx1 = fx0, fy = 0;
      if (p.step !== null) {
        const stride = p.run ? 16 : 11, lift = p.run ? 13 : 10;
        fx1 = fx0 + Math.sin(p.step + phase) * stride; fy = -Math.max(0, Math.cos(p.step + phase)) * lift;
      }
      const k = ik(hx, hipY, fx1, fy - 3, 17, 17, -1);
      limb([hx, hipY, k.ex, k.ey, fx1, fy - 3], 11, far ? PAL.skinSh : PAL.skin, 3.2);
      ctx.save(); ctx.translate(fx1 + 4, fy - 3); ctx.rotate(p.step !== null ? -0.25 : -0.12);
      cel(() => ell(2, 0, 11, 5.8), far ? PAL.skinSh : PAL.skin, PAL.skinSh, -2, -2, 3.2);
      ctx.restore();
    };
    leg(-8, -12, Math.PI, true);
    leg(8, 12, 0, false);

    // UPPER BODY frame: hips pivot for crouch + lean
    ctx.save();
    ctx.translate(0, co - 30); ctx.rotate(p.lean); ctx.translate(0, 30);
    if (p.tremble) ctx.translate(Math.sin(now * 0.09) * 1.8, 0);
    const toUpper = (x, y) => { const yy = y - co + 30, c = Math.cos(-p.lean), sn = Math.sin(-p.lean); return [x * c - yy * sn, x * sn + yy * c - 30]; };

    // FRONT ARM target (raised arms tuck behind the head so they never hide his face)
    const [ux, uy] = toUpper(p.hx, p.hy);
    let hx = ux, hy = uy;
    if (p.hand === 'shh') { hx = 25; hy = -84; }
    else if (p.hand === 'paw') { hx = 30 + Math.sin(now * 0.011) * 2; hy = -80; }
    else if (p.hand === 'up') { hx = 24 + Math.sin(now * 0.06) * 3; hy = -150; }
    else if (p.hand === 'run') { hx = 16 + Math.sin(p.step) * 16; hy = -54 - Math.abs(Math.cos(p.step)) * 6; }
    else if (p.hand === 'rest') { hx = 26; hy = -48; }
    const behind = p.hand === 'toss' || p.hand === 'up';
    const bone = behind ? 38 : 29;   // rubber-hose stretch for the big moves
    const arm = ik(15, -71, hx, hy, bone, bone, 1);
    anchor.hand = toWorld(arm.hx + 4, arm.hy - 10);
    const heldSize = p.hold === 'golden' ? 1.2 : p.hold === 'blue' ? 1.1 : 1;
    const frontArm = () => {
      if (p.hold) egg(arm.hx + 4, arm.hy - 10, 17 * heldSize, 22 * heldSize, p.hold, 0.15, now, true);
      limb([15, -71, arm.ex, arm.ey, arm.hx, arm.hy], 9.5, PAL.skin, 3.2);
      cel(() => circ(arm.hx, arm.hy, 7.5), PAL.skin, PAL.skinSh, -1.5, -2, 3);
      if (p.finger) limb([arm.hx + 1, arm.hy - 4, arm.hx + 2, arm.hy - 15], 4.5, PAL.skin, 2.4);
    };

    // SACK (on his back) + back arm gripping it
    const sk = drawSack(p, now);
    if (sk) {
      // the tossed egg arcs over his head and drops in behind him
      if (p.toss && p.toss.v < 0.96) {
        const v = p.toss.v, sx = arm.hx + 4, sy = arm.hy - 10;
        egg(lerp(sx, sk.mx, v), lerp(sy, sk.my - 4, v) - Math.sin(v * Math.PI) * 34, 14, 18, p.toss.cls, v * 7, now, false);
      }
      const e = ik(-14, -72, sk.gx, sk.gy, 20, 20, 1);
      limb([-14, -72, e.ex, e.ey, sk.gx, sk.gy], 9, PAL.skinSh, 3.2);
      cel(() => circ(sk.gx, sk.gy, 6.5), PAL.skinSh, PAL.skinSh, 0, 0, 3);
    } else {
      limb([-14, -72, -26, -96, -30, -122], 9, PAL.skinSh, 3.2);   // arms up in the air
      cel(() => circ(-30, -122, 6.5), PAL.skinSh, PAL.skinSh, 0, 0, 3);
    }
    if (behind) frontArm();

    // TUNIC (leopard print)
    const tunic = () => { ctx.beginPath(); ctx.moveTo(-20, -78); ctx.quadraticCurveTo(0, -88, 22, -78); ctx.bezierCurveTo(30, -64, 30, -46, 25, -30); ctx.lineTo(17, -24); ctx.lineTo(9, -31); ctx.lineTo(1, -23); ctx.lineTo(-7, -31); ctx.lineTo(-15, -24); ctx.lineTo(-23, -31); ctx.bezierCurveTo(-29, -46, -29, -64, -20, -78); ctx.closePath(); };
    cel(tunic, PAL.tunic, PAL.tunicSh, -4, -5, 0);
    ctx.save(); tunic(); ctx.clip(); ctx.fillStyle = PAL.spot;
    for (const [x, y, rx, ry] of SPOTS) { ell(x, y, rx, ry, x * 0.1); ctx.fill(); }
    ctx.restore();
    tunic(); inkStroke(3.4);

    drawBanditHead(p, now);
    if (!behind) frontArm();
    ctx.restore(); // upper body
    ctx.restore(); // bandit
  }

  // Returns the grip point + mouth of the sack (upper-body coords), or null.
  function drawSack(p, now) {
    if (p.sack <= 0) return null;
    const ss = p.sack * (1 + p.sackBump * 0.14), R = 24 * ss;
    const cx = -20 - R * 0.8, cy = -56 + R * 0.28;
    const mx = cx + R * 0.1, my = cy - R * 0.9;
    ctx.save();
    if (p.sackSway) { ctx.translate(mx + R * 0.48, my); ctx.rotate(p.sackSway * 0.6); ctx.translate(-(mx + R * 0.48), -my); }
    const body = () => {
      ctx.beginPath(); ctx.moveTo(mx - R * 0.48, my + R * 0.04);
      ctx.bezierCurveTo(cx - R * 1.3, cy - R * 0.3, cx - R * 1.18, cy + R * 1.0, cx, cy + R * 0.98);
      ctx.bezierCurveTo(cx + R * 1.18, cy + R * 1.0, cx + R * 1.24, cy - R * 0.3, mx + R * 0.48, my + R * 0.04);
      ctx.closePath();
    };
    cel(body, PAL.sack, PAL.sackSh, -R * 0.18, -R * 0.16, 3.4);
    // patch with a golden-egg emblem (loot!)
    ctx.save(); ctx.translate(cx - R * 0.12, cy + R * 0.32); ctx.rotate(-0.14);
    rrect(-R * 0.36, -R * 0.3, R * 0.72, R * 0.6, R * 0.12); ctx.fillStyle = PAL.patch; ctx.fill(); inkStroke(2.4);
    egg(0, R * 0.02, R * 0.15, R * 0.2, 'golden', 0.1, now, false);
    ctx.restore();
    // opening, eggs peeking out, rolled lip
    ell(mx, my, R * 0.5, R * 0.17); ctx.fillStyle = PAL.sackIn; ctx.fill(); inkStroke(3);
    p.peek.forEach((cls, i) => { const n = p.peek.length; egg(mx + (i - (n - 1) / 2) * R * 0.3, my - 3, 7.5, 9.5, cls, (i - 1) * 0.25, now, false); });
    ctx.beginPath(); ctx.ellipse(mx, my, R * 0.5, R * 0.17, 0, 0.1, Math.PI - 0.1);
    ctx.strokeStyle = INK; ctx.lineWidth = 8; ctx.stroke(); ctx.strokeStyle = PAL.sack; ctx.lineWidth = 4; ctx.stroke();
    anchor.sack = toWorld(cx, cy); anchor.sackMouth = toWorld(mx, my); anchor.sackR = R * L.bandit.s;
    ctx.restore();
    return { gx: mx + R * 0.48, gy: my + 2, mx, my };
  }

  function drawBanditHead(p, now) {
    ctx.save(); ctx.translate(6, -112);
    // mask ribbons flutter behind
    const flap = Math.sin(now * 0.012) * 3 + (p.run || !p.ground ? Math.sin(now * 0.05) * 5 : 0);
    ctx.fillStyle = PAL.mask;
    ctx.beginPath(); ctx.moveTo(-30, -6); ctx.quadraticCurveTo(-46, -14 + flap, -60, -8 + flap); ctx.lineTo(-57, -1 + flap); ctx.quadraticCurveTo(-44, -4 + flap * 0.5, -30, 1); ctx.closePath(); ctx.fill(); inkStroke(2.4);
    ctx.beginPath(); ctx.moveTo(-30, 0); ctx.quadraticCurveTo(-42, 4 - flap, -54, 10 - flap); ctx.lineTo(-50, 15 - flap); ctx.quadraticCurveTo(-40, 8, -30, 5); ctx.closePath(); ctx.fill(); inkStroke(2.4);
    // ear + head
    cel(() => circ(-30, 6, 9), PAL.skin, PAL.skinSh, -2, -2, 3.2);
    const head = () => ell(0, 0, 36, 34);
    cel(head, PAL.skin, PAL.skinSh, -5, -6, 0);
    ctx.save(); head(); ctx.clip();
    ctx.fillStyle = 'rgba(70,80,110,0.17)'; ell(16, 22, 26, 14); ctx.fill();   // stubble
    ctx.fillStyle = 'rgba(255,120,110,0.35)'; ell(27, 13, 6, 4); ctx.fill();    // blush
    // burglar mask band
    ctx.beginPath(); ctx.moveTo(-40, -8); ctx.quadraticCurveTo(0, -15, 40, -9); ctx.lineTo(40, 8); ctx.quadraticCurveTo(0, 3, -40, 9); ctx.closePath();
    ctx.fillStyle = PAL.mask; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-34, -7); ctx.quadraticCurveTo(0, -13, 36, -8); ctx.stroke();
    ctx.restore();
    head(); inkStroke(3.4);
    // eyes
    for (const [x, y] of [[6, -1], [24, -2]]) banditEye(x, y, p, now);
    // unibrow
    ctx.strokeStyle = PAL.hair; ctx.lineWidth = 6; ctx.lineCap = 'round';
    const bu = p.eyes === 'wide' ? -6 : p.mouth === 'worried' ? -2 : 0;
    ctx.beginPath(); ctx.moveTo(-6, -15 + bu); ctx.quadraticCurveTo(14, -22 + bu, 34, -16 + bu); ctx.stroke();
    // nose
    cel(() => circ(38, 11, 9.5), PAL.nose, PAL.skinSh, -2, -2, 3.2);
    // mouth
    ctx.lineCap = 'round';
    if (p.mouth === 'grinBig') {
      ctx.beginPath(); ctx.moveTo(8, 19); ctx.quadraticCurveTo(21, 36, 34, 17); ctx.closePath(); ctx.fillStyle = '#5a1a22'; ctx.fill();
      ctx.save(); ctx.clip(); ctx.fillStyle = '#fff'; ctx.fillRect(6, 16, 30, 5); ctx.fillStyle = PAL.tongue; ell(21, 30, 7, 4); ctx.fill(); ctx.restore();
      inkStroke(3);
    } else if (p.mouth === 'o') {
      ell(22, 24, 5.5, 7); ctx.fillStyle = '#5a1a22'; ctx.fill(); inkStroke(3);
    } else if (p.mouth === 'worried') {
      ctx.beginPath(); ctx.moveTo(10, 24); ctx.quadraticCurveTo(16, 19, 22, 23); ctx.quadraticCurveTo(28, 27, 33, 21); inkStroke(3);
    } else if (p.mouth === 'shh') {
      ctx.beginPath(); ctx.moveTo(14, 22); ctx.quadraticCurveTo(21, 26, 28, 22); inkStroke(3);
    } else {
      ctx.beginPath(); ctx.moveTo(9, 20); ctx.quadraticCurveTo(21, 30, 33, 17); inkStroke(3);
      ctx.fillStyle = '#fff'; ctx.fillRect(17, 21.5, 5, 4); ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.strokeRect(17, 21.5, 5, 4);
    }
    // hair (stands on end when scared) + a bone stuck in it
    ctx.save(); ctx.translate(0, -18); ctx.scale(1, 1 + p.hairUp * 0.55 + (p.jiggle || 0) * 0.12); ctx.translate(0, 18);
    const hair = () => { ctx.beginPath(); ctx.moveTo(-36, 0); ctx.lineTo(-42, -10); ctx.lineTo(-34, -13); ctx.lineTo(-40, -26); ctx.lineTo(-27, -24); ctx.lineTo(-28, -40); ctx.lineTo(-14, -31); ctx.lineTo(-8, -46); ctx.lineTo(2, -33); ctx.lineTo(12, -45); ctx.lineTo(16, -31); ctx.lineTo(28, -38); ctx.lineTo(27, -25); ctx.lineTo(38, -24); ctx.lineTo(33, -15); ctx.quadraticCurveTo(14, -25, -4, -22); ctx.quadraticCurveTo(-26, -19, -36, 0); ctx.closePath(); };
    cel(hair, PAL.hair, PAL.hairSh, -3, -3, 3.4);
    ctx.restore();
    ctx.save(); ctx.translate(-9, -36 - p.hairUp * 12 - (p.jiggle || 0) * 5); ctx.rotate(-0.32 + (p.jiggle || 0) * 0.25);
    const bone = () => { rrect(-13, -3.2, 26, 6.4, 3); };
    for (const [bx, by] of [[-13, -3.5], [-13, 3.5], [13, -3.5], [13, 3.5]]) { cel(() => circ(bx, by, 4.4), PAL.bone, PAL.boneSh, -1, -1, 2.4); }
    cel(bone, PAL.bone, PAL.boneSh, -1, -1, 0);
    ctx.restore();
    if (p.bandage) {   // souvenir from the last bust
      ctx.save(); ctx.translate(-15, 19); ctx.rotate(-0.45);
      for (const a of [0, Math.PI / 2]) { ctx.save(); ctx.rotate(a); rrect(-11, -3.5, 22, 7, 3); ctx.fillStyle = '#fbe0bd'; ctx.fill(); inkStroke(2); ctx.restore(); }
      ctx.restore();
    }
    if (p.sweat) {
      const t = (now * 0.0018) % 1;
      ctx.globalAlpha = 1 - t; ctx.fillStyle = '#8fd8ff';
      const sx = -32, sy = -16 + t * 22;
      ctx.beginPath(); ctx.moveTo(sx, sy - 8); ctx.quadraticCurveTo(sx + 6, sy, sx, sy + 5); ctx.quadraticCurveTo(sx - 6, sy, sx, sy - 8); ctx.fill(); inkStroke(2);
      ctx.globalAlpha = 1;
    }
    if (p.exclaim) {
      const bounce = Math.abs(Math.sin(now * 0.02)) * 4;
      outlinedText('!', 8, -70 - p.hairUp * 14 - bounce, 34, '#ff4b3e', 7);
    }
    ctx.restore();
  }

  function banditEye(x, y, p, now) {
    const blink = p.eyes === 'normal' && (now % 3900) < 110;
    ctx.lineCap = 'round';
    if (p.eyes === 'happy' || blink) {
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
      ctx.beginPath(); if (blink) { ctx.moveTo(x - 6, y); ctx.lineTo(x + 6, y); } else ctx.arc(x, y + 3, 5.5, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke(); return;
    }
    if (p.eyes === 'spiral') {
      ell(x, y, 7.5, 8.5); ctx.fillStyle = '#fff'; ctx.fill(); inkStroke(2);
      ctx.beginPath(); for (let a = 0; a < 11; a += 0.4) { const rr = a * 0.6, px = x + Math.cos(a + now * 0.02) * rr, py = y + Math.sin(a + now * 0.02) * rr; a ? ctx.lineTo(px, py) : ctx.moveTo(px, py); } inkStroke(1.6);
      return;
    }
    const wide = p.eyes === 'wide';
    const rx = wide ? 9.5 : 7, ry = wide ? 11 : p.eyes === 'shifty' ? 6.2 : 8;
    ell(x, y, rx, ry); ctx.fillStyle = '#ffffff'; ctx.fill(); inkStroke(2);
    if (p.eyes === 'dollar') { ctx.fillStyle = '#ffd540'; star4(x, y + 1, 8); inkStroke(1.6); return; }   // star-struck eyes
    const px = x + (wide ? 0 : p.look * (p.eyes === 'shifty' ? 3.2 : 2.4)), py = y + 1;
    ctx.fillStyle = INK; circ(px, py, wide ? 2.4 : 3.4); ctx.fill();
    ctx.fillStyle = '#fff'; circ(px - 1.2, py - 1.2, 1.1); ctx.fill();
  }

  /* ----------------------------- effects/fx ------------------------------ */
  function detect(view, now) {
    if (view.phase === 'IDLE') { fx.shades = null; fx.dropped = fx.sackDropped = fx.twinkled = false; fx.ringsFired = 0; }
    const s = L.s;
    // egg caught → sparkles + a cheeky word at the sack
    if (view.level > fx.level && view.level > 0 && anchor.sackMouth) {
      const cls = (view.stack && view.stack[view.level - 1]) || 'normal';
      const col = cls === 'golden' ? '#ffd540' : cls === 'blue' ? '#8cc4ff' : cls === 'mult' ? '#e7b3ff' : '#ffffff';
      burst('spark', anchor.sackMouth.x, anchor.sackMouth.y, cls === 'golden' || cls === 'mult' ? 16 : 9, col);
      const word = view.catchText || (cls === 'golden' ? 'GOLD!' : CATCH_WORDS[fx.word++ % CATCH_WORDS.length]);
      floats.push({ text: word, x: anchor.sackMouth.x - 8 * s, y: anchor.sackMouth.y - 44 * s, vy: -0.5, life: 0, max: 900,
        size: (cls === 'mult' ? 34 : cls === 'golden' ? 28 : 24) * s, color: col, rot: cls === 'mult' ? 0.1 : -0.12, burst: cls === 'mult' });
    }
    fx.level = view.level;
    // reveal → golden/blue sparkle
    const rk = view.reveal ? view.reveal.cls + ':' + view.reveal.at : '';
    if (rk && rk !== fx.revealKey && view.reveal.cls !== 'normal') burst('spark', L.egg.x, L.egg.y, view.reveal.cls === 'golden' ? 14 : 7, view.reveal.cls === 'golden' ? '#ffe46b' : '#b8d8ff');
    fx.revealKey = rk;
    // bubble POP → droplets, the shades take off
    if (view.popAt >= 0 && view.popAt !== fx.popAt) {
      if (anchor.bubble) {
        burst('drop', anchor.bubble.x, anchor.bubble.y, 8, '#cdeeff');
        floats.push({ text: 'POP!', x: anchor.bubble.x, y: anchor.bubble.y - 10 * s, vy: -0.4, life: 0, max: 700, size: 26 * s, color: '#ffffff', rot: 0.12 });
      }
      if (anchor.shades) fx.shades = { x: anchor.shades.x, y: anchor.shades.y, rot: anchor.shadesRot, vx: 2.6 * s, vy: -9 * s, vr: 0.24, landed: false };
    }
    fx.popAt = view.popAt;
    // ROAR
    if (view.bustAt >= 0 && view.bustAt !== fx.bustAt && anchor.mouth) {
      floats.push({ text: 'ROAR!', x: (anchor.zzz ? anchor.zzz.x : anchor.mouth.x) + 10 * s, y: (anchor.zzz ? anchor.zzz.y : anchor.mouth.y) - 44 * s, vy: -0.2, life: 0, max: 900, size: 40 * s, color: '#ffe14d', rot: -0.12, burst: true });
    }
    fx.bustAt = view.bustAt;
    if (view.phase === 'ESCAPE' && view.bustAt >= 0) {
      const pb = (now - view.bustAt) / view.bustDur;
      while (fx.ringsFired < 2 && pb >= 0.04 + fx.ringsFired * 0.12 && anchor.mouth) {
        rings.push({ x: anchor.mouth.x, y: anchor.mouth.y, life: 0, max: 460, r0: 14 * s, r1: 120 * s }); fx.ringsFired++;
      }
    }
    if (view.phase === 'CRACK') {
      const pb = (now - view.bustAt) / view.bustDur;
      while (fx.ringsFired < 3 && pb >= 0.04 + fx.ringsFired * 0.1 && anchor.mouth) {
        rings.push({ x: anchor.mouth.x, y: anchor.mouth.y, life: 0, max: 460, r0: 14 * s, r1: 120 * s });
        fx.ringsFired++;
      }
      if (pb >= 0.18 && !fx.dropped && anchor.hand) { fx.dropped = true; parts.push({ kind: 'fallEgg', cls: view.bustEgg || 'normal', x: anchor.hand.x, y: anchor.hand.y, vx: -0.6, vy: -2, g: 0.5, life: 0, max: 2000, size: 1, rot: 0, vr: -0.12 }); }
      if (pb >= 0.42 && !fx.sackDropped && anchor.sack && view.level > 0) {
        fx.sackDropped = true;
        parts.push({ kind: 'sack', x: anchor.sack.x, y: anchor.sack.y, vx: -0.4, vy: -3, g: 0.55, life: 0, max: 2400, size: anchor.sackR, rot: 0, vr: -0.03 });
      }
      if (pb >= 0.93 && !fx.twinkled) { fx.twinkled = true; parts.push({ kind: 'twinkle', x: W * 0.1, y: L.top + 6, vx: 0, vy: 0, g: 0, life: 0, max: 700, size: 22 * s }); }
    }
    // escape → a few eggs bounce out of the sack; celebration → bursts on every hop, confetti for big wins
    if (view.cashAt >= 0 && view.cashAt !== fx.cashAt && anchor.sackMouth) {
      burst('coin', anchor.sackMouth.x, anchor.sackMouth.y, view.phase === 'CELEBRATE' ? 14 : 6);
      burst('spark', anchor.sackMouth.x, anchor.sackMouth.y, 10, '#fff3a0');
      fx.beat = 0;
    }
    fx.cashAt = view.cashAt;
    if (view.phase === 'CELEBRATE' && anchor.sackMouth) {
      const tier = view.tier || 0, beat = 560 - tier * 45, n = Math.floor((now - view.cashAt) / beat);
      if (n > fx.beat) {
        fx.beat = n;
        burst('coin', anchor.sackMouth.x, anchor.sackMouth.y, 3 + tier * 3);
        if (tier >= 1) confetti(W * (0.15 + Math.random() * 0.7), L.top - 10, 8 + tier * 10);
      }
    }
  }

  function burst(kind, x, y, n, color) {
    const s = L.s;
    for (let i = 0; i < n; i++) {
      const a = kind === 'coin' ? -Math.PI / 2 + (Math.random() - 0.5) * 1.8 : Math.random() * TAU;
      const sp = (kind === 'coin' ? 5 + Math.random() * 7 : kind === 'drop' ? 2 + Math.random() * 4 : 2 + Math.random() * 5) * clamp(s, 0.7, 1.3);
      parts.push({
        kind, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - (kind === 'coin' ? 3 : 0),
        g: kind === 'spark' ? 0.06 : kind === 'drop' ? 0.3 : 0.45, life: 0, max: 520 + Math.random() * 480,
        size: (kind === 'coin' ? 8 + Math.random() * 4 : kind === 'drop' ? 3 + Math.random() * 3 : 4 + Math.random() * 5) * clamp(s, 0.7, 1.3),
        rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, color,
      });
    }
  }

  function confetti(x, y, n) {
    const s = clamp(L.s, 0.7, 1.3), colors = ['#ffd540', '#ff6b9a', '#7be06a', '#5a9cff', '#c77dff', '#ffffff'];
    for (let i = 0; i < n; i++) parts.push({ kind: 'confetti', x: x + (Math.random() - 0.5) * W * 0.5, y, vx: (Math.random() - 0.5) * 3, vy: 1 + Math.random() * 3,
      g: 0.05, life: 0, max: 1800 + Math.random() * 900, size: (7 + Math.random() * 6) * s, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, color: colors[i % colors.length] });
  }

  function splat(x, y, n) {
    const s = L.s;
    for (let i = 0; i < n; i++) {
      const a = -Math.PI * (0.1 + Math.random() * 0.8);
      const sp = (2 + Math.random() * 5) * s;
      parts.push({ kind: i % 3 ? 'yolk' : 'shell', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 0.4, life: 0, max: 600 + Math.random() * 400, size: (3 + Math.random() * 5) * s, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.5, color: '#ffc21f' });
    }
    parts.push({ kind: 'puddle', x, y: L.floorY + 2, vx: 0, vy: 0, g: 0, life: 0, max: 1400, size: 26 * s });
  }

  function drawFx(now, dt) {
    const k = dt / 16.67, s = L.s;
    // shockwave arcs from the roar
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i]; r.life += dt; const t = r.life / r.max;
      if (t >= 1) { rings.splice(i, 1); continue; }
      const rad = lerp(r.r0, r.r1, easeOut(t));
      ctx.globalAlpha = 1 - t * t; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(r.x, r.y, rad, Math.PI * 0.74, Math.PI * 1.2);
      ctx.strokeStyle = INK; ctx.lineWidth = (7 * (1 - t) + 3) * s; ctx.stroke();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = (5 * (1 - t) + 1.5) * s; ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life += dt; p.vy += p.g * k; p.x += p.vx * k; p.y += p.vy * k; p.rot += (p.vr || 0) * k;
      const t = p.life / p.max;
      if (p.kind === 'fallEgg' && p.y >= L.floorY - 8 * s) { splat(p.x, L.floorY - 6 * s, 14); parts.splice(i, 1); continue; }
      if (p.kind === 'sack' && p.y >= L.floorY - p.size * 0.6) { splat(p.x, L.floorY - 8 * s, 26); shake(6, 200); floats.push({ text: 'SPLAT!', x: p.x, y: p.y - 34 * s, vy: -0.4, life: 0, max: 800, size: 26 * s, color: '#ffc21f', rot: 0.1 }); parts.splice(i, 1); continue; }
      if (t >= 1) { parts.splice(i, 1); continue; }
      const a = clamp01(p.kind === 'twinkle' ? Math.sin(t * Math.PI) : 1 - Math.pow(t, 2));
      ctx.save(); ctx.globalAlpha = a; ctx.translate(p.x, p.y); ctx.rotate(p.rot || 0);
      if (p.kind === 'coin') {   // tumbling golden mini-eggs
        const sx = Math.abs(Math.cos(p.life * 0.012)) * 0.8 + 0.2;
        ctx.restore(); ctx.save(); ctx.globalAlpha = a;
        egg(p.x, p.y, p.size * 0.8 * sx, p.size, p.cls || 'golden', p.rot || 0, now, false);
      } else if (p.kind === 'confetti') {
        ctx.fillStyle = p.color; ctx.scale(Math.cos(p.life * 0.02), 1); ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      } else if (p.kind === 'spark') { ctx.fillStyle = p.color || '#fff'; star4(0, 0, p.size); }
      else if (p.kind === 'drop') { ctx.fillStyle = p.color; circ(0, 0, p.size); ctx.fill(); ctx.strokeStyle = 'rgba(42,27,20,0.5)'; ctx.lineWidth = 1.2; ctx.stroke(); }
      else if (p.kind === 'dust') { ctx.globalAlpha = a * 0.7; ctx.fillStyle = '#f1e2c2'; circ(0, 0, p.size * (0.6 + t * 0.8)); ctx.fill(); }
      else if (p.kind === 'yolk') { ctx.fillStyle = p.color; circ(0, 0, p.size); ctx.fill(); }
      else if (p.kind === 'shell') { ctx.fillStyle = '#fff7e6'; ctx.beginPath(); ctx.moveTo(-p.size, p.size * 0.6); ctx.lineTo(0, -p.size); ctx.lineTo(p.size, p.size * 0.6); ctx.closePath(); ctx.fill(); inkStroke(1.4); }
      else if (p.kind === 'puddle') { ctx.globalAlpha = a; ctx.fillStyle = '#ffc21f'; ell(0, 0, p.size, p.size * 0.3); ctx.fill(); ctx.fillStyle = '#fff4d6'; ell(-p.size * 0.5, -1, p.size * 0.28, p.size * 0.1); ctx.fill(); }
      else if (p.kind === 'twinkle') { ctx.fillStyle = '#ffffff'; star4(0, 0, p.size * (0.4 + Math.sin(t * Math.PI))); ctx.fillStyle = '#ffe14d'; star4(0, 0, p.size * 0.5 * Math.sin(t * Math.PI)); }
      else if (p.kind === 'fallEgg') { ctx.restore(); egg(p.x, p.y, 17 * s, 22 * s, p.cls, p.rot, now); continue; }
      else if (p.kind === 'sack') {
        ctx.restore(); ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        const R = p.size;
        cel(() => { ctx.beginPath(); ctx.moveTo(-R * 0.4, -R * 0.85); ctx.bezierCurveTo(-R * 1.3, -R * 0.3, -R * 1.2, R * 1.0, 0, R * 0.95); ctx.bezierCurveTo(R * 1.2, R * 1.0, R * 1.3, -R * 0.3, R * 0.4, -R * 0.85); ctx.closePath(); }, PAL.sack, PAL.sackSh, -R * 0.18, -R * 0.16, 3);
        ctx.fillStyle = PAL.sackSh; ell(0, -R * 0.86, R * 0.42, R * 0.13); ctx.fill(); inkStroke(2.5);
        egg(0, R * 0.25, R * 0.18, R * 0.24, 'golden', 0, now, false);
        ctx.restore(); continue;
      }
      ctx.restore();
    }
    // comic words
    for (let i = floats.length - 1; i >= 0; i--) {
      const f = floats[i]; f.life += dt; f.y += f.vy * k;
      const t = f.life / f.max;
      if (t >= 1) { floats.splice(i, 1); continue; }
      const sc = easeOutBack(clamp01(t / 0.22));
      const half = f.size * (f.burst ? 2.4 : f.text.length * 0.3 + 0.4);
      f.x = clamp(f.x, half + 6, W - half - 6);
      ctx.save(); ctx.globalAlpha = t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1;
      ctx.translate(f.x, f.y); ctx.rotate(f.rot || 0); ctx.scale(sc, sc);
      if (f.burst) {
        ctx.beginPath();
        for (let j = 0; j < 24; j++) { const a = (j / 24) * TAU, rr = f.size * (j % 2 ? 1.05 : 1.55); const px = Math.cos(a) * rr * 1.5, py = Math.sin(a) * rr * 0.85; j ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
        ctx.closePath(); ctx.fillStyle = '#ff5a3c'; ctx.fill(); inkStroke(4);
      }
      outlinedText(f.text, 0, 0, f.size, f.color, f.size * 0.24);
      ctx.restore();
    }
  }

  /* -------------------------- multiplier + speech ------------------------ */
  function drawMultiplier(view, now) {
    const ph = view.phase;
    if (ph === 'IDLE' || ph === 'CASHOUT' || ph === 'CRACK') return;
    const bump = view.catchAt >= 0 && now - view.catchAt < 380 ? Math.sin(Math.PI * ((now - view.catchAt) / 380)) * 0.22 : 0;
    const sc = L.multScale * (1 + bump);
    const txt = fmtMult(view.multiplier), col = tierColor(view.multiplier);
    ctx.save(); ctx.translate(L.multX, L.multY); ctx.scale(sc, sc); ctx.rotate(-0.035);
    ctx.font = '400 80px "Lilita One", "Arial Rounded MT Bold", "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    ctx.lineWidth = 15; ctx.strokeStyle = INK; ctx.fillStyle = INK;
    ctx.strokeText(txt, 0, 7); ctx.fillText(txt, 0, 7); ctx.strokeText(txt, 0, 0);
    const gr = ctx.createLinearGradient(0, -32, 0, 30);
    gr.addColorStop(0, mix(col, '#ffffff', 0.6)); gr.addColorStop(0.55, col); gr.addColorStop(1, mix(col, '#7a3a00', 0.25));
    ctx.fillStyle = gr; ctx.fillText(txt, 0, 0);
    ctx.restore();
  }

  function drawSpeech(view, now) {
    let text = null, age = 0;
    if (view.phase === 'IDLE' && enterProgress(view, now) >= 1) {
      const lines = view.idleLines || IDLE_LINES;
      const cyc = 4600, t = now % cyc;
      if (t > 350 && t < 3900) { text = lines[Math.floor(now / cyc) % lines.length]; age = t - 350; }
    } else if (view.phase === 'REVEAL' && view.reveal && view.reveal.cls === 'golden' && now - view.reveal.at < 1500) {
      text = 'Ooh, shiny!'; age = now - view.reveal.at;
    }
    if (!text) return;
    const s = L.s, fs = Math.round(15 * clamp(s, 0.9, 1.3));
    ctx.font = `600 ${fs}px Fredoka, "Trebuchet MS", sans-serif`;
    const bw = ctx.measureText(text).width + 24, bh = fs + 18;
    const bs = L.bandit.s, headX = L.bandit.x + 10 * bs, headY = L.bandit.y - 160 * bs;
    const cx = clamp(headX + 14 * s, bw / 2 + 12, W - bw / 2 - 12), cy = headY - bh / 2;
    const k = easeOutBack(clamp01(age / 240));
    ctx.save(); ctx.translate(cx, cy); ctx.scale(k, k);
    rrect(-bw / 2, -bh / 2, bw, bh, 14);
    ctx.fillStyle = '#ffffff'; ctx.fill(); inkStroke(3);
    const tx = clamp(headX - cx, -bw / 2 + 16, bw / 2 - 16);
    ctx.beginPath(); ctx.moveTo(tx - 7, bh / 2 - 1.5); ctx.lineTo(tx - 3, bh / 2 + 11); ctx.lineTo(tx + 7, bh / 2 - 1.5); ctx.closePath();
    ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(tx - 7, bh / 2); ctx.lineTo(tx - 3, bh / 2 + 11); ctx.lineTo(tx + 7, bh / 2); inkStroke(3);
    ctx.fillStyle = INK; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, 0, 1);
    ctx.restore();
  }

  function setNight(on) { if (night === !!on) return; night = !!on; if (L) paintBackground(); }
  return { resize, start, stop, shake, setShake, forceDraw, setNight };
}


export { createRenderer, clamp, clamp01, fmtMult };
