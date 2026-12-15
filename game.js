// Lantern Maze: turn-based stealth puzzle. Plain JS + DOM, no dependencies.
(function () {
  'use strict';

  const BEST_KEY = 'lanternmaze_best';
  const SOUND_KEY = 'lanternmaze_sound';
  const MAX_LIVES = 3;
  const COIN_POINTS = 10;
  const CLEAR_BONUS = 100;
  const CLEAN_BONUS = 50; // no lives lost on a level
  const SWIPE_MIN = 24;
  const HISTORY_LEN = 5;
  const DARK_STEPS = 5;     // steps per level with the lantern blown out
  const LIGHT_R2 = 6;       // lantern lights tiles within ~2.5 tiles (squared distance)
  const DARK_R2 = 2;        // lantern out: only the tiles touching you
  const HIDES_TO_LEARN = 2; // escapes by hiding before the guards learn the trick

  const $ = (sel) => document.querySelector(sel);
  const ui = {
    title: $('#screen-title'),
    game: $('#screen-game'),
    frame: $('#frame'),
    board: $('#board'),
    actors: $('#actors'),
    levelName: $('#level-name'),
    levelCount: $('#level-count'),
    lives: $('#lives'),
    coins: $('#coins'),
    score: $('#score'),
    message: $('#message'),
    best: $('#best'),
    sound: $('#sound'),
    overlay: $('#overlay'),
    overlayStars: $('#overlay-stars'),
    overlayTitle: $('#overlay-title'),
    overlayBody: $('#overlay-body'),
    overlayGoals: $('#overlay-goals'),
    overlayForm: $('#overlay-form'),
    playerName: $('#player-name'),
    changeName: $('#change-name'),
    feedback: $('#give-feedback'),
    overlayActions: $('#overlay-actions'),
    start: $('#start'),
    restart: $('#restart-level'),
    lantern: $('#lantern'),
    menu: $('#menu'),
    dpad: document.querySelectorAll('[data-dir]'),
  };

  // Icons, drawn as inline SVG (no emoji or Unicode glyphs).
  const EYE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>';
  const LANTERN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6M8 6h8l1 3H7l1-3zM7 9h10l-1.5 9h-7L7 9z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 12v3" stroke="currentColor" stroke-width="2"/></svg>';
  const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6 6.6.8-4.9 4.5 1.3 6.5L12 17.1 6.1 20.3l1.3-6.5L2.5 9.3l6.6-.8z" fill="currentColor"/></svg>';
  const SOUND_ON_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  const SOUND_OFF_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16.5 9.5l5 5m0-5l-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

  let run = null; // { levelIndex, lives, score, stars, phase }
  let lv = null;  // current level state
  const actorEls = { player: null, guards: [] };

  // ---------- sound (synthesized, no files) ----------
  const sfx = (() => {
    let ctx = null;
    let muted = localStorage.getItem(SOUND_KEY) === 'off';
    function audio() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
      }
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    }
    function tone(freq, dur, type, vol, delay, slideTo) {
      if (muted) return;
      const c = audio();
      if (!c) return;
      const t = c.currentTime + (delay || 0);
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(vol || 0.06, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain).connect(c.destination);
      osc.start(t);
      osc.stop(t + dur + 0.03);
    }
    return {
      unlock() { if (!muted) audio(); },
      step() { tone(240, 0.07, 'triangle', 0.035); },
      bump() { tone(110, 0.09, 'square', 0.025); },
      coin() { tone(988, 0.08, 'triangle', 0.07); tone(1480, 0.14, 'triangle', 0.07, 0.07); },
      spotted() { tone(520, 0.1, 'sawtooth', 0.045); tone(780, 0.16, 'sawtooth', 0.045, 0.09); },
      caught() { tone(320, 0.5, 'sawtooth', 0.06, 0, 70); },
      clear() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.2, 'triangle', 0.06, i * 0.09)); },
      star(i) { tone(784 + i * 196, 0.18, 'triangle', 0.07); },
      out() { tone(520, 0.3, 'sine', 0.05, 0, 120); },
      light() { tone(260, 0.22, 'triangle', 0.05, 0, 620); },
      radio() { tone(1250, 0.05, 'square', 0.025); tone(1250, 0.05, 'square', 0.025, 0.09); },
      learn() { [330, 262, 220].forEach((f, i) => tone(f, 0.22, 'sawtooth', 0.035, i * 0.12)); },
      lose() { [392, 330, 262].forEach((f, i) => tone(f, 0.28, 'triangle', 0.06, i * 0.16)); },
      get muted() { return muted; },
      setMuted(m) { muted = m; localStorage.setItem(SOUND_KEY, m ? 'off' : 'on'); },
    };
  })();

  function buzz(pattern) {
    // Android only (iPhone Safari has no vibration), and only after a real tap.
    const tapped = !navigator.userActivation || navigator.userActivation.hasBeenActive;
    if (navigator.vibrate && tapped) navigator.vibrate(pattern);
  }

  function renderSoundButton() {
    ui.sound.innerHTML = sfx.muted ? SOUND_OFF_SVG : SOUND_ON_SVG;
    ui.sound.setAttribute('aria-pressed', String(!sfx.muted));
    ui.sound.setAttribute('aria-label', sfx.muted ? 'Sound off. Turn sound on' : 'Sound on. Turn sound off');
  }

  // ---------- persistence ----------
  function getBest() {
    return Number(localStorage.getItem(BEST_KEY) || 0);
  }
  function saveBestIfHigher(score) {
    if (score > getBest()) localStorage.setItem(BEST_KEY, String(score));
  }

  // ---------- level setup ----------
  function parseLevel(index) {
    const def = LEVELS[index];
    const grid = def.map.map((row) => row.split(''));
    const rows = grid.length;
    const cols = grid[0].length;
    const coins = new Set();
    const shadows = new Set();
    let start = null;
    let exit = null;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const ch = grid[r][c];
        if (ch === 'P') start = { r, c };
        if (ch === 'E') exit = { r, c };
        if (ch === 'C') coins.add(r * 1000 + c);
        if (ch === 'S') shadows.add(r * 1000 + c);
        if (ch !== '#') grid[r][c] = '.'; // keep only walls and floor in the logic grid
      }
    }
    return { def, grid, rows, cols, start, exit, coins, shadows };
  }

  function freshGuards(def) {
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
    }));
  }

  function loadLevel(index) {
    const p = parseLevel(index);
    lv = {
      ...p,
      index,
      coinsTotal: p.coins.size,
      coinsLeft: new Set(p.coins),
      collected: 0,
      player: { r: p.start.r, c: p.start.c },
      guards: freshGuards(p.def),
      history: [],
      levelScore: 0,
      caughtHere: false,
      explored: new Set(),        // tiles the lantern has shown at least once
      dark: false,                // lantern blown out
      darkLeft: DARK_STEPS,
      learned: run.hides >= HIDES_TO_LEARN, // guards check dark tiles this level
      moves: 0,                   // for the play-test log
      lanternUses: 0,
      startedAt: Date.now(),
    };
    Track.event('level_start', { level: index + 1, learned: lv.learned, lives: run.lives });
    run.levelIndex = index;
    run.phase = 'ready';
    ui.frame.style.setProperty('--cols', p.cols);
    ui.frame.style.setProperty('--rows', p.rows);
    buildActors();
  }

  // After being caught: reset positions and guards, keep collected coins.
  function resetPositions() {
    lv.player = { r: lv.start.r, c: lv.start.c };
    lv.guards = freshGuards(lv.def);
    lv.history = [];
    lv.dark = false;
  }

  // Blow out or relight the lantern. Costs no turn.
  function toggleLantern() {
    if (!run || run.phase !== 'ready' || !ui.overlay.hidden) return;
    if (lv.dark) {
      lv.dark = false;
      sfx.light();
      announce('Lantern lit.', '');
    } else if (lv.darkLeft > 0) {
      lv.dark = true;
      lv.lanternUses += 1;
      sfx.out();
      announce(`Lantern out. Guards can't see you. ${lv.darkLeft} dark ${lv.darkLeft === 1 ? 'step' : 'steps'} left.`, 'good');
    } else {
      announce('No dark steps left on this level.', 'warn');
      return;
    }
    render();
  }

  // ---------- turn logic ----------
  function tryMove(dir) {
    if (!run || run.phase !== 'ready' || !ui.overlay.hidden) return;
    const [dr, dc] = DIRS[dir];
    const nr = lv.player.r + dr;
    const nc = lv.player.c + dc;

    if (!isWalkable(lv.grid, nr, nc)) {
      sfx.bump();
      nudgePlayer(dir);
      return;
    }

    lv.history.push(dir);
    if (lv.history.length > HISTORY_LEN) lv.history.shift();
    lv.player = { r: nr, c: nc };
    lv.moves += 1;
    sfx.step();

    // Stepping into a guard is a catch.
    if (lv.guards.some((g) => g.r === nr && g.c === nc)) {
      caught();
      return;
    }

    const key = nr * 1000 + nc;
    if (lv.coinsLeft.has(key)) {
      lv.coinsLeft.delete(key);
      lv.collected += 1;
      lv.levelScore += COIN_POINTS;
      sfx.coin();
      floatText(`+${COIN_POINTS}`, nr, nc, 'good');
      announce(lv.coinsLeft.size ? 'Coin!' : 'All coins! That is a star.', 'good');
    }

    if (nr === lv.exit.r && nc === lv.exit.c) {
      render();
      levelComplete();
      return;
    }

    const res = stepGuards(lv, lv.guards, lv.player, lv.history, { dark: lv.dark, learned: lv.learned });
    if (lv.dark) lv.darkLeft -= 1;
    if (res.caught) {
      caught();
      return;
    }
    if (res.spotted) {
      sfx.spotted();
      buzz(40);
      if (res.called) {
        setTimeout(() => sfx.radio(), 220);
        announce('Spotted! It radioed the other guards.', 'warn');
      } else {
        announce('Spotted! Run, or hide in the dark.', 'warn');
      }
    } else if (res.slipped) {
      run.hides += 1;
      if (run.hides === HIDES_TO_LEARN && lv.index + 1 < LEVELS.length) {
        sfx.learn();
        announce('You slipped away. The guards are starting to notice you hide in the dark.', 'warn');
      } else {
        announce('You slipped away in the dark.', 'good');
      }
    } else if (lv.guards.every((g) => !g.alert) && ui.message.dataset.tone === 'warn') {
      announce('You lost them.', 'good');
    }
    if (lv.dark && lv.darkLeft <= 0) {
      lv.dark = false;
      sfx.light();
      announce('Your lantern flickers back on.', 'warn');
    }

    render();
  }

  function caught() {
    run.lives -= 1;
    lv.caughtHere = true;
    Track.event('caught', { level: lv.index + 1, livesLeft: run.lives, moves: lv.moves });
    sfx.caught();
    buzz([80, 60, 120]);
    shakeBoard();
    render(); // show the catch for a moment
    run.phase = 'caught';
    setTimeout(() => {
      resetPositions();
      if (run.lives <= 0) {
        gameOver();
        return;
      }
      run.phase = 'ready';
      const left = run.lives;
      announce(`Caught! ${left} ${left === 1 ? 'life' : 'lives'} left.`, 'bad');
      render(true);
    }, 450);
  }

  function levelComplete() {
    const allCoins = lv.collected === lv.coinsTotal;
    const clean = !lv.caughtHere;
    const stars = [true, allCoins, clean];
    const earned = stars.filter(Boolean).length;
    const gained = lv.levelScore + CLEAR_BONUS + (clean ? CLEAN_BONUS : 0);
    run.score += gained;
    run.stars += earned;
    run.phase = 'cleared';
    const isLast = lv.index + 1 >= LEVELS.length;
    saveBestIfHigher(run.score);
    sfx.clear();
    Track.event('level_clear', {
      level: lv.index + 1,
      stars: earned,
      coins: lv.collected,
      coinsTotal: lv.coinsTotal,
      caught: !clean,
      moves: lv.moves,
      seconds: Math.round((Date.now() - lv.startedAt) / 1000),
      lanternUses: lv.lanternUses,
      score: run.score,
    });
    if (isLast) Track.event('win', { score: run.score, stars: run.stars });

    showOverlay({
      stars,
      title: isLast ? 'You escaped!' : `${lv.def.name} cleared`,
      body: isLast
        ? `+${gained} points\nFinal score: ${run.score}\nStars: ${run.stars} of ${LEVELS.length * 3}`
        : `+${gained} points\nScore: ${run.score}`,
      goals: [
        ['Escaped', true],
        [`All coins (${lv.collected} of ${lv.coinsTotal})`, allCoins],
        [clean ? 'Never caught (+50)' : 'Never caught', clean],
      ],
      actions: isLast
        ? endActions()
        : [{ label: 'Next level', primary: true, run: nextLevel }, { label: 'Replay for 3 stars', run: replayLevel }],
    });
    render();
  }

  function nextLevel() {
    hideOverlay();
    loadLevel(run.levelIndex + 1);
    showLevelIntro();
    render(true);
  }

  // Replay the level just cleared: undo the points, stars and lost lives from it.
  function replayLevel() {
    hideOverlay();
    run.score = run.scoreAtLevelStart;
    run.stars = run.starsAtLevelStart;
    run.lives = run.livesAtLevelStart;
    run.hides = run.hidesAtLevelStart;
    loadLevel(run.levelIndex);
    announce('Go for all 3 stars.', '');
    render(true);
  }

  function gameOver() {
    run.phase = 'over';
    Track.event('game_over', { level: lv.index + 1, score: run.score, stars: run.stars });
    saveBestIfHigher(run.score);
    sfx.lose();
    showOverlay({
      title: 'Out of lives',
      body: `The guards got you on ${lv.def.name}.\nScore: ${run.score}\nBest: ${getBest()}`,
      actions: endActions('Try again'),
    });
    render(true);
  }

  // End of a run: ask for feedback once, then offer to play again.
  function endActions(againLabel) {
    const again = { label: againLabel || 'Play again', run: startRun };
    const menu = { label: 'Menu', run: showTitle };
    if (feedbackSent) return [{ ...again, primary: true }, menu];
    const back = { label: 'Play again', run: startRun };
    return [
      { label: 'Give feedback (30 sec)', primary: true, run: () => askFeedback([{ ...back, primary: true }, menu]) },
      again,
      menu,
    ];
  }

  // ---------- rendering ----------
  function render(snap) {
    if (!lv || !run) return;
    renderTiles();
    renderActors(snap);

    ui.levelName.textContent = lv.def.name;
    ui.levelCount.textContent = `Level ${lv.index + 1} of ${LEVELS.length}`;
    ui.lives.innerHTML = Array.from({ length: MAX_LIVES }, (_, i) =>
      `<span class="life${i < run.lives ? '' : ' lost'}">${LANTERN_SVG}</span>`
    ).join('');
    ui.lives.setAttribute('aria-label', `${run.lives} of ${MAX_LIVES} lives left`);
    ui.coins.textContent = `${lv.collected} / ${lv.coinsTotal}`;
    // Once a level is cleared its coins are already inside run.score.
    ui.score.textContent = String(run.score + (run.phase === 'cleared' ? 0 : lv.levelScore));
    ui.lantern.querySelector('.lantern-label').textContent = lv.dark ? 'Relight' : 'Blow out';
    ui.lantern.querySelector('.lantern-count').textContent = String(lv.darkLeft);
    ui.lantern.setAttribute('aria-pressed', String(lv.dark));
    ui.lantern.setAttribute('aria-label', lv.dark
      ? `Relight the lantern. ${lv.darkLeft} dark steps left`
      : `Blow out the lantern. ${lv.darkLeft} dark steps left`);
    ui.lantern.disabled = !lv.dark && lv.darkLeft <= 0;
    ui.frame.classList.toggle('is-dark', lv.dark);
    ui.best.textContent = String(getBest());
  }

  function renderTiles() {
    const { rows, cols, grid, guards, shadows } = lv;

    // Cells any guard can see, ignoring shadow, so the threat is always readable.
    const seen = new Set();
    for (const g of guards) {
      for (const [dr, dc] of Object.values(DIRS)) {
        for (let s = 1; s <= lv.def.sightRange; s++) {
          const r = g.r + dr * s;
          const c = g.c + dc * s;
          if (!isWalkable(grid, r, c)) break;
          seen.add(r * 1000 + c);
        }
      }
    }

    // Light: your lantern's circle, plus every guard's torchlit view and tile.
    // Tiles you have lit before stay dimly remembered; the rest is unknown.
    const r2 = lv.dark ? DARK_R2 : LIGHT_R2;
    const lit = new Set(seen);
    for (const g of guards) lit.add(g.r * 1000 + g.c);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const dr = r - lv.player.r;
        const dc = c - lv.player.c;
        if (dr * dr + dc * dc <= r2) lit.add(r * 1000 + c);
      }
    }
    lit.forEach((k) => lv.explored.add(k));

    const frag = document.createDocumentFragment();
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const key = r * 1000 + c;
        const cell = document.createElement('div');
        cell.className = 'tile';
        cell.setAttribute('role', 'gridcell');
        const isExit = lv.exit.r === r && lv.exit.c === c;
        if (!lit.has(key) && !lv.explored.has(key) && !isExit) {
          cell.classList.add('unknown');
          cell.setAttribute('aria-label', 'Dark');
          frag.appendChild(cell);
          continue;
        }
        if (!lit.has(key) && !isExit) cell.classList.add('remembered'); // the door always glows
        if (grid[r][c] === '#') {
          cell.classList.add('wall');
        } else {
          cell.classList.add('floor');
          if (shadows.has(key)) {
            cell.classList.add('shadow');
            cell.setAttribute('aria-label', 'Hiding spot');
          }
          if (lv.exit.r === r && lv.exit.c === c) {
            cell.classList.add('exit');
            cell.setAttribute('aria-label', 'Door');
          }
          if (lv.coinsLeft.has(key)) {
            cell.classList.add('coin');
            cell.setAttribute('aria-label', 'Coin');
          }
          if (seen.has(key) && !shadows.has(key)) cell.classList.add('seen');
        }
        frag.appendChild(cell);
      }
    }
    ui.board.replaceChildren(frag);
  }

  // Player and guards live in their own layer, so they slide between tiles.
  function buildActors() {
    ui.actors.replaceChildren();
    actorEls.player = document.createElement('div');
    actorEls.player.className = 'actor player';
    actorEls.player.setAttribute('role', 'img');
    actorEls.player.innerHTML = '<div class="lamp"></div>';
    ui.actors.appendChild(actorEls.player);

    actorEls.guards = lv.guards.map(() => {
      const el = document.createElement('div');
      el.className = 'actor guard';
      el.setAttribute('role', 'img');
      el.innerHTML = `<div class="guard-body">${EYE_SVG}</div><span class="bubble" aria-hidden="true"></span>`;
      ui.actors.appendChild(el);
      return el;
    });
  }

  function place(el, r, c) {
    el.style.setProperty('--r', r);
    el.style.setProperty('--c', c);
  }

  function renderActors(snap) {
    if (snap) ui.actors.classList.add('snap');
    const p = lv.player;
    const hidden = lv.dark || lv.shadows.has(p.r * 1000 + p.c);
    place(actorEls.player, p.r, p.c);
    actorEls.player.classList.toggle('hidden', hidden);
    actorEls.player.classList.toggle('out', lv.dark);
    actorEls.player.setAttribute('aria-label', hidden ? 'You, hidden' : 'You');

    lv.guards.forEach((g, i) => {
      const el = actorEls.guards[i];
      place(el, g.r, g.c);
      const mood = g.alert ? (g.seeing ? 'chase' : 'search') : 'patrol';
      el.dataset.mood = mood;
      el.classList.toggle('called', !!g.called);
      el.querySelector('.bubble').textContent = mood === 'chase' ? '!' : mood === 'search' ? '?' : '';
      el.setAttribute('aria-label', mood === 'chase' ? 'Guard, chasing you' : mood === 'search' ? 'Guard, searching' : 'Guard, patrolling');
    });

    if (snap) {
      void ui.actors.offsetWidth; // apply positions with no slide
      ui.actors.classList.remove('snap');
    }
  }

  function nudgePlayer(dir) {
    const el = actorEls.player;
    el.dataset.bump = '';
    void el.offsetWidth;
    el.dataset.bump = dir;
  }

  function floatText(text, r, c, tone) {
    const el = document.createElement('span');
    el.className = 'float ' + (tone || '');
    el.textContent = text;
    el.setAttribute('aria-hidden', 'true');
    place(el, r, c);
    ui.actors.appendChild(el);
    setTimeout(() => el.remove(), 900);
  }

  function shakeBoard() {
    ui.frame.classList.remove('shake');
    void ui.frame.offsetWidth; // restart the animation
    ui.frame.classList.add('shake');
  }

  // ---------- messages and overlay ----------
  function announce(text, tone) {
    ui.message.textContent = text;
    ui.message.dataset.tone = tone || '';
  }

  function showOverlay({ title, body, actions, stars, goals, form }) {
    ui.overlayTitle.textContent = title;
    ui.overlayBody.textContent = body;
    ui.overlayForm.hidden = !form;
    ui.overlayForm.replaceChildren(...(form ? [form] : []));

    ui.overlayStars.hidden = !stars;
    if (stars) {
      const earned = stars.filter(Boolean).length;
      ui.overlayStars.setAttribute('role', 'img');
      ui.overlayStars.setAttribute('aria-label', `${earned} of 3 stars`);
      ui.overlayStars.innerHTML = stars
        .map((on, i) => `<span class="star${on ? ' on' : ''}" style="--i:${i}">${STAR_SVG}</span>`)
        .join('');
      stars.forEach((on, i) => { if (on) setTimeout(() => sfx.star(i), 350 + i * 220); });
    }

    ui.overlayGoals.hidden = !goals;
    if (goals) {
      ui.overlayGoals.innerHTML = goals
        .map(([label, done]) => `<li class="${done ? 'done' : ''}">${STAR_SVG}<span>${label}</span></li>`)
        .join('');
    }

    ui.overlayActions.replaceChildren();
    actions.forEach((a, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn ' + (a.primary ? 'primary' : 'ghost');
      b.textContent = a.label;
      b.addEventListener('click', a.run);
      ui.overlayActions.appendChild(b);
      if (i === 0 && !form) setTimeout(() => b.focus({ preventScroll: true }), 0);
    });
    ui.overlay.hidden = false;
  }

  function hideOverlay() {
    ui.overlay.hidden = true;
  }

  function showLevelIntro() {
    run.scoreAtLevelStart = run.score;
    run.starsAtLevelStart = run.stars;
    run.livesAtLevelStart = run.lives;
    run.hidesAtLevelStart = run.hides;
    showOverlay({
      title: lv.def.name,
      body: `Level ${lv.index + 1} of ${LEVELS.length}. ${lv.def.intro}` +
        (lv.learned ? '\n\nThe guards have learned that you hide in the dark. When they lose you, they will check the dark tiles nearby.' : ''),
      goals: [['Escape', false], ['Grab every coin', false], ['Never get caught', false]],
      actions: [{ label: 'Go', primary: true, run: () => { hideOverlay(); announce('Swipe or use the arrows.', ''); } }],
    });
  }

  // ---------- play-test forms ----------
  let feedbackSent = false;

  function el(html) {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  }

  function renderPlayer() {
    const n = Track.name();
    ui.playerName.textContent = n || 'Guest';
    ui.changeName.textContent = n ? 'Change' : 'Add name';
  }

  // Ask for the player's name, then carry on.
  function askName(then, onBack) {
    const form = el(`<form class="form" novalidate>
      <label class="field">
        <span class="field-label">Your name</span>
        <input name="player" type="text" autocomplete="given-name" autocapitalize="words" maxlength="40" enterkeyhint="go" aria-describedby="name-error">
      </label>
      <p id="name-error" class="field-error" hidden>Type your name to start.</p>
      <div class="sheet-actions">
        <button class="btn primary" type="submit">Play</button>
        ${onBack ? '<button class="btn ghost" type="button" data-back>Back</button>' : ''}
      </div>
    </form>`);
    const input = form.elements.player;
    const error = form.querySelector('.field-error');
    input.value = Track.name();
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!Track.setName(input.value)) {
        error.hidden = false;
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      renderPlayer();
      then();
    });
    if (onBack) form.querySelector('[data-back]').addEventListener('click', onBack);
    showOverlay({
      title: 'Who is playing?',
      body: 'Your name goes next to your score, so I know who tested the game.',
      form,
      actions: [],
    });
    setTimeout(() => input.focus(), 50);
  }

  function choiceGroup(name, legend, options, extra) {
    return `<fieldset class="field">
      <legend class="field-label">${legend}</legend>
      <div class="choices" style="--n:${options.length}">
        ${options.map((o) => `<label class="choice"><input type="radio" name="${name}" value="${o}"><span>${o}</span></label>`).join('')}
      </div>
      ${extra || ''}
    </fieldset>`;
  }

  // Four quick questions. `after` are the buttons shown on the thank-you sheet.
  function askFeedback(after) {
    const form = el(`<form class="form" novalidate>
      ${choiceGroup('fun', 'How fun was it?', ['1', '2', '3', '4', '5'],
        '<p class="choice-ends" aria-hidden="true"><span>Boring</span><span>Loved it</span></p>')}
      ${choiceGroup('rules', 'Were the rules easy to understand?', ['Yes', 'Partly', 'No'])}
      ${choiceGroup('guards', 'The guards felt…', ['Too easy', 'Just right', 'Too hard'])}
      <label class="field">
        <span class="field-label">What would you change? <span class="optional">(optional)</span></span>
        <textarea name="change" rows="3" maxlength="500"></textarea>
      </label>
      <p class="field-error" role="alert" hidden>Answer the first three questions, then send.</p>
      <div class="sheet-actions">
        <button class="btn primary" type="submit">Send feedback</button>
        <button class="btn ghost" type="button" data-skip>Skip</button>
      </div>
    </form>`);
    const error = form.querySelector('.field-error');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = form.elements;
      const answers = {
        fun: f.fun.value,
        rules: f.rules.value,
        guards: f.guards.value,
        change: f.change.value.trim().slice(0, 500),
      };
      if (!answers.fun || !answers.rules || !answers.guards) {
        error.hidden = false;
        return;
      }
      answers.reachedLevel = lv ? lv.index + 1 : null;
      answers.score = run ? run.score : null;
      answers.stars = run ? run.stars : null;
      Track.feedback(answers);
      feedbackSent = true;
      sfx.coin();
      showOverlay({
        title: 'Thank you!',
        body: 'Your feedback was sent. It helps me make the game better.',
        actions: after,
      });
    });
    form.querySelector('[data-skip]').addEventListener('click', () => {
      showOverlay({ title: 'No problem', body: 'Thanks for playing.', actions: after });
    });
    showOverlay({ title: 'Quick feedback', body: 'Four questions. Takes 30 seconds.', form, actions: [] });
    ui.overlay.querySelector('.sheet').scrollTop = 0;
  }

  // ---------- screens ----------
  function showTitle() {
    hideOverlay();
    run = null;
    lv = null;
    ui.game.hidden = true;
    ui.title.hidden = false;
    ui.best.textContent = String(getBest());
    renderPlayer();
    ui.start.focus({ preventScroll: true });
  }

  function startRun() {
    sfx.unlock(); // browsers only allow sound after a tap
    if (!Track.name()) {
      askName(startRun, hideOverlay);
      return;
    }
    hideOverlay();
    run = { levelIndex: 0, lives: MAX_LIVES, score: 0, stars: 0, hides: 0, phase: 'ready' };
    Track.event('run_start', {});
    ui.title.hidden = true;
    ui.game.hidden = false;
    loadLevel(0);
    showLevelIntro();
    render(true);
  }

  function restartLevel() {
    if (!run || run.phase === 'over' || run.phase === 'caught') return;
    loadLevel(run.levelIndex);
    announce('Level restarted.', '');
    render(true);
  }

  // ---------- input ----------
  const KEYMAP = {
    ArrowUp: 'up', w: 'up', W: 'up',
    ArrowDown: 'down', s: 'down', S: 'down',
    ArrowLeft: 'left', a: 'left', A: 'left',
    ArrowRight: 'right', d: 'right', D: 'right',
  };

  document.addEventListener('keydown', (e) => {
    if (ui.game.hidden || !ui.overlay.hidden) return;
    if (KEYMAP[e.key]) {
      e.preventDefault();
      tryMove(KEYMAP[e.key]);
    } else if (e.key === ' ' || e.key === 'l' || e.key === 'L') {
      e.preventDefault();
      toggleLantern();
    }
  });

  // Swipe on the board.
  let touch = null;
  let lastSwipeAt = -1000;
  ui.board.addEventListener('pointerdown', (e) => {
    touch = { x: e.clientX, y: e.clientY, id: e.pointerId };
  });
  ui.board.addEventListener('pointerup', (e) => {
    if (!touch || touch.id !== e.pointerId) return;
    const dx = e.clientX - touch.x;
    const dy = e.clientY - touch.y;
    touch = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_MIN) return;
    lastSwipeAt = performance.now();
    if (Math.abs(dx) > Math.abs(dy)) tryMove(dx > 0 ? 'right' : 'left');
    else tryMove(dy > 0 ? 'down' : 'up');
  });
  ui.board.addEventListener('pointercancel', () => { touch = null; });

  // Tap a tile next to you to step onto it. Ignore the click that follows a swipe.
  ui.board.addEventListener('click', (e) => {
    if (performance.now() - lastSwipeAt < 400) return;
    const tile = e.target.closest('.tile');
    if (!tile || !lv) return;
    const idx = Array.from(ui.board.children).indexOf(tile);
    const r = Math.floor(idx / lv.cols);
    const c = idx % lv.cols;
    const dr = r - lv.player.r;
    const dc = c - lv.player.c;
    const dir = Object.keys(DIRS).find((k) => DIRS[k][0] === dr && DIRS[k][1] === dc);
    if (dir) tryMove(dir);
  });

  // Arrow buttons move on touch-down: faster, and quick double taps can't zoom the page.
  ui.dpad.forEach((btn) => {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      tryMove(btn.dataset.dir);
    });
    // Keyboard and screen readers fire click with no pointer (detail 0).
    btn.addEventListener('click', (e) => {
      if (e.detail === 0) tryMove(btn.dataset.dir);
    });
  });

  // Belt and braces for iOS Safari: never zoom on a double tap or pinch inside the game.
  document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
  document.addEventListener('gesturestart', (e) => {
    if (!ui.game.hidden) e.preventDefault();
  }, { passive: false });

  ui.sound.addEventListener('click', () => {
    sfx.setMuted(!sfx.muted);
    renderSoundButton();
    sfx.unlock();
    sfx.coin();
  });
  ui.start.addEventListener('click', startRun);
  ui.restart.addEventListener('click', restartLevel);
  ui.lantern.addEventListener('click', toggleLantern);
  ui.menu.addEventListener('click', () => {
    if (run && run.phase !== 'over') Track.event('quit', { level: lv.index + 1, score: run.score });
    showTitle();
  });
  ui.changeName.addEventListener('click', () => askName(showTitle, hideOverlay));
  ui.feedback.addEventListener('click', () => askFeedback([{ label: 'Back to menu', primary: true, run: showTitle }]));

  // Boot.
  renderSoundButton();
  ui.best.textContent = String(getBest());
  showTitle();
})();
