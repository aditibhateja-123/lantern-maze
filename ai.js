// Guard AI for Lantern Maze. Rule-based search, no external service.
//
// 1. Vision: a guard sees you along a straight, unblocked row or column within
//    its sight range, unless you are on a dark tile or your lantern is out.
// 2. Pattern reading: the guard looks at your last moves and guesses your
//    dominant direction.
// 3. Interception: while hunting, the guard heads for the tile two steps ahead
//    of you in that direction (cutting you off), not for your current tile.
// 4. Pathfinding: breadth-first search around walls, one step per turn.
// 5. Teamwork: the guard that spots you radios the others to your position.
// 6. Learning: once you escape by hiding in the dark twice, guards on later
//    levels check the dark tiles near where they lost you.

const DIRS = {
  up: [-1, 0],
  down: [1, 0],
  left: [0, -1],
  right: [0, 1],
};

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

// One guard turn, run after each player move. Mutates `guards`.
// `level` needs { def, grid, shadows }.
// `opts.dark`: the player's lantern is blown out, so no guard can see them.
// `opts.learned`: the guards have learned the player hides in the dark, so
//   when a search reaches the last-seen spot they go and check nearby dark tiles.
// Returns { caught, spotted, called, slipped }:
//   spotted = a guard newly saw the player; called = it radioed the others;
//   slipped = the player broke a chase by hiding (dark tile or lantern out).
// Pure logic with no DOM, so the game and the level solver share it.
function stepGuards(level, guards, player, history, opts) {
  const def = level.def;
  const dark = !!(opts && opts.dark);
  const learned = !!(opts && opts.learned);
  const predicted = predictDirection(history, history[history.length - 1] || 'down');
  const hidden = dark || level.shadows.has(player.r * 1000 + player.c);
  const wasSeen = guards.some((g) => g.seeing);
  let spotted = false;
  let called = false;

  for (const g of guards) {
    g.called = false;
    g.energy += def.guardSpeed;
    if (g.energy < 1) continue;
    g.energy -= 1;

    let goal;
    if (g.alert) {
      const seeing = !hidden && hasLineOfSight(level.grid, g, player, def.sightRange);
      if (seeing) {
        // Chase: cut the player off 2 tiles ahead of where they are heading.
        const ahead = projectAhead(level.grid, player, predicted, 2);
        goal = isWalkable(level.grid, ahead.r, ahead.c) ? ahead : player;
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
      }
    } else {
      // Patrol between waypoints.
      if (sameCell(g, { r: g.path[g.wp][0], c: g.path[g.wp][1] })) {
        g.wp = (g.wp + 1) % g.path.length;
      }
      goal = { r: g.path[g.wp][0], c: g.path[g.wp][1] };
    }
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
      g.checked = [];
    } else if (g.alert) {
      g.alertLeft -= 1;
      if (g.alertLeft <= 0) {
        g.alert = false;
        g.lastSeen = null;
        g.checked = [];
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
      g.checked = [];
      g.called = true;
      called = true;
    }
  }

  const slipped = wasSeen && hidden && !guards.some((g) => g.seeing);
  return { caught: false, spotted, called, slipped };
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
