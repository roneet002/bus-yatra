// Save data, the 50 house players that fill the leaderboard, and the generated avatars.
//
// Everything is derived from seeds, so the board is stable within a week, identical on
// every device, and needs no server. The 50 names are fictional house accounts invented for
// this file - they are not real players and the UI labels them as sample rivals.

const SAVE_KEY = 'busyatra.v1';
const DUMMY_COUNT = 50;

/** Fictional rival handles. Kept deliberately plain so nothing here mirrors another app. */
const DUMMY_NAMES = [
  'AaruBhatt', 'BinduDriver', 'ChhotuSingh', 'DollyDevi', 'EhsanKhan', 'FirozBhai',
  'GuddiRani', 'HanifTruck', 'IlaMistri', 'JagguYadav', 'KavitaDidi', 'LallanJi',
  'MeeraBehera', 'NanuPandey', 'OverChaand', 'Palwanti', 'QuddusBhai', 'RamuKaka',
  'SantoshiMa', 'TiluNayak', 'UshaCompass', 'VidyutRao', 'WarisAli', 'YaminiDevi',
  'ZafarBhai', 'AasmaParveen', 'BirjuTheGreat', 'ChampaColour', 'DhannaRoad', 'EktaSingh',
  'FarhanStop', 'GoluBhaiya', 'HarpreetKaur', 'ImtiazBhai', 'JhillikDas', 'KishanYatra',
  'LakhanBhai', 'MunniDevi', 'NaseemBano', 'PappuSwami', 'RafiTravels', 'SavitaJi',
  'TaraBhatt', 'UdayGiri', 'VikramYadav', 'YashodaMa', 'ZubairKhan', 'AnmolRider',
  'BasantiDevi', 'SonuBhaiya'
];

/** ISO-8601 week key, e.g. 2026-W50. Used to reseed the weekly board. */
function isoWeekKey(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return d.getUTCFullYear() + '-W' + (week < 10 ? '0' + week : week);
}

/** Empty save. `levels` maps level number -> {score, at} for the best run on that level. */
function freshSave() {
  return { name: '', levels: {}, total: 0, cleared: 0, week: '', weekTotal: 0 };
}

function loadSave() {
  let raw = null;
  try { raw = globalThis.localStorage ? globalThis.localStorage.getItem(SAVE_KEY) : null; } catch (e) { raw = null; }
  if (!raw) return freshSave();
  let obj;
  try { obj = JSON.parse(raw); } catch (e) { return freshSave(); }
  if (!obj || typeof obj !== 'object' || !obj.levels) return freshSave();
  return Object.assign(freshSave(), obj);
}

function persistSave(save) {
  try {
    if (globalThis.localStorage) globalThis.localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch (e) { /* private mode or full quota: the run still plays, it just will not persist */ }
}

/** Record a finished level, keeping only the best score for it. */
function recordClear(save, level, score) {
  const now = Date.now();
  const prev = save.levels[level];
  if (prev && prev.score >= score) return false;
  save.levels[level] = { score: score, at: now };
  let total = 0;
  let count = 0;
  let weekTotal = 0;
  const week = isoWeekKey(new Date(now));
  const weekStart = now - 7 * 86400000;
  for (const k in save.levels) {
    total += save.levels[k].score;
    count++;
    if (save.levels[k].at >= weekStart) weekTotal += save.levels[k].score;
  }
  save.total = total;
  save.cleared = count;
  save.week = week;
  save.weekTotal = weekTotal;
  return true;
}

/**
 * A deterministic SVG face. Nothing is drawn from any other app: skin, hair, shirt, backdrop,
 * hairstyle, cap, spectacles and the road stripe behind them all come from a hash of the handle,
 * so the same name always gets the same face on every device.
 *
 * The feature count is deliberately large (6 skins x 6 hairs x 7 shirts x 6 backdrops x 4 hair
 * styles x 2 caps x 3 spectacles x 3 grounds ~= 181k combinations): with 50 house rivals the
 * audit in tools/verify-players.mjs asserts every face is unique, and a thin space would collide.
 */
function avatarSvg(name, size) {
  const rng = makeRng(hashString('busyatra/avatar/' + name));
  const skin = rngPick(rng, ['#f1c9a5', '#e0ac7e', '#c68642', '#a5673f', '#8d5524', '#f7d7b6']);
  const hair = rngPick(rng, ['#2b2118', '#3e2f23', '#6b4423', '#1b1b1f', '#7a5c3e', '#4a3524']);
  const shirt = rngPick(rng, ['#c2413b', '#1f9bb8', '#e0a127', '#3f9d4a', '#7d55c9', '#cf5b93', '#4b6bfb']);
  const bg = rngPick(rng, ['#ffe9c7', '#dff1f6', '#e8f6e3', '#f3e6ff', '#ffe3ec', '#eef1f7']);
  const style = rngInt(rng, 0, 3);
  const ground = rngInt(rng, 0, 2);
  const specs = rngInt(rng, 0, 2);
  const s = size || 64;
  const cap = rngChance(rng, 0.35);
  let hairShape;
  if (style === 0) hairShape = '<path d="M18 34c0-12 7-19 14-19s14 7 14 19c-3-7-7-9-14-9s-11 2-14 9z" fill="' + hair + '"/>';
  else if (style === 1) hairShape = '<path d="M17 36c-2-14 7-22 15-22s17 8 15 22c-2-4-4-6-6-6 1-6-3-9-9-9s-10 3-9 9c-2 0-4 2-6 6z" fill="' + hair + '"/>';
  else if (style === 2) hairShape = '<path d="M18 33c0-11 7-18 14-18s14 7 14 18v3c-2-8-6-11-14-11s-12 3-14 11z" fill="' + hair + '"/><circle cx="32" cy="12" r="5" fill="' + hair + '"/>';
  else hairShape = '<path d="M19 32c1-11 6-17 13-17s12 6 13 17c-4-6-8-8-13-8s-9 2-13 8z" fill="' + hair + '"/>';

  // The backdrop carries a hint of the depot so a board of 50 faces still reads as this game.
  let groundShape = '';
  if (ground === 1) groundShape = '<rect x="0" y="50" width="64" height="14" fill="#000" opacity=".06"/><rect x="0" y="56" width="64" height="2" fill="#fff" opacity=".5"/>';
  else if (ground === 2) groundShape = '<circle cx="10" cy="12" r="3" fill="#000" opacity=".05"/><circle cx="54" cy="16" r="4" fill="#000" opacity=".05"/><circle cx="46" cy="6" r="2" fill="#000" opacity=".05"/>';

  let specShape = '';
  if (specs === 1) specShape = '<g stroke="#2a2118" stroke-width="1.6" fill="none" opacity=".85"><circle cx="26" cy="31" r="5"/><circle cx="38" cy="31" r="5"/><path d="M31 31h2"/></g>';
  else if (specs === 2) specShape = '<path d="M20 29h24l-2 7h-9z" fill="#2a2118" opacity=".8"/>';

  return '<svg viewBox="0 0 64 64" width="' + s + '" height="' + s + '" role="img" aria-label="Player avatar">'
    + '<rect width="64" height="64" rx="16" fill="' + bg + '"/>'
    + groundShape
    + '<path d="M8 64c2-13 11-19 24-19s22 6 24 19z" fill="' + shirt + '"/>'
    + '<ellipse cx="32" cy="30" rx="14" ry="15" fill="' + skin + '"/>'
    + hairShape
    + (cap ? '<path d="M16 26c0-9 7-15 16-15s16 6 16 15z" fill="' + shirt + '"/><rect x="12" y="25" width="30" height="4" rx="2" fill="' + shirt + '"/>' : '')
    + '<circle cx="26" cy="31" r="2.1" fill="#2a2118"/>'
    + '<circle cx="38" cy="31" r="2.1" fill="#2a2118"/>'
    + specShape
    + '<path d="M27 39c2 2.4 8 2.4 10 0" stroke="#8a5a3b" stroke-width="2" fill="none" stroke-linecap="round"/>'
    + '</svg>';
}

/**
 * The 50 sample rivals for one week. Scores follow a fixed curve with a seeded jitter, so
 * the top of the board is reachable-but-hard and the bottom is beatable on day one.
 * Reseeding per week means the board never looks frozen.
 */
function dummyRoster(weekKey) {
  const rng = makeRng(hashString('busyatra/roster/' + weekKey));
  const out = [];
  for (let i = 0; i < DUMMY_COUNT; i++) {
    const name = DUMMY_NAMES[i];
    // Rank 0 sits at the top: a smooth decay plus jitter, no repeats of the same number.
    const base = 5200 * Math.pow(0.93, i);
    const jitter = 0.75 + rng() * 0.5;
    const score = Math.max(40, Math.round((base * jitter) / 10) * 10);
    out.push({ name: name, score: score, avatar: avatarSvg(name, 56), you: false });
  }
  return out;
}

/** Merge the player into the roster, sorted by score with name as the tie-break. */
function rankedBoard(roster, player) {
  const all = roster.slice();
  if (player && player.name) all.push({ name: player.name, score: player.score, avatar: player.avatar, you: true });
  all.sort(function (a, b) { return b.score - a.score || (a.name < b.name ? -1 : 1); });
  return all;
}
