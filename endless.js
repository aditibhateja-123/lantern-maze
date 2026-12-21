// Endless AI mode: a level generator and a difficulty director. No DOM.
//
// Generator: builds a random maze (depth-first carving, then a few walls knocked
// out so there are loops to dodge around), puts the door far from the start, drops
// coins in dead ends and hiding tiles near your route, and lays out guard patrols.
// Then it asks the solver (solver.js) to search every possible play-through against
// the real guard AI. A level is only used if the solver finds a way out, so every
// generated level can be escaped.
//
// Director: watches how each level went (caught? how many moves? how often you
// used the lantern?) and keeps a skill estimate from 0 to 1. The next level's guard
// count, sight range, alert time and speed come from that estimate and the depth.
//
// Needs ai.js and solver.js loaded first.

function makeRng(seed) {
  // mulberry32: small, fast, deterministic.
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rngInt = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1)); // inclusive
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

function shuffled(rng, arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// ---------------------------------------------------------------------------
// Maze
// ---------------------------------------------------------------------------

// rows and cols must be odd. Returns a grid of '#' and '.'.
function carveMaze(rng, rows, cols, loops) {
  const grid = Array.from({ length: rows }, () => Array(cols).fill('#'));
  const startR = 1 + 2 * rngInt(rng, 0, (rows - 3) / 2);
  const startC = 1 + 2 * rngInt(rng, 0, (cols - 3) / 2);
  grid[startR][startC] = '.';
  const stack = [[startR, startC]];
  while (stack.length) {
    const [r, c] = stack[stack.length - 1];
    const options = shuffled(rng, [[-2, 0], [2, 0], [0, -2], [0, 2]]).filter(([dr, dc]) => {
      const nr = r + dr;
      const nc = c + dc;
      return nr > 0 && nr < rows - 1 && nc > 0 && nc < cols - 1 && grid[nr][nc] === '#';
    });
    if (!options.length) {
      stack.pop();
      continue;
    }
    const [dr, dc] = options[0];
    grid[r + dr / 2][c + dc / 2] = '.';
    grid[r + dr][c + dc] = '.';
    stack.push([r + dr, c + dc]);
  }

  // Knock out a few walls between two corridors, so there are loops.
  const walls = [];
  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      if (grid[r][c] !== '#') continue;
      const horizontal = r % 2 === 1 && c % 2 === 0 && grid[r][c - 1] === '.' && grid[r][c + 1] === '.';
      const vertical = c % 2 === 1 && r % 2 === 0 && grid[r - 1][c] === '.' && grid[r + 1][c] === '.';
      if (horizontal || vertical) walls.push([r, c]);
    }
  }
  shuffled(rng, walls).slice(0, loops).forEach(([r, c]) => { grid[r][c] = '.'; });
  return grid;
}

function floorCells(grid) {
  const out = [];
  grid.forEach((row, r) => row.forEach((ch, c) => { if (ch !== '#') out.push({ r, c }); }));
  return out;
}

function openNeighbours(grid, r, c) {
  return Object.values(DIRS).filter(([dr, dc]) => isWalkable(grid, r + dr, c + dc)).length;
}

// ---------------------------------------------------------------------------
// Director: how hard should the next level be?
// ---------------------------------------------------------------------------
// The boss is the last level of an AI run: depth 5, or depth 3 in the short demo (?demo=1).
const BOSS_DEPTH = (typeof location !== 'undefined' && /[?&]demo=1/.test(location.search)) ? 3 : 5;

const Director = {
  START_SKILL: 0.35,

  // Level settings from how deep you are and how well you are doing.
  params(depth, skill) {
    if (depth === BOSS_DEPTH) {
      // The last level of an AI run is a boss: three guards that hunt as a team.
      return {
        rows: 11, cols: 9, guards: 3, sight: 4, alertTurns: 4, speed: 0.5, iq: 3,
        loops: 4, coins: 4, shadows: 4, boss: true,
      };
    }
    return {
      rows: depth <= 2 ? 9 : 11,
      cols: 9,
      guards: clamp(1 + Math.floor((depth - 1) / 4 + skill * 0.9), 1, 3),
      sight: clamp(Math.round(3 + skill * 1.3 + depth * 0.12), 3, 5),
      alertTurns: clamp(Math.round(3 + skill * 2.2), 3, 5),
      // Slow guards while you learn; full speed once you are doing well and are past depth 3.
      speed: depth >= 5 && skill >= 0.7 ? 1 : 0.5,
      iq: depth <= 1 ? 2 : 3,
      loops: 2 + Math.floor(depth / 2),
      coins: clamp(3 + Math.floor(depth / 3), 3, 5),
      shadows: skill < 0.4 ? 4 : 3,
    };
  },

  // New skill estimate after a level. outcome: { cleared, catches, moves, optimal, lanternUses }.
  update(skill, outcome) {
    if (!outcome.cleared) return clamp(skill * 0.85, 0.05, 0.98);
    let perf = 0.55;
    perf += outcome.catches === 0 ? 0.25 : -0.2 * Math.min(2, outcome.catches);
    if (outcome.optimal) {
      if (outcome.moves <= outcome.optimal * 1.5) perf += 0.1;
      else if (outcome.moves > outcome.optimal * 3) perf -= 0.1;
    }
    if (outcome.lanternUses <= 1) perf += 0.05;
    return clamp(0.6 * skill + 0.4 * clamp(perf, 0, 1), 0.05, 0.98);
  },

  label(skill) {
    if (skill < 0.3) return 'Warming up';
    if (skill < 0.5) return 'Steady';
    if (skill < 0.7) return 'Sharp';
    return 'Ruthless';
  },
};

// ---------------------------------------------------------------------------
// Level generator
// ---------------------------------------------------------------------------
const AREA_NAMES = ['Cellar', 'Archive', 'Foundry', 'Cistern', 'Gallery', 'Crypt', 'Atrium', 'Annex', 'Boiler Room', 'Vault', 'Aqueduct', 'Cloister'];

// Builds one candidate level (not yet checked by the solver).
function buildCandidate(rng, depth, p) {
  const grid = carveMaze(rng, p.rows, p.cols, p.loops);
  const cells = floorCells(grid);

  // Start in a corner cell; the door is the dead end farthest from it.
  const corners = [[1, 1], [1, p.cols - 2], [p.rows - 2, 1], [p.rows - 2, p.cols - 2]].filter(([r, c]) => grid[r][c] === '.');
  const [sr, sc] = pick(rng, corners);
  const start = { r: sr, c: sc };
  const distStart = distancesFrom(grid, start);
  const far = cells
    .filter((x) => !(x.r === sr && x.c === sc))
    .sort((a, b) => distStart.get(b.r * 1000 + b.c) - distStart.get(a.r * 1000 + a.c));
  const farthest = distStart.get(far[0].r * 1000 + far[0].c);
  const exitPool = far.filter((x) => distStart.get(x.r * 1000 + x.c) >= farthest - 2);
  const exit = pick(rng, exitPool);
  const route = shortestPath(grid, start, exit);
  const routeSet = new Set(route.map((x) => x.r * 1000 + x.c));
  const taken = new Set([start.r * 1000 + start.c, exit.r * 1000 + exit.c]);

  // Coins in dead ends first, then anywhere at least 3 steps from the start.
  const deadEnds = shuffled(rng, cells.filter((x) => openNeighbours(grid, x.r, x.c) === 1 && !taken.has(x.r * 1000 + x.c)));
  const others = shuffled(rng, cells.filter((x) => distStart.get(x.r * 1000 + x.c) >= 3 && !taken.has(x.r * 1000 + x.c)));
  const coins = [];
  for (const x of deadEnds.concat(others)) {
    if (coins.length >= p.coins) break;
    if (coins.some((y) => y.r === x.r && y.c === x.c)) continue;
    coins.push(x);
  }
  coins.forEach((x) => taken.add(x.r * 1000 + x.c));

  // Hiding tiles on or beside the route, never right on the start or the door.
  const nearRoute = cells.filter((x) => {
    if (taken.has(x.r * 1000 + x.c)) return false;
    if (routeSet.has(x.r * 1000 + x.c)) return true;
    return Object.values(DIRS).some(([dr, dc]) => routeSet.has((x.r + dr) * 1000 + (x.c + dc)));
  });
  const shadows = shuffled(rng, nearRoute).slice(0, p.shadows);
  shadows.forEach((x) => taken.add(x.r * 1000 + x.c));

  // Guard patrols: a straight run of 3 to 6 corridor tiles, walked back and forth.
  const segments = [];
  cells.forEach((a) => {
    [[0, 1], [1, 0]].forEach(([dr, dc]) => {
      let len = 1;
      while (len < 6 && isWalkable(grid, a.r + dr * len, a.c + dc * len)) len += 1;
      if (len < 3) return;
      const n = rngInt(rng, 3, len);
      segments.push({ a, b: { r: a.r + dr * (n - 1), c: a.c + dc * (n - 1) } });
    });
  });
  const guards = [];
  const guardCells = new Set();
  const cellsOf = (s) => {
    const out = [];
    const dr = Math.sign(s.b.r - s.a.r);
    const dc = Math.sign(s.b.c - s.a.c);
    for (let r = s.a.r, c = s.a.c; ; r += dr, c += dc) {
      out.push(r * 1000 + c);
      if (r === s.b.r && c === s.b.c) break;
    }
    return out;
  };
  const okSegment = (s) => {
    const da = distStart.get(s.a.r * 1000 + s.a.c);
    const db = distStart.get(s.b.r * 1000 + s.b.c);
    if (da < 6 || db < 6) return false;             // never near the start
    const cs = cellsOf(s);
    if (cs.some((k) => guardCells.has(k))) return false;
    if (cs.includes(exit.r * 1000 + exit.c)) return false;
    return true;
  };
  const wantRoute = (s) => cellsOf(s).some((k) => routeSet.has(k));
  for (let g = 0; g < p.guards; g++) {
    const pool = shuffled(rng, segments).filter(okSegment);
    const onRoute = pool.filter(wantRoute);
    const chosen = (g < 2 && onRoute.length ? onRoute : pool)[0];
    if (!chosen) break;
    cellsOf(chosen).forEach((k) => guardCells.add(k));
    guards.push({ path: [[chosen.a.r, chosen.a.c], [chosen.b.r, chosen.b.c]] });
  }

  // Draw the map text.
  const mark = (list, ch) => list.forEach((x) => { grid[x.r][x.c] = ch; });
  const map = grid.map((row) => row.slice());
  const put = (list, ch) => list.forEach((x) => { map[x.r][x.c] = ch; });
  put(shadows, 'S');
  put(coins, 'C');
  put([exit], 'E');
  put([start], 'P');
  void mark;

  return {
    name: p.boss ? 'The Vault' : `${AREA_NAMES[(depth - 1) % AREA_NAMES.length]} ${depth}`,
    boss: !!p.boss,
    intro: '',
    sightRange: p.sight,
    alertTurns: p.alertTurns,
    guardSpeed: p.speed,
    iq: p.iq,
    map: map.map((row) => row.join('')),
    guards,
    generated: true,
    depth,
    routeLength: route.length,
  };
}

// Builds a level for this depth and skill, checks with the solver that it can be
// escaped, and returns { def, optimal, attempts, verified }.
// `seed` makes the result repeatable.
function generateLevel(seed, depth, skill) {
  const params = Director.params(depth, skill);
  let best = null;
  for (let attempt = 1; attempt <= 60; attempt++) {
    // If the level keeps failing the check, ease off a little rather than loop forever.
    const p = { ...params };
    if (attempt > 20) p.guards = Math.max(1, p.guards - 1);
    if (attempt > 40) { p.sight = Math.max(3, p.sight - 1); p.speed = 0.5; }
    const rng = makeRng(seed * 7919 + attempt * 104729);
    const def = buildCandidate(rng, depth, p);
    best = def;
    if (def.guards.length < 1) continue;
    const res = solveLevel(def, { maxStates: 9000 });
    if (res.solved && res.route.length >= 8) {
      def.intro = introFor(def);
      return { def, optimal: res.route.length, attempts: attempt, verified: true };
    }
  }
  best.intro = introFor(best);
  return { def: best, optimal: best.routeLength, attempts: 60, verified: false };
}

function introFor(def) {
  const n = def.guards.length;
  const bits = def.boss ? ['BOSS LEVEL. The Warden and two guards guard the vault.'] : [`${n} ${n === 1 ? 'guard' : 'guards'}.`];
  if (def.iq >= 3 && n >= 2) bits.push('They hunt as a team: one chases, one blocks the door.');
  else if (def.iq >= 2) bits.push('The guard studies how you move and cuts you off.');
  return bits.join(' ');
}
