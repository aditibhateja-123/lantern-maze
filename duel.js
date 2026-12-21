// Lantern Maze: 2-player Duel (Human vs Human on one device).
// One player is the Runner (the lantern), the other is the Guard. They take turns, one step each.
// Round 2 swaps the roles. Plain JS, reuses the maze maps from levels.js and the helpers in ai.js / solver.js.
(function () {
  'use strict';

  const MAX_MOVES = 25;       // the runner has this many steps to reach the door
  const ESCAPE_POINTS = 50;
  const COIN_POINTS = 10;
  const CATCH_POINTS = 80;
  const EYE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>';
  const KEYMAP = {
    ArrowUp: 'up', w: 'up', W: 'up',
    ArrowDown: 'down', s: 'down', S: 'down',
    ArrowLeft: 'left', a: 'left', A: 'left',
    ArrowRight: 'right', d: 'right', D: 'right',
  };

  const $ = (s) => document.querySelector(s);
  const ui = {
    title: $('#screen-title'),
    screen: $('#screen-duel'),
    frame: $('#duel-frame'),
    board: $('#duel-board'),
    actors: $('#duel-actors'),
    sub: $('#duel-sub'),
    turn: $('#duel-turn'),
    moves: $('#duel-moves'),
    score: $('#duel-score'),
    message: $('#duel-message'),
    overlay: $('#duel-overlay'),
    oTitle: $('#duel-overlay-title'),
    oBody: $('#duel-overlay-body'),
    oActions: $('#duel-overlay-actions'),
    dpad: document.querySelectorAll('[data-duel-dir]'),
    menu: $('#duel-menu'),
    open: $('#start-duel'),
  };
  if (!ui.screen || !ui.open) return;

  let g = null;           // the current round
  let match = null;       // scores across both rounds
  let runnerEl = null;
  let guardEl = null;

  const keyOf = (r, c) => r * 1000 + c;
  const who = (role) => (match.roles[role] === 1 ? 'Player 1' : 'Player 2');

  function say(text, tone) {
    ui.message.textContent = text;
    ui.message.dataset.tone = tone || '';
  }

  function overlay(title, body, actions) {
    ui.oTitle.textContent = title;
    ui.oBody.textContent = body;
    ui.oActions.replaceChildren();
    actions.forEach((a, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn ' + (a.primary ? 'primary' : 'ghost');
      b.textContent = a.label;
      b.addEventListener('click', a.run);
      ui.oActions.appendChild(b);
      if (i === 0) setTimeout(() => b.focus({ preventScroll: true }), 0);
    });
    ui.overlay.hidden = false;
  }
  const closeOverlay = () => { ui.overlay.hidden = true; };

  // ---------- match flow ----------
  function startMatch() {
    match = { round: 1, roles: { runner: 1, guard: 2 }, total: { 1: 0, 2: 0 } };
    ui.title.hidden = true;
    ui.screen.hidden = false;
    startRound();
  }

  function startRound() {
    const def = LEVELS[1]; // Night Patrol: a maze with loops and hiding spots
    const p = parseLevelDef(def);
    g = {
      grid: p.grid, rows: p.rows, cols: p.cols, exit: p.exit, shadows: p.shadows,
      coinsLeft: new Set(p.coins), collected: 0,
      runner: { r: p.start.r, c: p.start.c },
      guard: { r: def.guards[0].path[0][0], c: def.guards[0].path[0][1] },
      moves: 0, turn: 'runner', over: false,
    };
    ui.frame.style.setProperty('--cols', g.cols);
    ui.frame.style.setProperty('--rows', g.rows);
    buildBoard();
    buildActors();
    render();
    say('', '');
    overlay(
      `Round ${match.round} of 2`,
      `${who('runner')} is the Runner (the lantern): reach the glowing door in ${MAX_MOVES} steps and grab coins.\n` +
      `${who('guard')} is the Guard (the eye): catch the Runner by stepping onto them.\n` +
      'You take turns, one step each. The Runner is safe on dark stripes. Use the arrows or WASD, or the buttons.',
      [{ label: 'Go', primary: true, run: () => { closeOverlay(); announceTurn(); } }]
    );
  }

  function announceTurn() {
    say(`${who(g.turn)} (${g.turn === 'runner' ? 'Runner' : 'Guard'}): your move.`, g.turn === 'runner' ? 'good' : 'bad');
    render();
  }

  // ---------- moves ----------
  function step(dir) {
    if (!g || g.over || !ui.overlay.hidden) return;
    const [dr, dc] = DIRS[dir];
    const actor = g.turn === 'runner' ? g.runner : g.guard;
    const nr = actor.r + dr;
    const nc = actor.c + dc;
    if (!isWalkable(g.grid, nr, nc)) {
      nudge(g.turn === 'runner' ? runnerEl : guardEl, dir);
      say('A wall is in the way. Try another direction.', 'warn');
      return;
    }
    if (g.turn === 'runner' && nr === g.guard.r && nc === g.guard.c && g.shadows.has(keyOf(nr, nc))) {
      say('The Guard is standing there. Pick another way.', 'warn');
      nudge(runnerEl, dir);
      return;
    }
    if (g.turn === 'runner') runnerStep(nr, nc);
    else guardStep(nr, nc);
  }

  function runnerStep(nr, nc) {
    g.runner = { r: nr, c: nc };
    g.moves += 1;
    const k = keyOf(nr, nc);
    if (g.coinsLeft.delete(k)) {
      g.collected += 1;
      say('Coin!', 'good');
    }
    if (nr === g.guard.r && nc === g.guard.c && !g.shadows.has(k)) return finish('caught', 'The Runner walked into the Guard!');
    if (nr === g.exit.r && nc === g.exit.c) return finish('escaped', 'The Runner reached the door!');
    if (g.moves >= MAX_MOVES) return finish('timeout', "Time's up. The Runner ran out of steps.");
    g.turn = 'guard';
    announceTurn();
  }

  function guardStep(nr, nc) {
    if (nr === g.runner.r && nc === g.runner.c && g.shadows.has(keyOf(nr, nc))) {
      say("The Runner is hiding in the dark. You can't catch them there!", 'warn');
      nudge(guardEl, 'up');
      return; // the guard keeps the turn so the move is not wasted
    }
    g.guard = { r: nr, c: nc };
    if (nr === g.runner.r && nc === g.runner.c) return finish('caught', 'The Guard caught the Runner!');
    g.turn = 'runner';
    announceTurn();
  }

  function finish(result, text) {
    g.over = true;
    render();
    const movesLeft = MAX_MOVES - g.moves;
    const runnerPts = g.collected * COIN_POINTS + (result === 'escaped' ? ESCAPE_POINTS + movesLeft * 2 : 0);
    const guardPts = result === 'escaped' ? 0 : CATCH_POINTS;
    match.total[match.roles.runner] += runnerPts;
    match.total[match.roles.guard] += guardPts;
    const line = `${text}\n${who('runner')} (Runner): ${runnerPts} points. ${who('guard')} (Guard): ${guardPts} points.\n` +
      `Total so far: Player 1 ${match.total[1]}, Player 2 ${match.total[2]}.`;
    renderStats();
    if (match.round === 1) {
      const [a, b] = [match.roles.runner, match.roles.guard];
      overlay('Round 1 over', `${line}\nNext round the roles swap: Player ${b} is the Runner, Player ${a} is the Guard.`, [
        { label: 'Start round 2', primary: true, run: () => { match.round = 2; match.roles = { runner: b, guard: a }; startRound(); } },
      ]);
    } else {
      const t1 = match.total[1];
      const t2 = match.total[2];
      const head = t1 === t2 ? "It's a draw!" : `Player ${t1 > t2 ? 1 : 2} wins!`;
      overlay(head, `${line}`, [
        { label: 'Play again', primary: true, run: startMatch },
        { label: 'Menu', run: backToTitle },
      ]);
    }
  }

  function backToTitle() {
    closeOverlay();
    g = null;
    ui.screen.hidden = true;
    ui.title.hidden = false;
  }

  // ---------- drawing ----------
  function buildBoard() {
    const frag = document.createDocumentFragment();
    for (let r = 0; r < g.rows; r++) {
      for (let c = 0; c < g.cols; c++) {
        const cell = document.createElement('div');
        cell.className = 'tile';
        cell.setAttribute('role', 'gridcell');
        cell.dataset.key = keyOf(r, c);
        if (g.grid[r][c] === '#') {
          cell.classList.add('wall');
        } else {
          cell.classList.add('floor');
          if (g.shadows.has(keyOf(r, c))) { cell.classList.add('shadow'); cell.setAttribute('aria-label', 'Hiding spot'); }
          if (r === g.exit.r && c === g.exit.c) { cell.classList.add('exit'); cell.setAttribute('aria-label', 'Door'); }
        }
        frag.appendChild(cell);
      }
    }
    ui.board.replaceChildren(frag);
  }

  function buildActors() {
    ui.actors.replaceChildren();
    runnerEl = document.createElement('div');
    runnerEl.className = 'actor player';
    runnerEl.setAttribute('role', 'img');
    runnerEl.setAttribute('aria-label', 'Runner');
    runnerEl.innerHTML = '<div class="lamp"></div>';
    guardEl = document.createElement('div');
    guardEl.className = 'actor guard';
    guardEl.dataset.mood = 'patrol';
    guardEl.setAttribute('role', 'img');
    guardEl.setAttribute('aria-label', 'Guard');
    guardEl.innerHTML = `<div class="guard-body">${EYE_SVG}</div><span class="bubble" aria-hidden="true"></span>`;
    ui.actors.append(runnerEl, guardEl);
  }

  function place(el, r, c) {
    el.style.setProperty('--r', r);
    el.style.setProperty('--c', c);
  }

  function nudge(el, dir) {
    el.dataset.bump = '';
    void el.offsetWidth;
    el.dataset.bump = dir;
  }

  function renderStats() {
    ui.sub.textContent = `Round ${match.round} of 2`;
    ui.turn.textContent = g && !g.over ? `${who(g.turn).replace('Player ', 'P')} ${g.turn === 'runner' ? 'Runner' : 'Guard'}` : '-';
    ui.moves.textContent = g ? String(Math.max(0, MAX_MOVES - g.moves)) : '-';
    ui.score.textContent = `${match.total[1]} : ${match.total[2]}`;
  }

  function render() {
    // coins and hiding spots, redrawn each turn
    ui.board.querySelectorAll('.tile.floor').forEach((cell) => {
      cell.classList.toggle('coin', g.coinsLeft.has(Number(cell.dataset.key)));
    });
    place(runnerEl, g.runner.r, g.runner.c);
    place(guardEl, g.guard.r, g.guard.c);
    runnerEl.classList.toggle('hidden', g.shadows.has(keyOf(g.runner.r, g.runner.c)));
    renderStats();
  }

  // ---------- input ----------
  ui.open.addEventListener('click', startMatch);
  ui.menu.addEventListener('click', backToTitle);
  ui.dpad.forEach((b) => {
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); step(b.dataset.duelDir); });
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); step(b.dataset.duelDir); } });
  });
  document.addEventListener('keydown', (e) => {
    if (ui.screen.hidden || !ui.overlay.hidden || !KEYMAP[e.key]) return;
    e.preventDefault();
    step(KEYMAP[e.key]);
  });
  // Swipe on the board.
  let sx = 0;
  let sy = 0;
  ui.frame.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  ui.frame.addEventListener('touchend', (e) => {
    const dx = e.changedTouches[0].clientX - sx;
    const dy = e.changedTouches[0].clientY - sy;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
    step(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
  }, { passive: true });
})();
