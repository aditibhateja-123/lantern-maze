// Level solver for Lantern Maze: story levels.
// Proves each level can be won without being caught, using the game's real
// guard AI (stepGuards in ai.js), and prints the shortest winning route.
// Also proves each level can be 3-starred: every coin, never caught.
// Each check runs twice: with normal guards, and with guards that have learned
// to search dark tiles. The lantern blow-out is not used, so it is pure bonus.
// The search itself lives in solver.js, which the game also uses.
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
  ['levels.js', 'ai.js', 'solver.js'].map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n') +
  '\nthis.LEVELS = LEVELS; this.solveLevel = solveLevel;',
  ctx
);
const { LEVELS, solveLevel } = ctx;

let allSolved = true;
LEVELS.forEach((def, i) => {
  for (const [threeStar, learned] of [[false, false], [true, false], [false, true], [true, true]]) {
    const res = solveLevel(def, { threeStar, learned });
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
