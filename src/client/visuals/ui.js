import { ECONOMY, MATH, RARITY, EGG_CLASSES } from '../../shared/config.js';
import { clamp01, fmtMult } from './render.js';

/* =============================================================================
 * UI  —  DOM HUD wiring. Owns everything outside the canvas: balance, bet
 * stepper + quick bets, the one big button (BET → CASH OUT with a draining timer),
 * auto cash-out, recent rounds, result banner, sound/speed, rules and the
 * hidden debug panel. It calls back into a controller (main.js) and never
 * touches game math directly.
 * ========================================================================== */

function createUI(controller) {
  const $ = (id) => document.getElementById(id);
  const el = {
    balance: $('balance'), balanceBox: $('balanceBox'),
    betAmount: $('betAmount'), betDec: $('betDec'), betInc: $('betInc'),
    primaryBtn: $('primaryBtn'), primaryLabel: $('primaryLabel'), primarySub: $('primarySub'), timer: $('timerBar'),
    autoInput: $('autoCashInput'), autoToggle: $('autoToggle'),
    settingsBtn: $('settingsBtn'), infoBtn: $('infoBtn'), quickBets: $('quickBets'),
    settingsModal: $('settingsModal'), setClose: $('setClose'), setDone: $('setDone'), setRules: $('setRules'), setReset: $('setReset'),
    setSound: $('setSound'), setMusic: $('setMusic'), setShake: $('setShake'), speedHint: $('speedHint'),
    infoModal: $('infoModal'), infoClose: $('infoClose'), infoOk: $('infoOk'),
    history: $('history'),
    banner: $('winBanner'), bannerTitle: $('bannerTitle'), bannerSub: $('bannerSub'),
    fairPill: $('fairPill'), setFair: $('setFair'), fairModal: $('fairModal'), fairClose: $('fairClose'), fairDone: $('fairDone'),
    fairHash: $('fairHash'), fairCopy: $('fairCopy'), fairClient: $('fairClient'), fairRandom: $('fairRandom'),
    fairNonce: $('fairNonce'), fairRotate: $('fairRotate'), fairHint: $('fairHint'), fairRounds: $('fairRounds'),
    debug: $('debug'),
    dbgForceWin: $('dbgForceWin'), dbgForceLoss: $('dbgForceLoss'), dbgRtp: $('dbgRtp'),
    dbgReset: $('dbgReset'), dbgClose: $('dbgClose'), dbgSim: $('dbgSim'), dbgSimOut: $('dbgSimOut'),
  };

  const fmt = (n) => ECONOMY.CURRENCY + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // Mouse clicks shouldn't leave focus on a button, so Space keeps meaning "bet / cash out".
  const tap = (btn, fn) => btn.addEventListener('click', (e) => { fn(e); if (e.detail > 0) btn.blur(); });

  // ------------------------------ controls ---------------------------------
  tap(el.betDec, () => controller.onBetStep(-1));
  tap(el.betInc, () => controller.onBetStep(+1));
  const quick = ECONOMY.BET_STEPS.map((v, i) => [v, i]).filter(([, i]) => i % 2 === 1);   // e.g. 1 · 5 · 25 · 100
  const quickBtns = quick.map(([v, i]) => {
    const b = document.createElement('button');
    b.textContent = Number.isInteger(v) ? String(v) : v.toFixed(2);
    b.setAttribute('aria-label', 'Bet ' + ECONOMY.CURRENCY + v);
    tap(b, () => controller.onSetBet(i));
    el.quickBets.appendChild(b);
    return { b, v, i };
  });
  tap(el.primaryBtn, () => controller.onPrimary());

  // modals: rules + settings (one open at a time, focus returns to the opener)
  let lastFocus = null;
  const anyModal = () => document.querySelector('.modal.open');
  function openModal(m, focusEl) {
    const cur = anyModal(); if (cur) cur.classList.remove('open'); else lastFocus = document.activeElement;
    m.classList.add('open');
    const card = m.querySelector('.modal-card'); if (card) card.scrollTop = 0;
    focusEl.focus({ preventScroll: true });
  }
  // Keyboard users get focus back on the opener; after a mouse/touch close, focus is
  // released so the Space bar goes straight back to "play / cash out".
  function closeModal(m, e) {
    m.classList.remove('open');
    if (anyModal()) return;
    if (e && e.detail > 0) { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }
    else if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  const openInfo = () => openModal(el.infoModal, el.infoOk);
  const openSettings = () => { controller.onOpenSettings(); openModal(el.settingsModal, el.setDone); };
  tap(el.infoBtn, openInfo);
  tap(el.settingsBtn, openSettings);
  el.infoClose.addEventListener('click', (e) => closeModal(el.infoModal, e));
  el.infoOk.addEventListener('click', (e) => closeModal(el.infoModal, e));
  el.setClose.addEventListener('click', (e) => closeModal(el.settingsModal, e));
  el.setDone.addEventListener('click', (e) => closeModal(el.settingsModal, e));
  el.setRules.addEventListener('click', openInfo);
  for (const m of [el.infoModal, el.settingsModal, el.fairModal]) m.addEventListener('click', (e) => { if (e.target === m) closeModal(m, e); });

  // provably fair panel
  const FAIR_HINT = el.fairHint.textContent;
  const setFairHint = (text, kind) => { el.fairHint.textContent = text; el.fairHint.className = 'hint' + (kind ? ' ' + kind : ''); };
  const openFair = (key) => {
    setFairHint(FAIR_HINT, '');
    controller.onOpenFair(key || null);
    openModal(el.fairModal, el.fairDone);
    if (key) { const item = el.fairRounds.querySelector(`[data-key="${key}"]`); if (item) item.scrollIntoView({ block: 'nearest' }); }
  };
  tap(el.fairPill, () => openFair());
  el.setFair.addEventListener('click', () => openFair());
  el.fairClose.addEventListener('click', (e) => closeModal(el.fairModal, e));
  el.fairDone.addEventListener('click', (e) => closeModal(el.fairModal, e));
  el.fairCopy.addEventListener('click', () => copyText(el.fairHash.textContent, el.fairCopy));
  el.fairRandom.addEventListener('click', () => { el.fairClient.value = controller.onRandomClientSeed(); setFairHint('New client seed ready. Tap Change seeds to use it.', ''); });
  el.fairRotate.addEventListener('click', () => rotateSeeds());
  async function rotateSeeds() { const res = await controller.onRotateSeeds(el.fairClient.value.trim()); setFairHint(res.message, res.ok ? 'good' : 'bad'); }
  function copyText(text, btn) {
    const done = () => { const t = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = t; }, 1200); };
    const fallback = () => { const r = document.createRange(); r.selectNodeContents(el.fairHash); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r); };
    try { navigator.clipboard.writeText(text).then(done, fallback); } catch (e) { fallback(); }
  }
  // "How results are calculated": odds and jump ranges straight from the config
  (function fillHowTables() {
    const pctTxt = (x) => (Math.round(x * 1000) / 10) + '%';
    const rows = [];
    let prev = null;
    for (let lvl = 1; lvl <= 12; lvl++) {
      const w = RARITY.weightsFor(lvl), sum = w.normal + w.blue + w.golden;
      const sig = [w.normal / sum, w.blue / sum, w.golden / sum].map(pctTxt).join('|');
      if (prev && prev.sig === sig) prev.to = lvl; else { prev = { from: lvl, to: lvl, sig }; rows.push(prev); }
    }
    const label = (r, last) => last ? `Egg ${r.from}+` : r.from === r.to ? `Egg ${r.from}` : `Eggs ${r.from}–${r.to}`;
    $('howOdds').innerHTML = '<tr><th>Egg odds</th><th>Normal</th><th>Blue</th><th>Golden</th></tr>' +
      rows.map((r, i) => `<tr><td>${label(r, i === rows.length - 1)}</td>${r.sig.split('|').map((v) => `<td>${v}</td>`).join('')}</tr>`).join('');
    $('howJumps').innerHTML = '<tr><th>Egg type</th><th>Multiplier grows by</th></tr>' +
      ['normal', 'blue', 'golden'].map((c) => { const [lo, hi] = EGG_CLASSES[c].growth; return `<tr><td>${c[0].toUpperCase() + c.slice(1)}</td><td>×${(1 + lo).toFixed(2)} to ×${(1 + hi).toFixed(2)}</td></tr>`; }).join('');
  })();

  // settings controls
  el.setSound.addEventListener('click', () => controller.onToggleMute());
  el.setMusic.addEventListener('click', () => controller.onToggleMusic());
  el.setShake.addEventListener('click', () => controller.onToggleShake());
  el.settingsModal.querySelectorAll('[data-speed]').forEach((b) => b.addEventListener('click', () => controller.onSetSpeed(+b.dataset.speed)));
  el.setReset.addEventListener('click', () => controller.onResetBalance());

  // Game info comes straight from the config, so it can never drift from the math.
  const pct = +(MATH.RTP_TARGET * 100).toFixed(2) + '%';
  document.querySelectorAll('[data-rtp]').forEach((n) => { n.textContent = pct; });
  const money0 = (n) => ECONOMY.CURRENCY + (Number.isInteger(n) ? n.toLocaleString('en-US') : n.toFixed(2));
  $('factMaxWin').textContent = Math.round(MATH.MAX_MULT).toLocaleString('en-US') + '×';
  $('factMinBet').textContent = money0(ECONOMY.BET_STEPS[0]);
  $('factMaxBet').textContent = money0(ECONOMY.BET_STEPS[ECONOMY.BET_STEPS.length - 1]);

  tap(el.autoToggle, () => {
    const on = el.autoToggle.classList.toggle('on');
    el.autoToggle.setAttribute('aria-checked', on ? 'true' : 'false');
    el.autoInput.disabled = !on;
    controller.onAutoCashChange(on ? readAuto() : null);
  });
  function readAuto() {
    let v = parseFloat(el.autoInput.value);
    if (!Number.isFinite(v) || v < 1.01) v = 1.01;
    el.autoInput.value = v.toFixed(2);
    return v;
  }
  el.autoInput.addEventListener('change', () => { if (el.autoToggle.classList.contains('on')) controller.onAutoCashChange(readAuto()); });

  // keyboard: Space = play / cash out, C = cash out, T = speed, M = mute, D = debug
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.key === 'Escape' && anyModal()) { closeModal(anyModal()); return; }
    if (e.target && e.target.matches && e.target.matches('input, button, textarea')) return;
    if (anyModal()) return;
    if (e.code === 'Space') { e.preventDefault(); controller.onPrimary(); }
    else if (e.key === 'c' || e.key === 'C') controller.onCashOutKey();
    else if (e.key === 't' || e.key === 'T') controller.onToggleTurbo();
    else if (e.key === 'm' || e.key === 'M') controller.onToggleMute();
    else if (false) toggleDebug();
  });

  // ------------------------------ debug panel ------------------------------
  function toggleDebug() { el.debug.classList.toggle('open'); }
  el.dbgClose.addEventListener('click', () => el.debug.classList.remove('open'));
  el.dbgForceWin.addEventListener('change', () => { controller.onForceWin(el.dbgForceWin.checked); if (el.dbgForceWin.checked) el.dbgForceLoss.checked = false; });
  el.dbgForceLoss.addEventListener('change', () => { controller.onForceLoss(el.dbgForceLoss.checked); if (el.dbgForceLoss.checked) el.dbgForceWin.checked = false; });
  el.dbgReset.addEventListener('click', () => controller.onResetBalance());
  el.dbgSim.addEventListener('click', () => {
    el.dbgSimOut.textContent = 'running 500,000 rounds…';
    setTimeout(() => {
      const r = controller.onSimulate(500000);
      el.dbgSimOut.innerHTML =
        `<b>${(MATH.RTP_TARGET * 100).toFixed(2)}% RTP</b> — theoretical, exact at every cash-out level` +
        `<br>empirical ${(r.rtp * 100).toFixed(2)}% over ${r.rounds.toLocaleString()} random-strategy rounds` +
        `<br>egg mix — N ${(r.mix.normal * 100).toFixed(0)}% · B ${(r.mix.blue * 100).toFixed(0)}% · G ${(r.mix.golden * 100).toFixed(1)}%` +
        `<br>busts ${r.busts.toLocaleString()} · top win reached ${r.maxMult.toLocaleString()}×`;
    }, 20);
  });

  // ------------------------------ rendering --------------------------------
  let shownBalance = null;
  function syncBalance(state) {
    const up = shownBalance !== null && state.balance > shownBalance;
    shownBalance = state.balance;
    el.balance.textContent = fmt(state.balance);
    if (up) { el.balanceBox.classList.remove('bump'); void el.balanceBox.offsetWidth; el.balanceBox.classList.add('bump'); }
  }
  function syncBet(bet) { el.betAmount.textContent = fmt(bet); }
  function setBetEnabled(on, canDec = true, canInc = true, balance = Infinity, active = -1) {
    el.betDec.disabled = !on || !canDec; el.betInc.disabled = !on || !canInc;
    for (const q of quickBtns) { q.b.disabled = !on || q.v > balance; q.b.classList.toggle('on', q.i === active); }
  }

  /**
   * The one big button.
   *   start   → green  "BET" · $5.00
   *   refill  → blue   "GET CREDITS" (balance is below the smallest bet)
   *   wait    → orange, dimmed "CASH OUT" (first egg: nothing to cash yet)
   *   cashout → orange "CASH OUT" · $9.10, with the draining timer bar
   *   locked  → orange, dimmed: a grab is in progress
   *   busy    → dimmed "BET" while the result plays out
   */
  let mode = '';
  function setPrimary(next, opts = {}) {
    mode = next;
    const b = el.primaryBtn;
    b.classList.remove('is-start', 'is-cashout', 'is-locked', 'is-wait', 'is-refill');
    b.disabled = next === 'wait' || next === 'locked' || next === 'busy';
    if (next === 'start' || next === 'busy') {
      b.classList.add('is-start');
      el.primaryLabel.textContent = 'BET';
      el.primarySub.textContent = fmt(opts.bet || 0);
    } else if (next === 'refill') {
      b.classList.add('is-refill');
      el.primaryLabel.textContent = 'GET CREDITS';
      el.primarySub.textContent = 'Top up to ' + fmt(ECONOMY.START_BALANCE) + ' (demo)';
    } else if (next === 'wait') {
      b.classList.add('is-wait');
      el.primaryLabel.textContent = 'CASH OUT';
      el.primarySub.textContent = 'after the first egg';
    } else {
      b.classList.add('is-cashout');
      if (next === 'locked') b.classList.add('is-locked');
      el.primaryLabel.textContent = 'CASH OUT';
      el.primarySub.textContent = fmt(opts.value || 0);
    }
    setTimer(next === 'cashout' ? 1 : 0);
  }
  function setTimer(frac) { el.timer.style.transform = `scaleX(${clamp01(frac).toFixed(3)})`; }
  function updateCashoutValue(value) { if (mode === 'cashout' || mode === 'locked') el.primarySub.textContent = fmt(value); }

  let bannerTimer = 0;
  function showBanner(title, sub, kind, holdMs = 0) {
    clearTimeout(bannerTimer);
    el.banner.className = 'banner ' + (kind || '');
    el.bannerTitle.textContent = title;
    el.bannerSub.textContent = sub || '';
    void el.banner.offsetWidth;
    el.banner.classList.add('show');
    if (holdMs) bannerTimer = setTimeout(hideBanner, holdMs);
  }
  function hideBanner() { clearTimeout(bannerTimer); el.banner.classList.remove('show'); }
  function hideBannerIn(ms) { clearTimeout(bannerTimer); bannerTimer = setTimeout(hideBanner, ms); }


  function renderHistory(history) {
    el.history.innerHTML = '';
    history.slice(0, 12).forEach((h, i) => {
      const chip = document.createElement('button');
      const win = h.type === 'cashout';
      const tier = !win ? 'loss' : h.multiplier >= 10 ? 'high' : h.multiplier >= 2 ? 'mid' : 'low';
      chip.className = 'hchip ' + tier + (i === 0 ? ' newest' : '');
      chip.textContent = win ? (h.multiplier < 100 ? h.multiplier.toFixed(2) : Math.round(h.multiplier).toLocaleString('en-US')) + 'x' : 'BUST';
      chip.title = (win ? `Cashed out at ${h.multiplier.toFixed(2)}× · won ${fmt(h.payout)}` : `Dino woke up on egg ${h.crackedAt} · lost ${fmt(h.bet)}`) + ' · tap to check it';
      if (h.fair) { const key = h.fair.pairId + ':' + h.fair.nonce; chip.addEventListener('click', (e) => { openFair(key); if (e.detail > 0) chip.blur(); }); }
      el.history.appendChild(chip);
    });
  }

  const setSwitch = (b, on) => { b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); };
  function setMuteIcon(muted) { setSwitch(el.setSound, !muted); }
  function setMusicOn(on) { setSwitch(el.setMusic, on); }
  function setShakeOn(on) { setSwitch(el.setShake, on); }
  function setResetEnabled(on) { el.setReset.disabled = !on; }
  // ---------------------------- provably fair ------------------------------
  let fairOpenKey = null, fairModel = null;
  const STATUS = { ok: 'Verified', wait: 'Seed hidden', na: 'Test round', bad: 'Mismatch' };
  const CLS = { normal: 'Normal', blue: 'Blue', golden: 'Golden' };
  function renderFair(model, openKey) {
    fairModel = model;
    if (openKey !== undefined) fairOpenKey = openKey;
    el.fairHash.textContent = model.serverHash;
    if (document.activeElement !== el.fairClient) el.fairClient.value = model.clientSeed;
    el.fairNonce.textContent = String(model.nonce);
    el.fairRotate.disabled = !model.canRotate;
    if (!model.canRotate) setFairHint('Finish this round to change seeds.', '');
    el.fairRounds.innerHTML = '';
    if (!model.rounds.length) {
      const p = document.createElement('p'); p.className = 'fair-empty'; p.textContent = 'Play a round, then check it here.';
      el.fairRounds.appendChild(p); return;
    }
    model.rounds.forEach((r) => el.fairRounds.appendChild(roundItem(r)));
  }
  const isFairOpen = () => el.fairModal.classList.contains('open');
  function roundItem(r) {
    const open = r.key === fairOpenKey;
    const box = document.createElement('div'); box.className = 'fround'; box.dataset.key = r.key;
    const head = document.createElement('button'); head.className = 'fround-head'; head.setAttribute('aria-expanded', open ? 'true' : 'false');
    const txt = document.createElement('span');
    const res = document.createElement('span'); res.className = 'res';
    res.textContent = r.type === 'cashout' ? `${fmtMult(r.multiplier)} · Got away` : `Busted on egg ${r.crackedAt}`;
    const meta = document.createElement('span'); meta.className = 'meta';
    meta.textContent = `Seed pair ${r.pairId} · nonce ${r.nonce} · bet ${fmt(r.bet)}`;
    txt.append(res, meta);
    const st = document.createElement('span'); st.className = 'stchip ' + r.status; st.textContent = STATUS[r.status];
    head.append(txt, st);
    head.addEventListener('click', () => { fairOpenKey = open ? null : r.key; renderFair(fairModel); });
    box.appendChild(head);
    if (open) box.appendChild(roundBody(r));
    return box;
  }
  function roundBody(r) {
    const body = document.createElement('div'); body.className = 'fround-body';
    const verdict = document.createElement('p'); verdict.className = 'verdict';
    verdict.textContent = {
      ok: '✓ Verified. These seeds reproduce this round exactly.',
      wait: 'This round\'s server seed is still secret. Change seeds to reveal it, then check again.',
      na: 'Test round: its result was forced from the debug panel, so it can\'t be checked.',
      bad: '✗ These seeds do not reproduce this round.',
    }[r.status];
    if (r.status === 'ok' || r.status === 'bad') verdict.classList.add(r.status);
    body.appendChild(verdict);
    const dl = document.createElement('dl'); dl.className = 'kv';
    const add = (k, v) => { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.className = 'mono'; dd.textContent = v; dl.append(dt, dd); };
    add('Server seed', r.serverSeed || 'hidden until you change seeds');
    add('Seed hash', r.serverHash + (r.serverSeed ? (r.hashOk ? '  ✓ matches' : '  ✗ does not match') : ''));
    add('Client seed', r.clientSeed);
    add('Nonce', String(r.nonce));
    body.appendChild(dl);
    if (r.status === 'wait' && fairModel.canRotate) {
      const b = document.createElement('button'); b.className = 'btn2'; b.textContent = 'Reveal it now';
      b.addEventListener('click', rotateSeeds); body.appendChild(b);
    }
    if (r.eggs) {
      const t = document.createElement('table'); t.className = 'egg-table';
      t.innerHTML = '<tr><th>Egg</th><th>Type</th><th>Offer</th><th>Chance</th><th>Result</th></tr>';
      r.eggs.forEach((e) => {
        const tr = document.createElement('tr'); if (!e.taken) tr.className = 'miss';
        const result = e.taken ? (e.caught ? 'Caught' : 'Dino woke up') : (e.caught ? 'Not taken (safe)' : 'Not taken (would bust)');
        const cells = [String(e.level), null, fmtMult(e.toMult), (Math.round(e.pSurvive * 1000) / 10) + '%', result];
        cells.forEach((c, i) => {
          const td = document.createElement('td');
          if (i === 1) { const dot = document.createElement('span'); dot.className = 'edot ' + e.cls; td.append(dot, CLS[e.cls]); }
          else { td.textContent = c; if (i === 2 || i === 3) td.className = 'num'; }
          tr.appendChild(td);
        });
        t.appendChild(tr);
      });
      body.appendChild(t);
    }
    return body;
  }

  function setTurboLevel(lvl, decisionMs) {
    el.settingsModal.querySelectorAll('[data-speed]').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.speed === lvl ? 'true' : 'false'));
    el.speedHint.textContent = (decisionMs / 1000).toFixed(1) + 's to decide between grabs';
  }
  function setDebugInfo({ pair, nonce, rtp, rounds }) {
    if (!el.debug.classList.contains('open')) return;
    el.dbgRtp.textContent = `pair ${pair} · next nonce ${nonce}   ·   rounds: ${rounds}   ·   live RTP: ${(rtp * 100).toFixed(2)}%`;
  }

  return {
    fmt, syncBalance, syncBet, setBetEnabled, setPrimary, setTimer, updateCashoutValue,
    showBanner, hideBanner, hideBannerIn, renderHistory, setMuteIcon, setMusicOn, setShakeOn, setResetEnabled, setTurboLevel, setDebugInfo, toggleDebug,
    renderFair, isFairOpen,
  };
}



export { createUI };
