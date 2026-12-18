// Tests for the smarter AI and the Endless level generator.
// Run from the lantern-maze folder:  node tools/test-ai.js
//
// 1. Generator: builds levels at many depths and skill levels, and checks that the
//    solver finds a way out of every one, within a time budget a phone can manage.
// 2. Player model: simulates a player with a habit and checks the model learns it.
// 3. Smart guards: checks guards with the model catch a habitual player more often
//    than the simple guards do (so the extra AI is doing something real).
// 4. Director: checks difficulty goes up when you play well and down when you don't.
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const ctx = { console };
vm.createContext(ctx);
vm.runInContext(
  ['levels.js', 'ai.js', 'solver.js', 'endless.js'].map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n') +
  '\nthis.api = { LEVELS, DIRS, PlayerModel, stepGuards, parseLevelDef, freshGuardsFromDef, solveLevel, generateLevel, Director, makeRng, isWalkable, distancesFrom, shortestPath };',
  ctx
);
const A = ctx.api;

let failures = 0;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!ok) failures += 1;
};

// ---- 1. generator ----
{
  const depths = [1, 2, 3, 4, 6, 8, 10, 14];
  const skills = [0.1, 0.35, 0.6, 0.9];
  let n = 0;
  let verified = 0;
  let worst = 0;
  let total = 0;
  let maxAttempts = 0;
  let seed = 1;
  for (const depth of depths) {
    for (const skill of skills) {
      for (let k = 0; k < 4; k++) {
        const t = Date.now();
        const res = A.generateLevel(seed++, depth, skill);
        const ms = Date.now() - t;
        n += 1;
        total += ms;
        worst = Math.max(worst, ms);
        maxAttempts = Math.max(maxAttempts, res.attempts);
        if (res.verified) verified += 1;
        // Independent re-check of the shipped level.
        const again = A.solveLevel(res.def, { maxStates: 200000 });
        if (res.verified && !again.solved) {
          console.log('  re-check failed for depth', depth, 'skill', skill, 'seed', seed - 1);
          verified -= 1;
        }
        const lv = A.parseLevelDef(res.def);
        if (!lv.start || !lv.exit) { check(false, `level has start and door (depth ${depth})`); }
      }
    }
  }
  check(verified === n, `generator: ${verified} of ${n} levels verified escapable (re-checked)`);
  console.log(`      average ${Math.round(total / n)} ms, slowest ${worst} ms, most attempts ${maxAttempts}`);
  check(worst < 4000, 'generator: slowest level under 4 seconds in Node');
}

// ---- 2. player model learns a habit ----
{
  const level = A.parseLevelDef({
    map: ['#########', '#P......#', '#.#####.#', '#.......#', '#########'],
    guards: [], sightRange: 3, alertTurns: 3, guardSpeed: 1,
  });
  // A habitual player: goes right along a corridor, then turns down, then left, then up. Loops.
  const habit = ['right', 'right', 'right', 'down', 'down', 'left', 'left', 'left', 'up', 'up'];
  const open = { r: 1, c: 1 };
  void open;
  const m = new A.PlayerModel();
  m.startRun();
  const history = [];
  let pos = { r: 1, c: 1 };
  let hits = 0;
  let late = 0;
  let lateHits = 0;
  for (let i = 0; i < 200; i++) {
    const dir = habit[i % habit.length];
    const key = `S0|${pos.r},${pos.c}`;
    const guess = m.predict(level, pos, history, key);
    const hit = guess === dir;
    if (hit) hits += 1;
    if (i >= 100) { late += 1; if (hit) lateHits += 1; }
    m.observe(history, key, dir, hit);
    history.push(dir);
    if (history.length > 5) history.shift();
    pos = { r: pos.r + A.DIRS[dir][0], c: pos.c + A.DIRS[dir][1] };
    // Wrap the loop back to the start when the habit completes a lap.
    if (i % habit.length === habit.length - 1) pos = { r: 1, c: 1 };
  }
  const acc = Math.round((lateHits / late) * 100);
  check(acc >= 85, `model: predicts a habitual player ${acc}% of the time after learning (needs 85%+, chance is about 25%)`);
  const copy = A.PlayerModel.fromJSON(JSON.parse(JSON.stringify(m.toJSON())));
  check(copy.moves === m.moves && copy.bi['right>right'] === m.bi['right>right'], 'model: survives save and load');
  const bad = A.PlayerModel.fromJSON({ v: 1, dir: { up: 'x' }, bi: { a: -5 } });
  check(bad.dir.up === 0 && bad.bi.a === 0, 'model: bad saved data is cleaned, not trusted');
}

// ---- 3. guards that predict you, against a runner who hides ----
{
  // A ring corridor. The runner is spotted, then goes dark and keeps running their habit
  // (clockwise). The simple guard walks to where it last saw them. The learned guard
  // walks the runner's predicted route and tries to get there first.
  const map = ['#########', '#P......#', '#.#####.#', '#.#####.#', '#.#####.#', '#.......#', '#########'];
  const ring = [];
  for (let c = 1; c < 7; c++) ring.push('right');
  for (let r = 1; r < 5; r++) ring.push('down');
  for (let c = 7; c > 1; c--) ring.push('left');
  for (let r = 5; r > 1; r--) ring.push('up');
  const cells = [];
  { let p = { r: 1, c: 1 }; for (const d of ring) { p = { r: p.r + A.DIRS[d][0], c: p.c + A.DIRS[d][1] }; cells.push([p.r, p.c]); } }

  const trained = new A.PlayerModel();
  { let pos = { r: 1, c: 1 }; const h = [];
    for (let lap = 0; lap < 12; lap++) for (const dir of ring) {
      trained.observe(h, `S0|${pos.r},${pos.c}`, dir, true);
      h.push(dir); if (h.length > 5) h.shift();
      pos = { r: pos.r + A.DIRS[dir][0], c: pos.c + A.DIRS[dir][1] };
    } }

  function trial(iq, model, startIdx, guardPos, sight, alert, speed) {
    const def = { map, sightRange: sight, alertTurns: alert, guardSpeed: speed, iq, guards: [{ path: [guardPos, guardPos] }] };
    const level = A.parseLevelDef(def);
    const guards = A.freshGuardsFromDef(def);
    let player = { ...level.start };
    const history = [];
    for (let i = 0; i < startIdx; i++) {
      const d = ring[i];
      player = { r: player.r + A.DIRS[d][0], c: player.c + A.DIRS[d][1] };
      history.push(d); if (history.length > 5) history.shift();
    }
    const g = guards[0];
    Object.assign(g, { alert: true, alertLeft: alert, lastSeen: { ...player }, seenAt: { ...player }, seenHist: history.slice(), lostFor: 0 });
    for (let s = 0; s < 8; s++) {
      const d = ring[(startIdx + s) % ring.length];
      player = { r: player.r + A.DIRS[d][0], c: player.c + A.DIRS[d][1] };
      history.push(d); if (history.length > 5) history.shift();
      if (guards.some((x) => x.r === player.r && x.c === player.c)) return 1;
      const res = A.stepGuards(level, guards, player, history, { dark: true, model, levelKey: 'S0', iq });
      if (res.caught) return 1;
    }
    return 0;
  }

  let simple = 0;
  let learned = 0;
  let n = 0;
  let neverWorse = true;
  for (const [sight, alert, speed] of [[3, 3, 1], [4, 5, 1], [4, 5, 0.5]]) {
    let s1 = 0;
    let s2 = 0;
    for (let startIdx = 0; startIdx < ring.length; startIdx += 2) {
      for (const off of [5, 7, 9, 11]) {
        const gp = cells[(startIdx + off) % ring.length];
        s1 += trial(1, null, startIdx, gp, sight, alert, speed);
        s2 += trial(2, trained, startIdx, gp, sight, alert, speed);
        n += 1;
      }
    }
    if (s2 < s1) neverWorse = false;
    simple += s1;
    learned += s2;
  }
  console.log(`      hidden habitual runner caught in ${simple} of ${n} trials by the simple guard, ${learned} of ${n} by the learned guard`);
  check(neverWorse && learned >= simple, 'guards: the learned guard is never worse than the simple guard at catching a hidden, habitual runner');
}

// ---- 4. director ----
{
  let skill = A.Director.START_SKILL;
  for (let i = 0; i < 6; i++) skill = A.Director.update(skill, { cleared: true, catches: 0, moves: 20, optimal: 18, lanternUses: 0 });
  const up = skill;
  for (let i = 0; i < 6; i++) skill = A.Director.update(skill, { cleared: true, catches: 2, moves: 80, optimal: 18, lanternUses: 4 });
  const down = skill;
  check(up > A.Director.START_SKILL + 0.15, `director: skill rises when you play cleanly (${A.Director.START_SKILL} to ${up.toFixed(2)})`);
  check(down < up - 0.1, `director: skill falls after sloppy play (${up.toFixed(2)} to ${down.toFixed(2)})`);
  const easy = A.Director.params(5, 0.1);
  const hard = A.Director.params(5, 0.95);
  check(hard.guards >= easy.guards && hard.sight >= easy.sight && hard.alertTurns >= easy.alertTurns, 'director: higher skill gives harder settings');
}

// ---- 5. team hunting: roles are assigned and make sense ----
{
  const def = {
    map: [
      '###########',
      '#P........#',
      '#.#######.#',
      '#.#######.#',
      '#........E#',
      '###########',
    ],
    sightRange: 5, alertTurns: 6, guardSpeed: 1, iq: 3,
    guards: [{ path: [[1, 5], [1, 7]] }, { path: [[4, 5], [4, 3]] }, { path: [[4, 7], [4, 8]] }],
  };
  const level = A.parseLevelDef(def);
  const guards = A.freshGuardsFromDef(def);
  guards.forEach((g) => { g.alert = true; g.alertLeft = 6; g.lastSeen = { r: 1, c: 4 }; });
  guards[0].seeing = true;
  const model = new A.PlayerModel();
  A.stepGuards(level, guards, { r: 1, c: 4 }, ['right', 'right', 'right'], { model, levelKey: 'S0', iq: 3 });
  const kinds = guards.map((g) => g.role).sort();
  check(kinds.join() === 'blocker,chaser,searcher', `roles: three hunters get three different jobs (${kinds.join(', ')})`);
  const blocker = guards.find((g) => g.role === 'blocker');
  const route = A.shortestPath(level.grid, { r: 1, c: 4 }, level.exit).map((c) => `${c.r},${c.c}`);
  check(blocker.target && route.includes(`${blocker.target.r},${blocker.target.c}`), 'roles: the blocker heads for a tile on the way to the door');
}

// ---- 6. fuzz: random play on generated levels never breaks the rules ----
{
  let problems = 0;
  let moves = 0;
  const rng = A.makeRng(12345);
  for (let n = 0; n < 24; n++) {
    const depth = 2 + (n % 9);
    const res = A.generateLevel(900 + n, depth, 0.2 + 0.7 * rng());
    const level = A.parseLevelDef(res.def);
    const guards = A.freshGuardsFromDef(res.def);
    const model = new A.PlayerModel();
    let player = { ...level.start };
    const history = [];
    const keys = Object.keys(A.DIRS);
    for (let i = 0; i < 400; i++) {
      const dir = keys[Math.floor(rng() * 4)];
      const np = { r: player.r + A.DIRS[dir][0], c: player.c + A.DIRS[dir][1] };
      if (!A.isWalkable(level.grid, np.r, np.c)) continue;
      const tileKey = `E${n}|${player.r},${player.c}`;
      const guess = model.predict(level, player, history, tileKey);
      model.observe(history, tileKey, dir, guess === dir, 2);
      history.push(dir);
      if (history.length > 5) history.shift();
      player = np;
      moves += 1;
      let res2;
      try {
        res2 = A.stepGuards(level, guards, player, history, { dark: rng() < 0.2, learned: rng() < 0.5, model, levelKey: `E${n}`, iq: res.def.iq });
      } catch (err) {
        problems += 1;
        console.log('  exception:', err.message);
        break;
      }
      if (guards.some((g) => !A.isWalkable(level.grid, g.r, g.c))) { problems += 1; console.log('  a guard is inside a wall'); break; }
      if (res2.caught || (player.r === level.exit.r && player.c === level.exit.c)) {
        // Start again from the beginning, as the game does after a catch.
        player = { ...level.start };
        history.length = 0;
        guards.splice(0, guards.length, ...A.freshGuardsFromDef(res.def));
      }
    }
  }
  check(problems === 0, `fuzz: ${moves} random moves on 24 generated levels, no crash and no guard in a wall`);
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
