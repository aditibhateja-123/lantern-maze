// Guard AI for Lantern Maze. Search, prediction and learning, no external service.
//
// Every guard (all levels):
// 1. Vision: a guard sees you along a straight, unblocked row or column within
//    its sight range, unless you are on a dark tile or your lantern is out.
// 2. Pathfinding: breadth-first search around walls, one step per turn.
// 3. Teamwork: the guard that spots you radios the others to your position.
// 4. Learning: once you escape by hiding in the dark twice, guards on later
//    levels check the dark tiles near where they lost you.
// 5. Pattern reading: with no data yet, the guard guesses your dominant
//    direction from your last moves and cuts you off two tiles ahead.
//
// Smarter guards (levels with def.iq of 2 or more, used by Endless AI mode):
// 6. A learned player model (PlayerModel below). Every move you make is recorded
//    as counts: which way you go after your last one or two moves, and which way
//    you go from each tile you have stood on before. The model turns those counts
//    into a probability for each direction, and the guard walks the most likely
//    route several steps into the future.
// 7. Interception: the guard picks the first tile on that predicted route that it
//    can reach no later than you, and goes there instead of following you.
// 8. Search by prediction: when it loses you (you hid or blew out the lantern), the
//    guard does not just wait where it last saw you. It walks your predicted route
//    from that spot, one step for every turn you have been out of sight.
//
// Coordinated guards (def.iq of 3):
// 9. Roles. When two or more guards hunt you, the nearest one is the chaser, the
//    second one is the blocker (it runs to a tile on your shortest way to the door),
//    and any others search the last place you were seen.
//
// Pure logic with no DOM, so the game and the level solver share it.

const DIRS = {
  up: [-1, 0],
  down: [1, 0],
  left: [0, -1],
  right: [0, 1],
};

const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };
const DIR_NAMES = ['up', 'down', 'left', 'right'];

function isWalkable(grid, r, c) {
  return r >= 0 && r < grid.length && c >= 0 && c < grid[0].length && grid[r][c] !== '#';
}

function sameCell(a, b) {
  return a.r === b.r && a.c === b.c;
}

// Returns the next cell on the shortest walkable path from `from` to `to`.
// Returns `from` if no path exists or it is already there.
function nextStep(grid, from, to) {
  if (sameCell(from, to)) return from;
  const key = (r, c) => r * 1000 + c;
  const prev = new Map();
  const queue = [from];
  prev.set(key(from.r, from.c), null);
  let found = false;

  for (let qi = 0; qi < queue.length && !found; qi++) {
    const cur = queue[qi];
    for (const [dr, dc] of Object.values(DIRS)) {
      const nr = cur.r + dr;
      const nc = cur.c + dc;
      const k = key(nr, nc);
      if (!isWalkable(grid, nr, nc) || prev.has(k)) continue;
      prev.set(k, cur);
      if (nr === to.r && nc === to.c) {
        found = true;
        break;
      }
      queue.push({ r: nr, c: nc });
    }
  }
  if (!found) return from;

  // Walk back from the target to the cell right after `from`.
  let step = { r: to.r, c: to.c };
  while (true) {
    const p = prev.get(key(step.r, step.c));
    if (sameCell(p, from)) return step;
    step = p;
  }
}

// Walking distance from `from` to every reachable cell: Map(cellKey -> steps).
function distancesFrom(grid, from) {
  const dist = new Map([[from.r * 1000 + from.c, 0]]);
  const queue = [from];
  for (let qi = 0; qi < queue.length; qi++) {
    const cur = queue[qi];
    const d = dist.get(cur.r * 1000 + cur.c);
    for (const [dr, dc] of Object.values(DIRS)) {
      const nr = cur.r + dr;
      const nc = cur.c + dc;
      const k = nr * 1000 + nc;
      if (!isWalkable(grid, nr, nc) || dist.has(k)) continue;
      dist.set(k, d + 1);
      queue.push({ r: nr, c: nc });
    }
  }
  return dist;
}

// Shortest walkable path from `from` to `to`, as cells after `from` (empty if none).
function shortestPath(grid, from, to) {
  if (sameCell(from, to)) return [];
  const prev = new Map([[from.r * 1000 + from.c, null]]);
  const queue = [from];
  let found = false;
  for (let qi = 0; qi < queue.length && !found; qi++) {
    const cur = queue[qi];
    for (const [dr, dc] of Object.values(DIRS)) {
      const nr = cur.r + dr;
      const nc = cur.c + dc;
      const k = nr * 1000 + nc;
      if (!isWalkable(grid, nr, nc) || prev.has(k)) continue;
      prev.set(k, cur);
      if (nr === to.r && nc === to.c) { found = true; break; }
      queue.push({ r: nr, c: nc });
    }
  }
  if (!found) return [];
  const path = [];
  let step = { r: to.r, c: to.c };
  while (!sameCell(step, from)) {
    path.push(step);
    step = prev.get(step.r * 1000 + step.c);
  }
  return path.reverse();
}

// Straight-line vision check, blocked by walls.
function hasLineOfSight(grid, a, b, range) {
  if (a.r !== b.r && a.c !== b.c) return false;
  const dist = Math.abs(a.r - b.r) + Math.abs(a.c - b.c);
  if (dist === 0 || dist > range) return false;

  const dr = Math.sign(b.r - a.r);
  const dc = Math.sign(b.c - a.c);
  let r = a.r + dr;
  let c = a.c + dc;
  while (r !== b.r || c !== b.c) {
    if (grid[r][c] === '#') return false;
    r += dr;
    c += dc;
  }
  return true;
}

// Most frequent direction in the recent history, or the last move if tied/empty.
function predictDirection(history, fallback) {
  if (history.length === 0) return fallback;
  const counts = {};
  for (const d of history) counts[d] = (counts[d] || 0) + 1;
  let best = fallback;
  let bestCount = 0;
  for (const d of Object.keys(counts)) {
    if (counts[d] > bestCount) {
      best = d;
      bestCount = counts[d];
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// PlayerModel: what the guards have learned about how you move.
// ---------------------------------------------------------------------------
class PlayerModel {
  constructor() {
    this.reset();
  }

  reset() {
    this.dir = { up: 0, down: 0, left: 0, right: 0 }; // all moves, by direction
    this.bi = {};   // "last>next" -> count (what you do after one move)
    this.tri = {};  // "before,last>next" -> count (what you do after two moves)
    this.tile = {}; // "levelKey|r,c" -> { up, down, left, right } (what you did from this tile)
    this.turns = { left: 0, right: 0, straight: 0, back: 0 };
    this.hide = { shadow: 0, lantern: 0 };
    this.moves = 0;
    this.hits = 0;     // guard predictions that matched your move
    this.total = 0;    // moves the guards tried to predict
    this.runHits = 0;  // the same, for the current run only
    this.runTotal = 0;
    this.chance = 0;     // what blind guessing would have scored: the sum of 1 / (open directions)
    this.runChance = 0;
    this.runs = 0;
  }

  startRun() {
    this.runHits = 0;
    this.runTotal = 0;
    this.runChance = 0;
    this.runs += 1;
  }

  // Enough data for guards to rely on it instead of the simple 5-move guess.
  confident() {
    return this.moves >= 12;
  }

  // Probability weight for each direction, from the three kinds of memory.
  weights(history, tileKey) {
    const w = {};
    const last = history[history.length - 1];
    const before = history[history.length - 2];
    const tri = before && last ? DIR_NAMES.map((d) => this.tri[`${before},${last}>${d}`] || 0) : null;
    const bi = last ? DIR_NAMES.map((d) => this.bi[`${last}>${d}`] || 0) : null;
    const tile = tileKey && this.tile[tileKey] ? DIR_NAMES.map((d) => this.tile[tileKey][d] || 0) : null;
    const sum = (a) => (a ? a.reduce((x, y) => x + y, 0) : 0);
    const triSum = sum(tri);
    const biSum = sum(bi);
    const tileSum = sum(tile);
    const all = Math.max(1, this.moves);

    DIR_NAMES.forEach((d, i) => {
      let x = 0.4;                                  // never rule a direction out
      x += (this.dir[d] / all) * 0.8;               // overall habit
      if (biSum) x += (bi[i] / biSum) * 2;          // habit after your last move
      if (triSum) x += (tri[i] / triSum) * 3;       // habit after your last two moves
      if (tileSum) x += (tile[i] / tileSum) * 4;    // what you did from this very tile before
      w[d] = x;
    });
    return w;
  }

  // The direction you are most likely to take next, among the ways that are open.
  predict(level, from, history, tileKey) {
    const w = this.weights(history, tileKey);
    const last = history[history.length - 1];
    let best = null;
    let bestW = -1;
    for (const d of DIR_NAMES) {
      const [dr, dc] = DIRS[d];
      if (!isWalkable(level.grid, from.r + dr, from.c + dc)) continue;
      let x = w[d];
      if (last && OPPOSITE[last] === d) x *= 0.4;  // people rarely turn straight back
      if (x > bestW) {
        bestW = x;
        best = d;
      }
    }
    return best;
  }

  // The route you are most likely to walk: the next `steps` tiles.
  predictPath(level, from, history, steps, levelKey) {
    const path = [];
    const hist = history.slice();
    let cur = { r: from.r, c: from.c };
    for (let i = 0; i < steps; i++) {
      const d = this.predict(level, cur, hist, levelKey ? `${levelKey}|${cur.r},${cur.c}` : null);
      if (!d) break;
      cur = { r: cur.r + DIRS[d][0], c: cur.c + DIRS[d][1] };
      hist.push(d);
      path.push(cur);
    }
    return path;
  }

  // Record one real move. `hit` says whether the guards had predicted it, and
  // `open` is how many directions were open to you (so blind guessing can be scored fairly).
  observe(history, tileKey, dir, hit, open) {
    const last = history[history.length - 1];
    const before = history[history.length - 2];
    this.dir[dir] += 1;
    this.moves += 1;
    if (last) {
      const k = `${last}>${dir}`;
      this.bi[k] = (this.bi[k] || 0) + 1;
      if (dir === last) this.turns.straight += 1;
      else if (dir === OPPOSITE[last]) this.turns.back += 1;
      else {
        const [lr, lc] = DIRS[last];
        const [dr, dc] = DIRS[dir];
        // Cross product of heading and new heading: positive is a right turn on screen.
        const cross = lr * dc - lc * dr;
        this.turns[cross > 0 ? 'right' : 'left'] += 1;
      }
    }
    if (before && last) {
      const k = `${before},${last}>${dir}`;
      this.tri[k] = (this.tri[k] || 0) + 1;
    }
    if (tileKey) {
      const t = this.tile[tileKey] || (this.tile[tileKey] = { up: 0, down: 0, left: 0, right: 0 });
      t[dir] += 1;
    }
    this.total += 1;
    this.runTotal += 1;
    if (open > 0) {
      this.chance += 1 / open;
      this.runChance += 1 / open;
    }
    if (hit) {
      this.hits += 1;
      this.runHits += 1;
    }
  }

  // Share of your moves the guards predicted, 0 to 100.
  accuracy(runOnly) {
    const t = runOnly ? this.runTotal : this.total;
    return t ? Math.round(((runOnly ? this.runHits : this.hits) / t) * 100) : 0;
  }

  // What a guard that only guessed among the open directions would have scored, 0 to 100.
  chanceAccuracy(runOnly) {
    const t = runOnly ? this.runTotal : this.total;
    return t ? Math.round(((runOnly ? this.runChance : this.chance) / t) * 100) : 0;
  }

  // Plain-language summary for the AI report screen.
  style() {
    const dirTotal = Math.max(1, this.moves);
    let fav = 'up';
    DIR_NAMES.forEach((d) => { if (this.dir[d] > this.dir[fav]) fav = d; });
    const turnTotal = this.turns.left + this.turns.right;
    const moveTotal = Math.max(1, this.turns.left + this.turns.right + this.turns.straight + this.turns.back);
    return {
      favourite: fav,
      favouritePct: Math.round((this.dir[fav] / dirTotal) * 100),
      turnBias: turnTotal >= 4 ? (this.turns.right >= this.turns.left ? 'right' : 'left') : null,
      turnBiasPct: turnTotal ? Math.round((Math.max(this.turns.left, this.turns.right) / turnTotal) * 100) : 0,
      straightPct: Math.round((this.turns.straight / moveTotal) * 100),
      backPct: Math.round((this.turns.back / moveTotal) * 100),
      hide: this.hide,
      moves: this.moves,
      runs: this.runs,
    };
  }

  // Story-level tiles are the same every time, so those are worth keeping.
  toJSON() {
    const keep = {};
    Object.keys(this.tile).forEach((k) => { if (k.charAt(0) === 'S') keep[k] = this.tile[k]; });
    return {
      v: 1, dir: this.dir, bi: this.bi, tri: this.tri, tile: keep, turns: this.turns,
      hide: this.hide, moves: this.moves, hits: this.hits, total: this.total, chance: this.chance, runs: this.runs,
    };
  }

  static fromJSON(data) {
    const m = new PlayerModel();
    if (!data || data.v !== 1) return m;
    const num = (x) => (Number.isFinite(x) && x >= 0 ? x : 0);
    DIR_NAMES.forEach((d) => { m.dir[d] = num(data.dir && data.dir[d]); });
    ['left', 'right', 'straight', 'back'].forEach((k) => { m.turns[k] = num(data.turns && data.turns[k]); });
    m.hide.shadow = num(data.hide && data.hide.shadow);
    m.hide.lantern = num(data.hide && data.hide.lantern);
    ['bi', 'tri'].forEach((name) => {
      const src = data[name] || {};
      Object.keys(src).slice(0, 200).forEach((k) => { m[name][k] = num(src[k]); });
    });
    Object.keys(data.tile || {}).slice(0, 400).forEach((k) => {
      const t = data.tile[k];
      m.tile[k] = {};
      DIR_NAMES.forEach((d) => { m.tile[k][d] = num(t && t[d]); });
    });
    m.moves = num(data.moves);
    m.hits = num(data.hits);
    m.total = num(data.total);
    m.chance = Math.min(num(data.chance), m.total);
    m.runs = num(data.runs);
    return m;
  }
}

// ---------------------------------------------------------------------------
// One guard turn
// ---------------------------------------------------------------------------

// One guard turn, run after each player move. Mutates `guards`.
// `level` needs { def, grid, shadows } (and { exit } for coordinated guards).
// `opts.dark`: the player's lantern is blown out, so no guard can see them.
// `opts.learned`: the guards have learned the player hides in the dark, so
//   when a search reaches the last-seen spot they go and check nearby dark tiles.
// `opts.model`: a PlayerModel, used by guards with iq 2 or more.
// `opts.levelKey`: names the level for the model's per-tile memory.
// `opts.iq`: overrides level.def.iq (1 simple, 2 predictive, 3 coordinated).
// Returns { caught, spotted, called, slipped }:
//   spotted = a guard newly saw the player; called = it radioed the others;
//   slipped = the player broke a chase by hiding (dark tile or lantern out).
function stepGuards(level, guards, player, history, opts) {
  const def = level.def;
  const dark = !!(opts && opts.dark);
  const learned = !!(opts && opts.learned);
  const model = (opts && opts.model) || null;
  const levelKey = (opts && opts.levelKey) || null;
  const iq = (opts && opts.iq) || def.iq || 1;
  const predicted = predictDirection(history, history[history.length - 1] || 'down');
  const hidden = dark || level.shadows.has(player.r * 1000 + player.c);
  const wasSeen = guards.some((g) => g.seeing);
  let spotted = false;
  let called = false;

  // Guards that rely on the player model (iq 2+) and have enough data.
  const useModel = iq >= 2 && model && model.confident();
  const predictedPath = useModel && wasSeen && !hidden
    ? model.predictPath(level, player, history, 4, levelKey)
    : null;

  // Coordinated hunting (iq 3): give each hunter a job while someone can see you.
  const roles = iq >= 3 && wasSeen ? assignRoles(level, guards, hidden ? null : player) : null;

  for (const g of guards) {
    g.called = false;
    g.energy += def.guardSpeed;
    if (g.energy < 1) continue;
    g.energy -= 1;

    let goal;
    g.role = null;
    if (g.alert) {
      // (g.role is set below when the hunters have been given jobs)
      const seeing = !hidden && hasLineOfSight(level.grid, g, player, def.sightRange);
      const role = roles ? roles.get(g) : null;
      g.role = role ? role.kind : null;
      if (role && role.kind === 'blocker' && role.goal) {
        goal = role.goal;
      } else if (seeing) {
        goal = chaseGoal(level, g, player, predicted, predictedPath);
      } else {
        // Search the last-seen spot. A guard that has learned checks dark tiles next.
        if (learned && g.lastSeen && sameCell(g, g.lastSeen)) {
          const next = nearestUncheckedShadow(level, g, g.lastSeen);
          if (next) {
            g.checked.push(next.r * 1000 + next.c);
            g.lastSeen = next;
          }
        }
        goal = g.lastSeen || player;
        if (useModel && g.seenAt && g.seenHist && !(learned && g.checked.length)) {
          // Where would you be by now? Walk your habits forward from where you were seen,
          // then head for the first tile on that route the guard can reach before you.
          const moved = Math.min(g.lostFor || 0, 8) + 1;      // moves you have made since you were seen
          const route = model.predictPath(level, g.seenAt, g.seenHist, moved + 5, levelKey);
          if (route.length) {
            const here = route[Math.min(moved, route.length) - 1];
            goal = interceptTile(level, g, route.slice(moved)) || here;
          }
        }
      }
    } else {
      // Patrol between waypoints.
      if (sameCell(g, { r: g.path[g.wp][0], c: g.path[g.wp][1] })) {
        g.wp = (g.wp + 1) % g.path.length;
      }
      goal = { r: g.path[g.wp][0], c: g.path[g.wp][1] };
    }
    g.target = { r: goal.r, c: goal.c }; // shown to the player in smart-guard levels
    const step = nextStep(level.grid, g, goal);
    g.r = step.r;
    g.c = step.c;

    if (sameCell(g, player)) return { caught: true, spotted, called, slipped: false };
  }

  // Vision after moving.
  for (const g of guards) {
    const seesPlayer = !hidden && hasLineOfSight(level.grid, g, player, def.sightRange);
    g.seeing = seesPlayer;
    if (seesPlayer) {
      if (!g.alert) spotted = true;
      g.alert = true;
      g.alertLeft = def.alertTurns + (learned ? 2 : 0);
      g.lastSeen = { r: player.r, c: player.c };
      g.seenAt = { r: player.r, c: player.c };
      g.seenHist = history.slice();
      g.lostFor = 0;
      g.checked = [];
    } else if (g.alert) {
      g.alertLeft -= 1;
      g.lostFor = (g.lostFor || 0) + 1;
      if (g.alertLeft <= 0) {
        g.alert = false;
        g.lastSeen = null;
        g.seenAt = null;
        g.seenHist = null;
        g.checked = [];
        g.role = null;
      }
    }
  }

  // Teamwork: a guard that spots the player radios every guard that can't see them.
  if (spotted) {
    for (const g of guards) {
      if (g.seeing) continue;
      g.alert = true;
      g.alertLeft = def.alertTurns + (learned ? 2 : 0);
      g.lastSeen = { r: player.r, c: player.c };
      g.seenAt = { r: player.r, c: player.c };
      g.seenHist = history.slice();
      g.lostFor = 0;
      g.checked = [];
      g.called = true;
      called = true;
    }
  }

  const slipped = wasSeen && hidden && !guards.some((g) => g.seeing);
  return { caught: false, spotted, called, slipped };
}

// Where a guard that can see you heads. With a learned model it picks the first
// tile on your predicted route that it can reach no later than you. Without one
// it cuts you off two tiles ahead in your most common recent direction.
function chaseGoal(level, g, player, predicted, predictedPath) {
  if (predictedPath && predictedPath.length) {
    const hit = interceptTile(level, g, predictedPath);
    if (hit) return hit;
  }
  const ahead = projectAhead(level.grid, player, predicted, 2);
  return isWalkable(level.grid, ahead.r, ahead.c) ? ahead : player;
}

// The first tile on a predicted route (tile 0 is your very next step) that the guard
// can reach no later than you. If it cannot beat you to any of them, it takes the
// closest one as long as it would only be about two turns late. Otherwise null.
function interceptTile(level, g, route) {
  if (!route.length) return null;
  const dist = distancesFrom(level.grid, g);
  const speed = Math.max(0.5, level.def.guardSpeed);
  let bestLate = null;
  let bestMargin = Infinity;
  for (let i = 0; i < route.length; i++) {
    const cell = route[i];
    const d = dist.get(cell.r * 1000 + cell.c);
    if (d === undefined) continue;
    const margin = d / speed - (i + 1);   // turns the guard needs minus turns you need; <= 0 means it is there first
    if (margin <= 0) return cell;
    if (margin < bestMargin) {
      bestMargin = margin;
      bestLate = cell;
    }
  }
  return bestLate && bestMargin <= 2 ? bestLate : null;
}

// Coordinated hunting. The nearest hunter chases, the second blocks the way to the
// door, the rest search. Returns Map(guard -> { kind, goal? }), or null if fewer than
// two guards are hunting. `seenAt` is where the player is if a guard can see them.
function assignRoles(level, guards, seenAt) {
  const hunters = guards.filter((g) => g.alert);
  if (hunters.length < 2) return null;
  const ref = seenAt || hunters.map((g) => g.lastSeen).find(Boolean);
  if (!ref || !level.exit) return null;

  const fromPlayer = distancesFrom(level.grid, ref);
  hunters.sort((a, b) => (fromPlayer.get(a.r * 1000 + a.c) ?? 99) - (fromPlayer.get(b.r * 1000 + b.c) ?? 99));
  const roles = new Map();
  hunters.forEach((g, i) => roles.set(g, { kind: i === 0 ? 'chaser' : i === 1 ? 'blocker' : 'searcher' }));

  // The blocker runs to the deepest tile on your way to the door that it can reach first.
  const route = shortestPath(level.grid, ref, level.exit);
  const blocker = hunters[1];
  const dist = distancesFrom(level.grid, blocker);
  const speed = Math.max(0.5, level.def.guardSpeed);
  for (let i = Math.min(route.length - 1, 5); i >= 1; i--) {
    const d = dist.get(route[i].r * 1000 + route[i].c);
    if (d !== undefined && d / speed <= i + 1) {
      roles.get(blocker).goal = route[i];
      break;
    }
  }
  return roles;
}

// Closest dark tile (to the guard) within 4 steps of where the player was last
// seen, that this guard has not checked yet during the current search.
function nearestUncheckedShadow(level, g, around) {
  let best = null;
  let bestDist = Infinity;
  for (const key of level.shadows) {
    const r = Math.floor(key / 1000);
    const c = key % 1000;
    if (g.checked.includes(key)) continue;
    if (Math.abs(r - around.r) + Math.abs(c - around.c) > 4) continue;
    const d = Math.abs(r - g.r) + Math.abs(c - g.c);
    if (d < bestDist) {
      best = { r, c };
      bestDist = d;
    }
  }
  return best;
}

// The tile `steps` ahead of `from` in `dir`, stopping at walls.
function projectAhead(grid, from, dir, steps) {
  const [dr, dc] = DIRS[dir] || [0, 0];
  let cur = { r: from.r, c: from.c };
  for (let i = 0; i < steps; i++) {
    const nr = cur.r + dr;
    const nc = cur.c + dc;
    if (!isWalkable(grid, nr, nc)) break;
    cur = { r: nr, c: nc };
  }
  return cur;
}
