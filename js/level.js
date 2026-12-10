// Level model + generator for Bus Yatra.
//
// A level is a rectangular yard (`cols` x `rows`) packed with buses. Each bus is 1-3 cells
// long, lies on one axis, and faces one way along that axis. Tapping a bus drives it
// straight out along its arrow, but only if every cell in front of it is already empty -
// that is the whole traffic-jam rule.
//
// The yatra part: waiting at the top is a queue of passengers, each wanting one specific
// colour of bus. A departing bus boards as many front-of-queue passengers as it has seats,
// but only while their colour matches the bus. Two kinds of bus exist:
//   - line buses (coloured): they must leave when their colour is at the front. Sending one
//     out at the wrong moment is a wasted trip and costs a ticket.
//   - depot shuttles (grey, `deadhead`): they carry nobody, may leave whenever the yard
//     allows, and cost nothing. They exist to be moved out of the way.
// A blocked tap is free - the bus just rattles and stays. The level is won when every
// passenger has boarded, and failed when the third ticket is spent.
//
// GENERATION IS CONSTRUCTIVE, so every level is solvable with all tickets intact and no
// solver luck is involved:
//   1. Buses are placed one at a time, and a new bus may only be put down when its forward
//      path is clear of every bus already on the grid. Buses placed later can block buses
//      placed earlier, so the LAST bus placed is guaranteed free at the start, the
//      second-to-last is guaranteed free once that one has gone, and so on. Reading the
//      placement order backwards therefore yields a legal exit order by induction.
//   2. The passenger queue is then read off that same exit order: each line bus contributes
//      its own colour once per seat. Exiting in the recorded order boards everyone with
//      zero wasted trips, which is a guaranteed 3-ticket solution.
// tools/verify-levels.mjs re-proves both claims independently for all 500 levels.

/** Line bus colours. This is the game's own palette, not any other app's art. */
const BUS_COLORS = [
  { id: 'maroon', label: 'Maroon', fill: '#c2413b', deep: '#8f2b26', light: '#e8756d' },
  { id: 'peacock', label: 'Peacock', fill: '#1f9bb8', deep: '#146e83', light: '#5cc4dc' },
  { id: 'mustard', label: 'Mustard', fill: '#e0a127', deep: '#a97415', light: '#f3c563' },
  { id: 'leaf', label: 'Leaf', fill: '#3f9d4a', deep: '#2a6f33', light: '#71c47b' },
  { id: 'plum', label: 'Plum', fill: '#7d55c9', deep: '#5a3a96', light: '#a485e4' },
  { id: 'rose', label: 'Rose', fill: '#cf5b93', deep: '#9c3f6d', light: '#ea8bb8' }
];

/** Grey depot shuttle: a blocker that carries no passenger. */
const DEPOT_COLOR = { id: 'depot', label: 'Depot', fill: '#8792a4', deep: '#5f6878', light: '#b4bdcc' };

function colorById(id) {
  if (id === DEPOT_COLOR.id) return DEPOT_COLOR;
  for (let i = 0; i < BUS_COLORS.length; i++) if (BUS_COLORS[i].id === id) return BUS_COLORS[i];
  return BUS_COLORS[0];
}

const LEVEL_COUNT = 500;
const TICKETS = 3;

/**
 * Difficulty bands. `cols`/`rows` is the yard, `buses` the target count, `maxLen` the longest
 * bus, `colors` how many distinct passenger colours exist, `deadhead` the share of grey
 * shuttles.
 *
 * Two knobs matter most, and they were tuned against tools/verify-levels.mjs rather than by
 * feel: colour count and shuttle share decide how often a player is FORCED to burn a ticket,
 * because a wasted trip is only unavoidable when nothing free matches the front passenger and
 * no shuttle is available to dig instead. More colours = more forced mistakes, so the ladder
 * gets harder through density and length (which the eye reads as a messier yard) while colours
 * stay at 2-4. Fill ratio rises from ~45% to ~75% across the game.
 */
const BANDS = [
  { name: 'Sadak', from: 1, to: 100, cols: 6, rows: 7, buses: [9, 13], maxLen: 2, colors: 2, deadhead: 0.22, serve: 0.50 },
  { name: 'Bazaar', from: 101, to: 250, cols: 7, rows: 8, buses: [14, 20], maxLen: 3, colors: 3, deadhead: 0.26, serve: 0.60 },
  { name: 'Highway', from: 251, to: 400, cols: 8, rows: 9, buses: [22, 29], maxLen: 3, colors: 2, deadhead: 0.34, serve: 0.66 },
  { name: 'Ghat', from: 401, to: 500, cols: 8, rows: 10, buses: [30, 38], maxLen: 3, colors: 3, deadhead: 0.34, serve: 0.74 }
];

function bandFor(level) {
  for (let i = 0; i < BANDS.length; i++) {
    if (level >= BANDS[i].from && level <= BANDS[i].to) return BANDS[i];
  }
  return BANDS[BANDS.length - 1];
}

/** Everything a level needs, derived from its number alone. */
function levelSpec(level) {
  const band = bandFor(level);
  const rng = makeRng(hashString('busyatra/spec/' + level));
  const span = band.to - band.from;
  const t = span > 0 ? (level - band.from) / span : 0;
  // Bus count climbs inside the band, so level 250 is harder than level 101.
  const want = Math.round(band.buses[0] + (band.buses[1] - band.buses[0]) * (0.35 + 0.65 * t));
  return {
    level: level,
    band: band.name,
    cols: band.cols,
    rows: band.rows,
    busCount: want,
    colorCount: band.colors,
    maxLen: band.maxLen,
    deadhead: band.deadhead,
    serve: band.serve,
    seed: hashString('busyatra/board/' + level)
  };
}

/** Cells a bus occupies. */
function busCells(bus) {
  const cells = [];
  for (let i = 0; i < bus.len; i++) {
    cells.push(bus.axis === 'h' ? { r: bus.r, c: bus.c + i } : { r: bus.r + i, c: bus.c });
  }
  return cells;
}

/** Cells between the bus and the edge it faces. The bus can move only if all are empty. */
function busPath(spec, bus) {
  const cells = [];
  if (bus.axis === 'h') {
    if (bus.dir > 0) for (let c = bus.c + bus.len; c < spec.cols; c++) cells.push({ r: bus.r, c: c });
    else for (let c = bus.c - 1; c >= 0; c--) cells.push({ r: bus.r, c: c });
  } else {
    if (bus.dir > 0) for (let r = bus.r + bus.len; r < spec.rows; r++) cells.push({ r: r, c: bus.c });
    else for (let r = bus.r - 1; r >= 0; r--) cells.push({ r: r, c: bus.c });
  }
  return cells;
}

/** Seats = length, so a long bus carries more but is also harder to park. */
function busSeats(bus) {
  return bus.len;
}

/** grid[r][c] === bus id, or -1 when the cell is open ground. */
function emptyGrid(spec) {
  const g = [];
  for (let r = 0; r < spec.rows; r++) g.push(new Array(spec.cols).fill(-1));
  return g;
}

/**
 * Build one level. Returns null if the yard could not be packed in the attempt budget,
 * which generateLevel() handles by bumping the seed - never by shipping a broken board.
 */
function buildLevel(level, seedBump) {
  const spec = levelSpec(level);
  const seed = (spec.seed + (seedBump || 0) * 7919) >>> 0;
  const rng = makeRng(seed);
  const grid = emptyGrid(spec);
  const palette = BUS_COLORS.slice(0, spec.colorCount);
  const placed = []; // placement order; exit order is this array reversed

  for (let k = 0; k < spec.busCount; k++) {
    let done = false;
    for (let attempt = 0; attempt < 260 && !done; attempt++) {
      const axis = rngChance(rng, 0.5) ? 'h' : 'v';
      const cap = axis === 'h' ? spec.cols : spec.rows;
      const maxLen = Math.min(spec.maxLen, cap);
      // Long boards feel denser, so bias towards the band's maximum length.
      let len = 1;
      if (maxLen >= 3) len = rngChance(rng, 0.42) ? 3 : (rngChance(rng, 0.55) ? 2 : 1);
      else if (maxLen === 2) len = rngChance(rng, 0.55) ? 2 : 1;
      if (len > maxLen) len = maxLen;
      const r = axis === 'h' ? rngInt(rng, 0, spec.rows - 1) : rngInt(rng, 0, spec.rows - len);
      const c = axis === 'h' ? rngInt(rng, 0, spec.cols - len) : rngInt(rng, 0, spec.cols - 1);
      if (r < 0 || c < 0) continue;
      const bus = { id: k, axis: axis, r: r, c: c, len: len, dir: rngChance(rng, 0.5) ? 1 : -1, color: '', deadhead: false };
      // Own cells and the entire forward path must be clear of everything placed so far.
      const blocked = busCells(bus).some(function (p) { return grid[p.r][p.c] !== -1; })
        || busPath(spec, bus).some(function (p) { return grid[p.r][p.c] !== -1; });
      if (blocked) continue;
      if (rngChance(rng, spec.deadhead)) {
        bus.deadhead = true;
        bus.color = DEPOT_COLOR.id;
      } else {
        bus.color = rngPick(rng, palette).id;
      }
      busCells(bus).forEach(function (p) { grid[p.r][p.c] = bus.id; });
      placed.push(bus);
      done = true;
    }
    if (!done) return null;
  }

  // Reverse of placement = the recorded legal exit order.
  const buses = placed.slice().reverse();

  // Only the FIRST serve-ratio slice of the line buses actually has riders waiting. Later
  // buses are surplus traffic: they may be cleared to dig, but tapping one at the wrong
  // moment costs a ticket. Because the served set is a prefix of the exit order, every line
  // bus that leaves before the queue is empty is a served one, so the recorded order can
  // never be forced into a wasted trip - which is what keeps the level fair.
  const lineBuses = buses.filter(function (b) { return !b.deadhead; });
  const serveCount = Math.max(2, Math.round(lineBuses.length * spec.serve));
  const queue = [];
  let lineSeen = 0;
  for (let i = 0; i < buses.length; i++) {
    const b = buses[i];
    if (b.deadhead) { b.serving = false; continue; }
    lineSeen++;
    b.serving = lineSeen <= serveCount;
    if (!b.serving) continue;
    const seats = busSeats(b);
    for (let s = 0; s < seats; s++) queue.push(b.color);
  }
  return {
    spec: spec,
    buses: buses,
    queue: queue,
    solution: buses.map(function (b) { return b.id; }),
    seed: seed
  };
}

/** Retry-safe entry point used by the game and by the verifier. */
function generateLevel(level) {
  for (let bump = 0; bump < 40; bump++) {
    const lv = buildLevel(level, bump);
    if (lv) return lv;
  }
  throw new Error('level ' + level + ' could not be packed after 40 seeds');
}
