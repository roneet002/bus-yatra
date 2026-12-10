// The rules of one run, kept free of DOM so that tools/verify-levels.mjs can drive the
// exact same code the phone runs. If a level behaves differently here than in the browser,
// the verifier is lying about the game.

/** Fresh run state for a generated level. */
function createRun(level) {
  return {
    level: level,
    spec: level.spec,
    buses: level.buses.map(function (b, i) {
      return {
        id: b.id, index: i, axis: b.axis, r: b.r, c: b.c, len: b.len,
        dir: b.dir, color: b.color, deadhead: b.deadhead, serving: !!b.serving, alive: true
      };
    }),
    queue: level.queue.slice(),
    qpos: 0,
    tickets: TICKETS,
    boarded: 0,
    wasted: 0,
    streak: 0,
    bestStreak: 0,
    score: 0,
    moves: 0,
    over: false,
    won: false,
    // The recorded construction order, so the hint button, the offline auditor and the store
    // screenshot hook can all replay a guaranteed-flawless run instead of guessing.
    solution: level.solution.slice()
  };
}

/** occupancy[r][c] = bus id or -1, rebuilt from the buses still in the yard. */
function runGrid(run) {
  const grid = emptyGrid(run.spec);
  for (let i = 0; i < run.buses.length; i++) {
    const b = run.buses[i];
    if (!b.alive) continue;
    const cells = busCells(b);
    for (let j = 0; j < cells.length; j++) grid[cells[j].r][cells[j].c] = b.id;
  }
  return grid;
}

/** Can this bus physically drive out right now? */
function isMovable(run, bus) {
  if (!bus.alive) return false;
  const grid = runGrid(run);
  const path = busPath(run.spec, bus);
  for (let i = 0; i < path.length; i++) if (grid[path[i].r][path[i].c] !== -1) return false;
  return true;
}

/** Every bus the player could tap without being blocked, as ids. */
function movableIds(run) {
  const out = [];
  for (let i = 0; i < run.buses.length; i++) if (isMovable(run, run.buses[i])) out.push(run.buses[i].id);
  return out;
}

function busById(run, id) {
  for (let i = 0; i < run.buses.length; i++) if (run.buses[i].id === id) return run.buses[i];
  return null;
}

/** How many front-of-queue passengers this bus could board right now. */
function boardableCount(run, bus) {
  if (bus.deadhead) return 0;
  const seats = busSeats(bus);
  let n = 0;
  while (n < seats && run.qpos + n < run.queue.length && run.queue[run.qpos + n] === bus.color) n++;
  return n;
}

/**
 * Apply one tap. Returns an event the UI animates:
 *   blocked - nothing in front of the bus is empty, bus stays, costs nothing
 *   wasted  - bus could leave but no matching passenger is at the front: -1 ticket, bus stays
 *   depot   - grey shuttle drives out, nobody boards, free
 *   board   - bus drives out and boards 1..seats passengers
 *   noop    - already gone, or the run is over
 */
function stepRun(run, busId) {
  if (run.over) return { type: 'noop', reason: 'over' };
  const bus = busById(run, busId);
  if (!bus || !bus.alive) return { type: 'noop', reason: 'gone' };

  if (!isMovable(run, bus)) return { type: 'blocked', busId: busId };

  run.moves++;

  if (bus.deadhead) {
    bus.alive = false;
    run.streak = 0;
    return { type: 'depot', busId: busId, seats: busSeats(bus) };
  }

  const n = boardableCount(run, bus);
  if (n === 0) {
    run.tickets--;
    run.wasted++;
    run.streak = 0;
    run.score = Math.max(0, run.score - 25);
    if (run.tickets <= 0) { run.tickets = 0; run.over = true; run.won = false; }
    return { type: 'wasted', busId: busId, tickets: run.tickets };
  }

  bus.alive = false;
  run.qpos += n;
  run.boarded += n;
  run.streak++;
  if (run.streak > run.bestStreak) run.bestStreak = run.streak;
  // Clean boarding pays, and a run of clean boardings pays more - that is the whole
  // difference between scraping through and topping the weekly board.
  const bonus = Math.min(20, (run.streak - 1) * 2);
  run.score += n * 10 + bonus;
  // Eight taps in a row earns a ticket back. Long yards can cost two or three forced trips
  // through no fault of the player, and without this the late bands are a coin flip.
  let refunded = false;
  if (run.streak % 8 === 0 && run.tickets < TICKETS) { run.tickets++; refunded = true; }

  if (run.qpos >= run.queue.length) {
    run.over = true;
    run.won = true;
    run.score += 50 + run.tickets * 25;
  }
  return { type: 'board', busId: busId, boarded: n, streak: run.streak, score: run.score, refunded: refunded };
}

/**
 * A nudge for the "Soch" button: a bus that can leave right now and actually boards
 * someone, preferring the one the constructed solution would send next. Never returns a
 * bus that would cost a ticket.
 */
function findHint(run) {
  const movable = {};
  const ids = movableIds(run);
  for (let i = 0; i < ids.length; i++) movable[ids[i]] = true;
  for (let i = 0; i < run.level.solution.length; i++) {
    const id = run.level.solution[i];
    const bus = busById(run, id);
    if (!bus || !bus.alive || !movable[id]) continue;
    if (bus.deadhead || boardableCount(run, bus) > 0) return id;
  }
  // Nothing matching is free, so the least bad move is a grey shuttle if one exists.
  for (let i = 0; i < ids.length; i++) {
    const bus = busById(run, ids[i]);
    if (bus && bus.deadhead) return ids[i];
  }
  return null;
}

/**
 * Replay the recorded construction order. Used by the verifier to prove the generator
 * really produced a legal, ticket-free solution, and by the win animation.
 */
function replaySolution(level) {
  const run = createRun(level);
  const trace = [];
  for (let i = 0; i < level.solution.length; i++) {
    const ev = stepRun(run, level.solution[i]);
    trace.push(ev);
    if (ev.type === 'blocked' || ev.type === 'wasted') {
      return { ok: false, at: i, event: ev, run: run };
    }
    // The yard does not have to be emptied, only the queue - surplus buses can stay parked.
    if (run.over) break;
  }
  return { ok: run.won && run.tickets === TICKETS, at: -1, event: null, run: run };
}
