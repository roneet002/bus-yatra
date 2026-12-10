// Bus Yatra - the whole client: screens, SVG yard, input, scoring, leaderboard, persistence.
//
// The rules live in js/solve.js so tools/verify-levels.mjs can prove the levels are fair
// without a browser. This file only draws what those rules say and animates the result.

import { BUS_COLORS, DEPOT_COLOR, LEVEL_COUNT, TICKETS, BANDS, colorById, levelSpec, generateLevel, busCells, busPath, busSeats } from './level.js';
import { createRun, stepRun, isMovable, movableIds, findHint, busById, boardableCount } from './solve.js';
import { loadSave, persistSave, recordClear, freshSave, dummyRoster, rankedBoard, avatarSvg, isoWeekKey, DUMMY_COUNT } from './roster.js';

const U = 100;            // one yard cell, in SVG user units
const $ = function (id) { return document.getElementById(id); };
const UNIT_SVG = 'http://www.w3.org/2000/svg';

let save = loadSave();
let run = null;           // current run state
let currentLevel = 1;
let boardTab = 'week';
let bandTab = 0;
let busy = false;         // blocks taps while a bus is animating out
let audio = null;

/* ------------------------------- audio ------------------------------- */
// Three synthesised blips. No audio files, so the APK stays tiny and works offline.
function beep(kind) {
  try {
    if (!audio) {
      const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Ctx) return;
      audio = new Ctx();
    }
    if (audio.state === 'suspended') audio.resume();
    const spec = kind === 'board' ? [660, 0.09, 'triangle', 0.16]
      : kind === 'depot' ? [430, 0.07, 'sine', 0.10]
      : kind === 'bad' ? [150, 0.20, 'sawtooth', 0.16]
      : kind === 'win' ? [880, 0.16, 'triangle', 0.20]
      : [240, 0.06, 'square', 0.07];
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = spec[2];
    osc.frequency.value = spec[0];
    gain.gain.setValueAtTime(spec[3], audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + spec[1]);
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + spec[1] + 0.02);
  } catch (e) { /* sound is a nicety, never a failure */ }
}

/* ------------------------------ screens ------------------------------ */
function showScreen(which) {
  $('screen-home').classList.toggle('hidden', which !== 'home');
  $('screen-play').classList.toggle('hidden', which !== 'play');
}
function openSheet(id) { $(id).classList.remove('hidden'); }
function closeSheet(id) { $(id).classList.add('hidden'); }
function sheetIsOpen(id) { return !$(id).classList.contains('hidden'); }

const SHEETS = ['sheet-win', 'sheet-fail', 'sheet-board', 'sheet-name', 'sheet-levels'];

/**
 * One back-press, in the order a player expects: close the top sheet, and only when the play
 * screen has nothing left to dismiss, leave the stage. Returns true when it consumed the press.
 *
 * This is also the Android hardware-back entry point: MainActivity asks the page through
 * window.busYatraBack() and only finishes the activity when this returns false.
 */
function consumeBack() {
  for (let i = 0; i < SHEETS.length; i++) {
    if (sheetIsOpen(SHEETS[i])) {
      closeSheet(SHEETS[i]);
      // Winning or failing with the sheet dismissed leaves the board sitting there; send the
      // player home so back never traps them on a finished stage.
      if (SHEETS[i] === 'sheet-win' || SHEETS[i] === 'sheet-fail') { renderHome(); showScreen('home'); }
      return true;
    }
  }
  if (!$('screen-play').classList.contains('hidden')) {
    renderHome();
    showScreen('home');
    return true;
  }
  return false;
}
window.busYatraBack = consumeBack;

let toastTimer = 0;
function toast(text, kind) {
  const el = $('toast');
  el.textContent = text;
  el.className = 'toast show' + (kind ? ' ' + kind : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.className = 'toast'; }, 1250);
}

/* ------------------------------- art ------------------------------- */
function svgEl(tag, attrs) {
  const el = document.createElementNS(UNIT_SVG, tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  return el;
}

/**
 * A bus drawn pointing right, centred on the origin. The caller rotates the group, so the
 * same 20 lines of art cover all four facing directions.
 */
function drawBus(bus) {
  const col = colorById(bus.color);
  const g = svgEl('g', { class: 'drive' });
  const w = bus.len * U - 12;
  const h = U - 26;
  const x = -w / 2;
  const y = -h / 2;

  // shadow under the chassis
  g.appendChild(svgEl('rect', { x: x + 3, y: y + h - 4, width: w - 6, height: 12, rx: 6, fill: 'rgba(0,0,0,.30)' }));
  // body
  g.appendChild(svgEl('rect', { class: 'body', x: x, y: y, width: w, height: h, rx: 16, fill: col.fill, stroke: col.deep, 'stroke-width': 4 }));
  // roof band
  g.appendChild(svgEl('rect', { x: x + 5, y: y + 4, width: w - 10, height: h * 0.30, rx: 8, fill: col.light, opacity: .55 }));
  // destination board at the front, so the nose reads as the front
  g.appendChild(svgEl('rect', { x: x + w - 26, y: y + 6, width: 20, height: 11, rx: 3, fill: bus.deadhead ? '#2b3242' : '#101a2c' }));
  // windows
  const seats = busSeats(bus);
  for (let i = 0; i < seats; i++) {
    g.appendChild(svgEl('rect', {
      x: x + 10 + i * ((w - 46) / seats), y: y + 20,
      width: Math.max(14, (w - 46) / seats - 7), height: h * 0.34, rx: 5,
      fill: '#dff1f6', opacity: .9
    }));
  }
  // wheels
  g.appendChild(svgEl('circle', { cx: x + 22, cy: y + h, r: 9, fill: '#20263a' }));
  g.appendChild(svgEl('circle', { cx: x + 22, cy: y + h, r: 3.4, fill: '#8792a4' }));
  g.appendChild(svgEl('circle', { cx: x + w - 22, cy: y + h, r: 9, fill: '#20263a' }));
  g.appendChild(svgEl('circle', { cx: x + w - 22, cy: y + h, r: 3.4, fill: '#8792a4' }));
  // arrow on the roof: this is where the bus is going
  const ax = x + w * 0.5;
  g.appendChild(svgEl('path', {
    d: 'M' + (ax - 16) + ' ' + (y + h * 0.78) + ' h22 M' + (ax + 3) + ' ' + (y + h * 0.78 - 8) +
      ' l9 8 -9 8',
    stroke: bus.deadhead ? '#eef2f8' : '#fff7e2', 'stroke-width': 5, fill: 'none',
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: .95
  }));
  // depot shuttles get a hatch so "carries nobody" is obvious without reading a legend
  if (bus.deadhead) {
    for (let i = 0; i < 3; i++) {
      g.appendChild(svgEl('rect', { x: x + 8 + i * 10, y: y + h - 16, width: 5, height: 8, rx: 2, fill: '#eef2f8', opacity: .5 }));
    }
  }
  return g;
}

function busAngle(bus) {
  if (bus.axis === 'h') return bus.dir > 0 ? 0 : 180;
  return bus.dir > 0 ? 90 : -90;
}

/** How far the group must travel to be fully off the yard. */
function busTravel(spec, bus) {
  return (busPath(spec, bus).length + bus.len) * U + 80;
}

/** Build the yard: bays first, then one rotatable group per bus. */
function renderYard() {
  const spec = run.spec;
  const yard = $('yard');
  yard.innerHTML = '';
  const svg = svgEl('svg', {
    viewBox: '0 0 ' + (spec.cols * U) + ' ' + (spec.rows * U),
    preserveAspectRatio: 'xMidYMid meet',
    'aria-label': 'Bus yard, level ' + spec.level
  });

  for (let r = 0; r < spec.rows; r++) {
    for (let c = 0; c < spec.cols; c++) {
      svg.appendChild(svgEl('rect', {
        x: c * U + 3, y: r * U + 3, width: U - 6, height: U - 6, rx: 10,
        fill: (r + c) % 2 ? 'rgba(255,255,255,.045)' : 'rgba(255,255,255,.025)',
        stroke: 'rgba(255,255,255,.05)', 'stroke-width': 2
      }));
    }
  }

  for (let i = 0; i < run.buses.length; i++) {
    const bus = run.buses[i];
    if (!bus.alive) continue;
    const cells = busCells(bus);
    const cx = (Math.min.apply(null, cells.map(function (p) { return p.c; }))
      + Math.max.apply(null, cells.map(function (p) { return p.c; })) + 1) / 2 * U;
    const cy = (Math.min.apply(null, cells.map(function (p) { return p.r; }))
      + Math.max.apply(null, cells.map(function (p) { return p.r; })) + 1) / 2 * U;
    const g = svgEl('g', { class: 'bus', 'data-id': String(bus.id), transform: 'translate(' + cx + ',' + cy + ') rotate(' + busAngle(bus) + ')' });
    g.appendChild(drawBus(bus));
    svg.appendChild(g);
  }

  svg.addEventListener('click', onYardTap);
  yard.appendChild(svg);
}

function passengerSvg(colorId, size) {
  const col = colorById(colorId);
  const s = size || 30;
  return '<svg viewBox="0 0 24 32" width="' + (s * 0.75) + '" height="' + s + '" aria-hidden="true">'
    + '<circle cx="12" cy="8" r="6.4" fill="' + col.fill + '"/>'
    + '<path d="M2.6 31c0-6.4 4.2-10.6 9.4-10.6S21.4 24.6 21.4 31z" fill="' + col.deep + '"/>'
    + '<circle cx="12" cy="7.4" r="4.6" fill="#f1c9a5"/>'
    + '<path d="M6.6 6.6c.4-3 2.6-4.6 5.4-4.6s5 1.6 5.4 4.6c-1.6-1.6-3.4-2.2-5.4-2.2s-3.8.6-5.4 2.2z" fill="' + col.deep + '"/>'
    + '</svg>';
}

function renderQueue() {
  const el = $('queue');
  const left = run.queue.length - run.qpos;
  $('queue-count').textContent = run.boarded + ' / ' + run.queue.length;
  if (left === 0) {
    el.innerHTML = '<span class="queue-empty">Queue khaali - sab sawaar nikal gaye!</span>';
    return;
  }
  const show = Math.min(12, left);
  let html = '';
  for (let i = 0; i < show; i++) {
    html += '<span class="pax' + (i === 0 ? ' front' : '') + '" title="wants ' + colorById(run.queue[run.qpos + i]).label + '">'
      + passengerSvg(run.queue[run.qpos + i]) + '</span>';
  }
  if (left > show) html += '<span class="pax" style="width:auto;padding:0 9px;font-weight:800;color:#9fb1cf">+' + (left - show) + '</span>';
  el.innerHTML = html;
}

function renderTickets(pop) {
  const el = $('tickets');
  let html = '';
  for (let i = 0; i < TICKETS; i++) html += '<span class="ticket' + (i >= run.tickets ? ' spent' : '') + '"></span>';
  el.innerHTML = html;
  if (pop) {
    const idx = run.tickets; // the ticket just spent
    const node = el.children[idx];
    if (node) node.classList.add('pop');
  }
}

function renderHud() {
  $('hud-num').textContent = String(run.spec.level);
  $('hud-band').textContent = run.spec.band;
  $('hud-score').textContent = String(run.score);
  renderTickets(false);
  renderQueue();
}

/* ------------------------------ input ------------------------------ */
function onYardTap(ev) {
  if (busy || !run || run.over) return;
  const g = ev.target.closest ? ev.target.closest('g.bus') : null;
  if (!g) return;
  const id = Number(g.getAttribute('data-id'));
  playTap(id, g);
}

function playTap(busId, node) {
  const before = run.tickets;
  const ev = stepRun(run, busId);

  if (ev.type === 'blocked') {
    beep('blocked');
    node.classList.remove('shake');
    void node.getBoundingClientRect();
    node.classList.add('shake');
    setTimeout(function () { node.classList.remove('shake'); }, 340);
    toast('Raasta block hai', 'bad');
    return;
  }
  if (ev.type === 'noop') return;

  if (ev.type === 'wasted') {
    beep('bad');
    node.classList.add('bad');
    setTimeout(function () { node.classList.remove('bad'); }, 480);
    renderTickets(true);
    $('hud-score').textContent = String(run.score);
    toast('Bina sawaar ke! ' + run.tickets + ' ticket bache', 'bad');
    if (run.over) setTimeout(showFail, 620);
    return;
  }

  // The bus physically leaves, so animate first and only then redraw the queue.
  busy = true;
  const bus = busById(run, busId);
  const dist = busTravel(run.spec, bus);
  const drive = node.querySelector('.drive');
  node.classList.add('leaving');
  if (drive) drive.style.transform = 'translate(' + dist + 'px, 0)';
  beep(ev.type === 'depot' ? 'depot' : 'board');

  setTimeout(function () {
    busy = false;
    node.remove();
    if (ev.type === 'board') {
      renderQueue();
      renderTickets(false); // a refunded ticket has to appear immediately
      toast(ev.refunded ? 'Streak 8 - ticket wapas!' : '+' + ev.boarded * 10 + ' · streak ' + ev.streak, 'good');
    }
    $('hud-score').textContent = String(run.score);
    if (run.over && run.won) { finishLevel(); return; }
    if (!hasAnyMove()) endStuck();
  }, 300);
}

/**
 * Dead-end guard: if the queue still has passengers but no remaining bus can ever board
 * them (every matching bus already left), replaying the rest is pointless. Fail politely
 * instead of leaving the player stuck in a yard they cannot win.
 */
function hasAnyMove() {
  const ids = movableIds(run);
  for (let i = 0; i < ids.length; i++) {
    const bus = busById(run, ids[i]);
    if (bus && bus.deadhead) return true;
    if (bus && boardableCount(run, bus) > 0) return true;
  }
  // Nothing useful is free right now, but a colour the queue still needs may exist deeper.
  const needed = {};
  for (let i = run.qpos; i < run.queue.length; i++) needed[run.queue[i]] = true;
  for (let i = 0; i < run.buses.length; i++) {
    const b = run.buses[i];
    if (b.alive && needed[b.color]) return true;
  }
  return false;
}

function endStuck() {
  run.over = true;
  run.won = false;
  toast('Is yard me ab koi char nahi', 'bad');
  setTimeout(showFail, 700);
}

function showFail() {
  $('fail-boarded').textContent = String(run.boarded);
  $('fail-total').textContent = String(run.queue.length);
  $('fail-level-label').textContent = 'Level ' + run.spec.level;
  openSheet('sheet-fail');
}

function finishLevel() {
  beep('win');
  recordClear(save, currentLevel, run.score);
  persistSave(save);
  $('win-score').textContent = String(run.score);
  $('win-streak').textContent = String(run.bestStreak);
  $('win-tickets').textContent = String(run.tickets);
  const next = Math.min(LEVEL_COUNT, currentLevel + 1);
  $('win-next-label').textContent = 'Level ' + next;
  $('btn-continue').querySelector('.cta-main').textContent =
    currentLevel >= LEVEL_COUNT ? 'You finished all 500' : 'Next level';
  openSheet('sheet-win');
}

/* ------------------------------ flow ------------------------------ */
function startLevel(level) {
  currentLevel = Math.max(1, Math.min(LEVEL_COUNT, level));
  // The win/fail cards cover the board, so every path that starts a stage (Next level, Restart,
  // the level grid, a deep link) has to clear them first or the new stage is invisible.
  closeSheet('sheet-win');
  closeSheet('sheet-fail');
  const gen = generateLevel(currentLevel);
  run = createRun(gen);
  busy = false;
  renderYard();
  renderHud();
  $('btn-hint').disabled = false;
  showScreen('play');
}

function nextPlayable() {
  let n = 1;
  for (const k in save.levels) if (Number(k) >= n) n = Number(k) + 1;
  return Math.min(LEVEL_COUNT, n);
}

function renderHome() {
  const next = nextPlayable();
  const spec = levelSpec(next);
  $('home-level').textContent = String(next);
  $('home-cleared').textContent = String(save.cleared);
  $('home-score').textContent = String(save.total);
  $('cta-label').textContent = save.cleared === 0 ? 'Start level 1' : 'Continue level ' + next;
  $('cta-band').textContent = 'Band: ' + spec.band + ' · ' + spec.cols + 'x' + spec.rows + ' yard';
}

/* --------------------------- level picker --------------------------- */
function renderBandTabs() {
  let html = '';
  for (let i = 0; i < BANDS.length; i++) {
    html += '<button class="band-tab' + (i === bandTab ? ' active' : '') + '" data-band="' + i + '">'
      + BANDS[i].name + ' <span style="opacity:.7">' + BANDS[i].from + '-' + BANDS[i].to + '</span></button>';
  }
  $('band-tabs').innerHTML = html;
}

function renderLevelGrid() {
  const band = BANDS[bandTab];
  let html = '';
  for (let l = band.from; l <= band.to; l++) {
    const done = !!save.levels[l];
    const unlocked = l <= nextPlayable();
    html += '<button class="lvl' + (done ? ' done' : '') + (unlocked ? '' : ' locked')
      + (l === currentLevel ? ' current' : '') + '" data-level="' + l + '"'
      + (unlocked ? '' : ' disabled') + '>' + l + '</button>';
  }
  $('level-grid').innerHTML = html;
}

/* ---------------------------- leaderboard ---------------------------- */
function playerName() {
  return (save.name && save.name.trim()) ? save.name.trim() : 'Yaatri';
}

function renderBoard() {
  const week = isoWeekKey(new Date());
  const roster = dummyRoster(week);
  const player = { name: playerName(), score: boardTab === 'week' ? save.weekTotal : save.total, avatar: avatarSvg(playerName(), 56) };
  const ranked = rankedBoard(roster, player);
  let html = '';
  for (let i = 0; i < ranked.length; i++) {
    const e = ranked[i];
    html += '<li class="board-row' + (e.you ? ' you' : '') + (i === 0 ? ' top1' : i === 1 ? ' top2' : i === 2 ? ' top3' : '') + '">'
      + '<span class="board-rank">' + (i + 1) + '</span>'
      + '<span class="board-face">' + e.avatar + '</span>'
      + '<span class="board-name">' + escapeHtml(e.name) + (e.you ? '<small>you · ' + save.cleared + ' levels cleared</small>' : '') + '</span>'
      + '<span class="board-score">' + e.score.toLocaleString('en-IN') + '</span>'
      + '</li>';
  }
  $('board-list').innerHTML = html;
  $('board-note').textContent = DUMMY_COUNT + ' sample rivals, refreshed every week. '
    + (boardTab === 'week' ? 'Weekly points count only clears from the last 7 days.' : 'All-time points are the best score on every level you cleared.');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, function (ch) {
    return ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : '&quot;';
  });
}

function renderNamePreview() {
  const v = $('name-input').value.trim() || 'Yaatri';
  $('name-preview').innerHTML = avatarSvg(v, 72);
}

/* ------------------------------- wiring ------------------------------- */
function wire() {
  $('btn-play').addEventListener('click', function () { startLevel(nextPlayable()); });
  $('btn-back').addEventListener('click', function () { renderHome(); showScreen('home'); });
  $('btn-restart').addEventListener('click', function () { startLevel(currentLevel); });
  $('btn-next-level').addEventListener('click', function () { renderBandTabs(); renderLevelGrid(); openSheet('sheet-levels'); });
  $('btn-continue').addEventListener('click', function () {
    closeSheet('sheet-win');
    startLevel(Math.min(LEVEL_COUNT, currentLevel + 1));
  });
  $('btn-win-replay').addEventListener('click', function () { closeSheet('sheet-win'); startLevel(currentLevel); });
  $('btn-win-home').addEventListener('click', function () { closeSheet('sheet-win'); renderHome(); showScreen('home'); });
  $('btn-retry').addEventListener('click', function () { closeSheet('sheet-fail'); startLevel(currentLevel); });
  $('btn-fail-home').addEventListener('click', function () { closeSheet('sheet-fail'); renderHome(); showScreen('home'); });

  $('btn-hint').addEventListener('click', function () {
    if (!run || run.over) return;
    const id = findHint(run);
    if (id === null) { toast('Koi clean char nahi - restart behtar', 'bad'); return; }
    const node = $('yard').querySelector('g.bus[data-id="' + id + '"]');
    if (!node) return;
    node.classList.add('hint');
    setTimeout(function () { node.classList.remove('hint'); }, 2300);
    beep('depot');
  });

  $('btn-levels').addEventListener('click', function () { renderBandTabs(); renderLevelGrid(); openSheet('sheet-levels'); });
  $('btn-levels-close').addEventListener('click', function () { closeSheet('sheet-levels'); });
  $('band-tabs').addEventListener('click', function (ev) {
    const b = ev.target.closest('.band-tab');
    if (!b) return;
    bandTab = Number(b.getAttribute('data-band'));
    renderBandTabs();
    renderLevelGrid();
  });
  $('level-grid').addEventListener('click', function (ev) {
    const b = ev.target.closest('.lvl');
    if (!b || b.disabled) return;
    closeSheet('sheet-levels');
    startLevel(Number(b.getAttribute('data-level')));
  });

  $('btn-board').addEventListener('click', function () { renderBoard(); openSheet('sheet-board'); });
  $('btn-board-play') && $('btn-board-play').addEventListener('click', function () { renderBoard(); openSheet('sheet-board'); });
  $('btn-board-close').addEventListener('click', function () { closeSheet('sheet-board'); });
  $('tab-week').addEventListener('click', function () { boardTab = 'week'; setBoardTab(); renderBoard(); });
  $('tab-all').addEventListener('click', function () { boardTab = 'all'; setBoardTab(); renderBoard(); });

  $('btn-name').addEventListener('click', function () {
    $('name-input').value = save.name || '';
    renderNamePreview();
    openSheet('sheet-name');
    setTimeout(function () { $('name-input').focus(); }, 120);
  });
  $('name-input').addEventListener('input', renderNamePreview);
  $('btn-name-save').addEventListener('click', function () {
    save.name = $('name-input').value.slice(0, 14);
    persistSave(save);
    closeSheet('sheet-name');
    renderHome();
    toast('Naam save ho gaya', 'good');
  });
  $('btn-name-cancel').addEventListener('click', function () { closeSheet('sheet-name'); });

  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') consumeBack();
  });
}

function setBoardTab() {
  $('tab-week').classList.toggle('active', boardTab === 'week');
  $('tab-all').classList.toggle('active', boardTab === 'all');
}

/**
 * Screenshot hook for tools/shoot.mjs, and nothing else. It exists so the store images come out
 * of the real build instead of a mock-up: the same renderYard/renderQueue code draws them.
 *
 *   ?shot=home&seed=40      home screen, 40 stages already cleared
 *   ?shot=12                level 12 as it opens
 *   ?shot=210&moves=8       level 210 after the first 8 recorded solution taps
 *   ?shot=460&solved=1      level 460 finished, win sheet open
 *   ?shot=board&seed=40     leaderboard sheet with 50 dummy players
 */
function shotMode() {
  const p = new URLSearchParams(location.search);
  const shot = p.get('shot');
  if (!shot) return;

  // Sheets must be photographed settled, not mid-animation (see html.captured in css/app.css).
  document.documentElement.classList.add('captured');

  const seed = Math.max(0, Math.min(LEVEL_COUNT, Number(p.get('seed')) || 0));
  for (let i = 1; i <= seed; i++) recordClear(save, i, 380 + ((i * 37) % 260));
  if (p.get('name')) save.name = p.get('name').slice(0, 14);
  persistSave(save);

  if (shot === 'home') { renderHome(); showScreen('home'); return; }
  if (shot === 'board') { renderHome(); showScreen('home'); renderBoard(); openSheet('sheet-board'); return; }
  if (shot === 'levels') {
    renderHome(); showScreen('home');
    bandTab = Math.max(0, Math.min(BANDS.length - 1, (Number(p.get('band')) || 1) - 1));
    renderBandTabs(); renderLevelGrid(); openSheet('sheet-levels');
    return;
  }
  if (shot === 'name') {
    renderHome(); showScreen('home');
    $('name-input').value = save.name || '';
    renderNamePreview(); openSheet('sheet-name');
    return;
  }

  const level = Number(shot);
  if (!level) return;
  startLevel(level);
  const taps = p.get('solved') !== null ? run.solution.length
    : Math.max(0, Math.min(run.solution.length, Number(p.get('moves')) || 0));
  // Straight state stepping: no animation, no audio, so the frame is settled when Chrome shoots.
  for (let i = 0; i < taps && !run.over; i++) stepRun(run, run.solution[i]);
  renderHud();
  renderYard();
  if (run.over && run.won) finishLevel();
}

function boot() {
  if (!save.week || save.week !== isoWeekKey(new Date())) {
    // Recompute the weekly total against today's week before anything reads it.
    const weekStart = Date.now() - 7 * 86400000;
    let wt = 0;
    for (const k in save.levels) if (save.levels[k].at >= weekStart) wt += save.levels[k].score;
    save.week = isoWeekKey(new Date());
    save.weekTotal = wt;
    persistSave(save);
  }
  wire();
  renderHome();
  showScreen('home');
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(function () { /* offline cache is optional */ });
  }
  shotMode();
}

boot();
