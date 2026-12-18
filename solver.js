// Level solver for Lantern Maze, shared by the game and the tools.
//
// Proves a level can be won by searching every possible sequence of moves against
// the game's real guard AI (stepGuards in ai.js). The game uses it to check that
// every Endless AI level it builds can be escaped. tools/solve-levels.js uses it
// to check the three story levels. Needs ai.js loaded first.
//
// The lantern blow-out is not used: it is pure bonus. The solver runs with no
// player model, so "solvable" means solvable against the baseline guards.

const SOLVER_HISTORY_LEN = 5;  // must match HISTORY_LEN in game.js

// Turns a level definition (see levels.js) into the structures the game logic uses.
function parseLevelDef(def) {
  const grid = def.map.map((row) => row.split(''));
  const rows = grid.length;
  const cols = grid[0].length;
  const coinList = [];
  const coins = new Set();
  const shadows = new Set();
  let start = null;
  let exit = null;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const ch = grid[r][c];
      if (ch === 'P') start = { r, c };
      if (ch === 'E') exit = { r, c };
      if (ch === 'C') { coins.add(r * 1000 + c); coinList.push(r * 1000 + c); }
      if (ch === 'S') shadows.add(r * 1000 + c);
      if (ch !== '#') grid[r][c] = '.'; // keep only walls and floor in the logic grid
    }
  }
  return { def, grid, rows, cols, start, exit, coins, coinList, shadows };
}

function freshGuardsFromDef(def) {
  return def.guards.map((g) => ({
    r: g.path[0][0],
    c: g.path[0][1],
    path: g.path,
    wp: 1,
    energy: 0,
    alert: false,
    alertLeft: 0,
    lastSeen: null,
    seeing: false,
    called: false,
    checked: [],
    role: null,
    target: null,
    seenAt: null,
    seenHist: null,
    lostFor: 0,
  }));
}

function cloneGuards(gs) {
  return gs.map((g) => ({ ...g, lastSeen: g.lastSeen && { ...g.lastSeen }, checked: g.checked.slice() }));
}

function solverStateKey(player, guards, history, mask) {
  const gk = guards.map((g) =>
    `${g.r},${g.c},${g.wp},${g.energy},${g.alert ? 1 : 0},${g.alertLeft},${g.seeing ? 1 : 0},${g.lastSeen ? g.lastSeen.r + ':' + g.lastSeen.c : '-'},${g.checked.join('/')}`
  ).join(';');
  return `${player.r},${player.c}|${history.join('')}|${gk}|${mask}`;
}

// Breadth-first search over (player, guards, last moves, coins taken).
// threeStar: must collect every coin. Caught states are always pruned, so "never caught" holds too.
// learned: guards have learned to check dark tiles.
// Returns { solved, route, explored } or { solved: false, reason, explored }.
function solveLevel(def, options) {
  const threeStar = !!(options && options.threeStar);
  const learned = !!(options && options.learned);
  const maxStates = (options && options.maxStates) || 3000000;
  const level = parseLevelDef(def);
  const full = (1 << level.coinList.length) - 1;
  const startState = { player: level.start, guards: freshGuardsFromDef(def), history: [], route: [], mask: 0 };
  const seen = new Set([solverStateKey(startState.player, startState.guards, startState.history, 0)]);
  const queue = [startState];

  for (let qi = 0; qi < queue.length; qi++) {
    const s = queue[qi];
    for (const dir of Object.keys(DIRS)) {
      const [dr, dc] = DIRS[dir];
      const player = { r: s.player.r + dr, c: s.player.c + dc };
      if (!isWalkable(level.grid, player.r, player.c)) continue; // wall: no turn spent

      // Mirrors game.js tryMove.
      const guards = cloneGuards(s.guards);
      if (guards.some((g) => g.r === player.r && g.c === player.c)) continue; // walked into a guard
      const history = s.history.concat(dir).slice(-SOLVER_HISTORY_LEN);
      const route = s.route.concat(dir);
      const ci = level.coinList.indexOf(player.r * 1000 + player.c);
      const mask = ci >= 0 ? s.mask | (1 << ci) : s.mask;
      if (player.r === level.exit.r && player.c === level.exit.c) {
        if (!threeStar || mask === full) return { solved: true, route, explored: seen.size };
        continue; // the door ends the level, so a 3-star run can't pass through early
      }
      const res = stepGuards(level, guards, player, history, { learned });
      if (res.caught) continue;

      const key = solverStateKey(player, guards, history, threeStar ? mask : 0);
      if (seen.has(key)) continue;
      seen.add(key);
      if (seen.size > maxStates) return { solved: false, reason: 'search limit hit', explored: seen.size };
      queue.push({ player, guards, history, route, mask });
    }
  }
  return { solved: false, reason: 'no winning route exists', explored: seen.size };
}
