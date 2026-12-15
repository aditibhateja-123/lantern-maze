// Level solver for Lantern Maze.
// Proves each level can be won without being caught, using the game's real
// guard AI (stepGuards in ai.js), and prints the shortest winning route.
// Also proves each level can be 3-starred: every coin, never caught.
// Each check runs twice: with normal guards, and with guards that have learned
// to search dark tiles. The lantern blow-out is not used, so it is pure bonus.
//
// Run from the lantern-maze folder:  node tools/solve-levels.js
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(
  fs.readFileSync(path.join(root, 'levels.js'), 'utf8') + '\n' +
  fs.readFileSync(path.join(root, 'ai.js'), 'utf8') + '\n' +
  'this.LEVELS = LEVELS; this.DIRS = DIRS; this.isWalkable = isWalkable; this.stepGuards = stepGuards;',
  ctx
);
const { LEVELS, DIRS, isWalkable, stepGuards } = ctx;

const HISTORY_LEN = 5;       // must match game.js
const MAX_STATES = 3_000_000;

// Same parsing as game.js parseLevel.
function parse(def) {
  const grid = def.map.map((row) => row.split(''));
  const shadows = new Set();
  let start = null;
  let exit = null;
  const coins = [];
  grid.forEach((row, r) => row.forEach((ch, c) => {
    if (ch === 'P') start = { r, c };
    if (ch === 'E') exit = { r, c };
    if (ch === 'C') coins.push(r * 1000 + c);
    if (ch === 'S') shadows.add(r * 1000 + c);
    if (ch !== '#') grid[r][c] = '.';
  }));
  return { def, grid, shadows, start, exit, coins };
}

// Same as game.js freshGuards.
function freshGuards(def) {
  return def.guards.map((g) => ({
    r: g.path[0][0], c: g.path[0][1], path: g.path, wp: 1, energy: 0,
    alert: false, alertLeft: 0, lastSeen: null, seeing: false, called: false, checked: [],
  }));
}

const cloneGuards = (gs) => gs.map((g) => ({ ...g, lastSeen: g.lastSeen && { ...g.lastSeen }, checked: g.checked.slice() }));

function stateKey(player, guards, history, mask) {
  const gk = guards.map((g) =>
    `${g.r},${g.c},${g.wp},${g.energy},${g.alert ? 1 : 0},${g.alertLeft},${g.seeing ? 1 : 0},${g.lastSeen ? g.lastSeen.r + ':' + g.lastSeen.c : '-'},${g.checked.join('/')}`
  ).join(';');
  return `${player.r},${player.c}|${history.join('')}|${gk}|${mask}`;
}

// threeStar: must collect every coin. Caught states are always pruned, so "never caught" holds too.
function solve(def, threeStar, learned) {
  const level = parse(def);
  const full = (1 << level.coins.length) - 1;
  const startState = { player: level.start, guards: freshGuards(def), history: [], route: [], mask: 0 };
  const seen = new Set([stateKey(startState.player, startState.guards, startState.history, 0)]);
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
      const history = s.history.concat(dir).slice(-HISTORY_LEN);
      const route = s.route.concat(dir);
      const ci = level.coins.indexOf(player.r * 1000 + player.c);
      const mask = ci >= 0 ? s.mask | (1 << ci) : s.mask;
      if (player.r === level.exit.r && player.c === level.exit.c) {
        if (!threeStar || mask === full) return { solved: true, route, explored: seen.size };
        continue; // the door ends the level, so a 3-star run can't pass through early
      }
      const res = stepGuards(level, guards, player, history, { learned });
      if (res.caught) continue;

      const key = stateKey(player, guards, history, threeStar ? mask : 0);
      if (seen.has(key)) continue;
      seen.add(key);
      if (seen.size > MAX_STATES) return { solved: false, reason: 'search limit hit', explored: seen.size };
      queue.push({ player, guards, history, route, mask });
    }
  }
  return { solved: false, reason: 'no winning route exists', explored: seen.size };
}

let allSolved = true;
LEVELS.forEach((def, i) => {
  for (const [threeStar, learned] of [[false, false], [true, false], [false, true], [true, true]]) {
    const res = solve(def, threeStar, learned);
    const what = (threeStar ? '3 stars (all coins, never caught)' : 'escape') + (learned ? ', guards learned' : '');
    if (res.solved) {
      console.log(`Level ${i + 1} (${def.name}) ${what}: possible in ${res.route.length} moves, ${res.explored} states searched`);
      console.log(`  route: ${res.route.join(' ')}`);
    } else {
      allSolved = false;
      console.log(`Level ${i + 1} (${def.name}) ${what}: NOT possible (${res.reason}), ${res.explored} states searched`);
    }
  }
});
process.exit(allSolved ? 0 : 1);
