// Lantern Maze: turn-based stealth puzzle. Plain JS + DOM, no dependencies.
(function () {
  'use strict';

  // Some browsers and in-app viewers block storage. Never let that stop the game.
  // When storage is blocked the game keeps working, and remembers things until the page closes.
  const safe = (area) => {
    const mem = new Map();
    return {
      get(k) {
        try { const v = window[area].getItem(k); if (v !== null) return v; } catch (e) { /* blocked */ }
        return mem.has(k) ? mem.get(k) : null;
      },
      set(k, v) {
        mem.set(k, String(v));
        try { window[area].setItem(k, v); } catch (e) { /* blocked */ }
      },
    };
  };
  const LS = safe('localStorage');
  const SS = safe('sessionStorage');

  const BEST_KEY = 'lanternmaze_best';
  const BEST_ENDLESS_KEY = 'lanternmaze_best_endless';
  const BEST_DEPTH_KEY = 'lanternmaze_best_depth';
  const MODEL_KEY = 'lanternmaze_model';
  const SKILL_KEY = 'lanternmaze_skill';
  const AI_LEVELS = 5; // an AI run is 5 levels long
  const BADGES_KEY = 'lanternmaze_badges';
  const DAILY_PREFIX = 'lanternmaze_daily_';
  const BADGES = [
    { id: 'first', name: 'First escape', how: 'Clear any level.' },
    { id: 'ghost', name: 'Ghost', how: 'Clear a level without any guard spotting you.' },
    { id: 'pockets', name: 'Full pockets', how: 'Grab every coin on a level.' },
    { id: 'mind', name: 'Mind games', how: 'Outsmart the AI 5 times in a row.' },
    { id: 'smoke', name: 'Smoke screen', how: 'Use a smoke bomb.' },
    { id: 'warden', name: 'Warden down', how: 'Beat the boss level in AI Mode.' },
    { id: 'clean', name: 'Untouchable', how: 'Finish an AI run without losing a life.' },
    { id: 'daily', name: 'Daily player', how: 'Finish a daily challenge.' },
  ];
  const SOUND_KEY = 'lanternmaze_sound';
  const BRAIN_KEY = 'lanternmaze_brain';
  const MIN_MOVES = 12; // moves the model needs before guards rely on it (PlayerModel.confident)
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
    startEndless: $('#start-endless'),
    startDaily: $('#start-daily'),
    dailyBest: $('#daily-best'),
    badges: $('#badges'),
    badgeCount: $('#badge-count'),
    smoke: $('#smoke'),
    rewind: $('#rewind'),
    aiReport: $('#ai-report'),
    bestDepth: $('#best-depth'),
    restart: $('#restart-level'),
    lantern: $('#lantern'),
    menu: $('#menu'),
    dpad: document.querySelectorAll('[data-dir]'),
    wait: $('#wait'),
    brain: $('#brain'),
    brainBody: $('#brain-body'),
    brainToggle: $('#brain-toggle'),
    howTitle: $('#how-ai'),
    howGame: $('#how-game'),
  };

  // Icons, drawn as inline SVG (no emoji or Unicode glyphs).
  const EYE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>';
  const LANTERN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6M8 6h8l1 3H7l1-3zM7 9h10l-1.5 9h-7L7 9z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 12v3" stroke="currentColor" stroke-width="2"/></svg>';
  const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6 6.6.8-4.9 4.5 1.3 6.5L12 17.1 6.1 20.3l1.3-6.5L2.5 9.3l6.6-.8z" fill="currentColor"/></svg>';
  const SOUND_ON_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  const SOUND_OFF_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16.5 9.5l5 5m0-5l-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

  const DEMO = /[?&]demo=1/.test(location.search);
  if (DEMO) LS.set(BRAIN_KEY, 'on');
  let brainOn = LS.get(BRAIN_KEY) === 'on';  // off by default; B key or ?demo=1 turns the AI Brain on
  let brainMore = LS.get('lanternmaze_brain_more') === 'on';  // simple view first, details on request
  let run = null; // { mode, levelIndex, depth, skill, lives, score, stars, phase }
  let lv = null;  // current level state
  let model = loadModel();   // what the guards have learned about how you move
  let lastHeat = null;       // where you walked on the last level, for the AI report
  const actorEls = { player: null, guards: [] };

  // ---------- sound (synthesized, no files) ----------
  const sfx = (() => {
    let ctx = null;
    let muted = LS.get(SOUND_KEY) === 'off';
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
      wait() { tone(170, 0.09, 'sine', 0.03); },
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
      setMuted(m) { muted = m; LS.set(SOUND_KEY, m ? 'off' : 'on'); },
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
    return Number(LS.get(BEST_KEY) || 0);
  }
  function saveBestIfHigher(score) {
    if (run && run.mode === 'endless') {
      if (score > Number(LS.get(BEST_ENDLESS_KEY) || 0)) LS.set(BEST_ENDLESS_KEY, String(score));
      return;
    }
    if (score > getBest()) LS.set(BEST_KEY, String(score));
  }
  function getBestEndless() {
    return Number(LS.get(BEST_ENDLESS_KEY) || 0);
  }
  function getBestDepth() {
    return Number(LS.get(BEST_DEPTH_KEY) || 0);
  }
  function loadModel() {
    try {
      return PlayerModel.fromJSON(JSON.parse(LS.get(MODEL_KEY) || 'null'));
    } catch (e) {
      return new PlayerModel();
    }
  }
  function saveModel() {
    try {
      LS.set(MODEL_KEY, JSON.stringify(model.toJSON()));
    } catch (e) { /* storage full or blocked: the guards just forget */ }
  }
  function loadSkill() {
    const v = Number(LS.get(SKILL_KEY));
    // Every run starts gentle. Level 1 is never harder than 'Steady', even after a great run.
    return Number.isFinite(v) && v >= 0.05 && v <= 0.98 ? Math.min(v, 0.45) : Director.START_SKILL;
  }
  window.addEventListener('pagehide', saveModel);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveModel(); });

  // ---------- level setup ----------
  // Builds the working state for a level. `meta`: { index, depth, key, optimal, seed }.
  function setupLevel(def, meta) {
    const p = parseLevelDef(def);
    lv = {
      ...p,
      index: meta.index,
      depth: meta.depth || 0,
      key: meta.key,                // names the level for the guards' per-tile memory
      seed: meta.seed || 0,
      optimal: meta.optimal || 0,   // moves in the solver's shortest escape
      coinsTotal: p.coins.size,
      coinsLeft: new Set(p.coins),
      collected: 0,
      player: { r: p.start.r, c: p.start.c },
      guards: freshGuardsFromDef(p.def),
      history: [],
      levelScore: 0,
      caughtHere: false,
      catches: 0,
      visits: new Map(),          // how often you stood on each tile, for the AI report
      explored: new Set(),        // tiles the lantern has shown at least once
      dark: false,                // lantern blown out
      darkLeft: DARK_STEPS,
      learned: run.hides >= HIDES_TO_LEARN, // guards check dark tiles this level
      moves: 0,                   // for the play-test log
      lanternUses: 0,
      rewindsLeft: 2,             // undo a move, like the rewind in Invisible, Inc.
      undo: [],
      smokeLeft: 0,               // steps of smoke bomb remaining
      spotted: false,
      bluffPts: 0,
      outsmarted: 0,              // times you moved against the AI's guess
      readCount: 0,               // times the AI guessed you right
      startedAt: Date.now(),
      skillLabel: isEndless() ? Director.label(run.skill) : '',
    };
    lv.visits.set(p.start.r * 1000 + p.start.c, 1);
    Track.event(isEndless() ? 'e_level_start' : 'level_start', {
      level: meta.depth || meta.index + 1, learned: lv.learned, lives: run.lives,
      guards: def.guards.length, skill: isEndless() ? Math.round(run.skill * 100) : undefined,
    });
    run.phase = 'ready';
    ui.frame.style.setProperty('--cols', p.cols);
    ui.frame.style.setProperty('--rows', p.rows);
    buildActors();
  }

  // The AI's guess arrow only shows while no guard is hunting you. During a chase, just run.
  function calmNow() {
    return !!lv && lv.guards.every((g) => !g.alert);
  }

  function isEndless() {
    return !!run && (run.mode === 'endless' || run.mode === 'daily');
  }

  function isDaily() {
    return !!run && run.mode === 'daily';
  }

  function loadLevel(index) {
    run.levelIndex = index;
    setupLevel(LEVELS[index], { index, key: `S${index}` });
  }

  // After being caught: reset positions and guards, keep collected coins.
  function resetPositions() {
    lv.player = { r: lv.start.r, c: lv.start.c };
    lv.guards = freshGuardsFromDef(lv.def);
    lv.history = [];
    lv.dark = false;
    lv.smokeLeft = 0;
    lv.undo = [];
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

  function useRewind() {
    if (!run || run.phase !== 'ready' || !ui.overlay.hidden || !isEndless()) return;
    if (!lv.undo.length) {
      announce('Nothing to rewind yet.', 'warn');
      return;
    }
    if (lv.rewindsLeft <= 0) {
      announce('No rewinds left on this level.', 'warn');
      return;
    }
    const snap = lv.undo.pop();
    lv.rewindsLeft -= 1;
    lv.player = snap.player;
    lv.history = snap.history;
    lv.coinsLeft = snap.coinsLeft;
    lv.collected = snap.collected;
    lv.levelScore = snap.levelScore;
    lv.dark = snap.dark;
    lv.darkLeft = snap.darkLeft;
    lv.smokeLeft = snap.smokeLeft;
    lv.moves = snap.moves;
    lv.guards = snap.guards;
    run.streak = 0;
    sfx.light();
    announce(`Time rewound. ${lv.rewindsLeft} ${lv.rewindsLeft === 1 ? 'rewind' : 'rewinds'} left.`, 'good');
    render(true);
  }

  function useSmoke() {
    if (!run || run.phase !== 'ready' || !ui.overlay.hidden || !isEndless()) return;
    if (lv.smokeLeft > 0) return;
    if (!run.smokes) {
      announce('No smoke bombs left. You earn one after levels 2 and 4.', 'warn');
      return;
    }
    run.smokes -= 1;
    lv.smokeLeft = 3;
    unlock('smoke');
    sfx.out();
    announce('Smoke! Guards cannot see you for 3 steps.', 'good');
    render();
  }

  // ---------- badges ----------
  function loadBadges() {
    try {
      const v = JSON.parse(LS.get(BADGES_KEY) || '[]');
      return Array.isArray(v) ? v.filter((id) => BADGES.some((b) => b.id === id)) : [];
    } catch (e) {
      return [];
    }
  }

  // Returns true if this badge is new. New ones are collected in `fresh` for the level-clear screen.
  const fresh = [];
  function unlock(id) {
    const have = loadBadges();
    if (have.includes(id)) return false;
    have.push(id);
    try { LS.set(BADGES_KEY, JSON.stringify(have)); } catch (e) { /* ignore */ }
    fresh.push(BADGES.find((b) => b.id === id).name);
    return true;
  }

  function showBadges(actions) {
    const have = loadBadges();
    const list = el(`<ul class="badge-list">${BADGES.map((b) => {
      const on = have.includes(b.id);
      return `<li class="badge${on ? ' on' : ''}"><span class="badge-mark" aria-hidden="true">${on ? '&#10003;' : ''}</span><span><strong>${b.name}</strong><small>${b.how}</small></span><span class="sr-only">${on ? 'Unlocked' : 'Locked'}</span></li>`;
    }).join('')}</ul>`);
    showOverlay({ title: `Badges ${have.length}/${BADGES.length}`, body: 'Collect them all.', form: list, actions: actions || [{ label: 'Back', primary: true, run: hideOverlay }] });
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

    document.body.classList.add('has-moved');
    pushUndo();
    // The guards study every move: they guess it first, then learn from what you did.
    const tileKey = `${lv.key}|${lv.player.r},${lv.player.c}`;
    const guess = model.predict(lv, lv.player, lv.history, tileKey);
    const open = Object.values(DIRS).filter(([dr2, dc2]) => isWalkable(lv.grid, lv.player.r + dr2, lv.player.c + dc2)).length;
    model.observe(lv.history, tileKey, dir, guess === dir, open);
    lv.visits.set(nr * 1000 + nc, (lv.visits.get(nr * 1000 + nc) || 0) + 1);
    let bluff = 0;
    if (isEndless() && guess && model.confident() && calmNow()) {
      if (guess !== dir) {
        // You did something the AI did not expect.
        run.streak += 1;
        run.bestStreak = Math.max(run.bestStreak, run.streak);
        lv.outsmarted += 1;
        // A small bonus, capped per level, so you cannot farm points just by walking.
        bluff = Math.min(5, 30 - lv.bluffPts);
        lv.bluffPts += bluff;
        lv.levelScore += bluff;
      } else {
        run.streak = 0;
        lv.readCount += 1;
      }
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
      sparkle(nr, nc);
      announce(lv.coinsLeft.size ? 'Coin!' : 'All coins! That is a star.', 'good');
    } else if (bluff) {
      floatText(`+${bluff}`, nr, nc, 'good');
      announce(run.streak > 1 ? `Outsmarted the AI x${run.streak}!` : 'Outsmarted the AI!', 'good');
    }

    if (nr === lv.exit.r && nc === lv.exit.c) {
      render();
      levelComplete();
      return;
    }

    guardsTurn();
  }

  // Saves the state before a move, so Rewind can undo it (AI Mode only).
  function pushUndo() {
    if (!isEndless()) return;
    lv.undo.push({
      player: { ...lv.player }, history: lv.history.slice(), coinsLeft: new Set(lv.coinsLeft), collected: lv.collected,
      levelScore: lv.levelScore, dark: lv.dark, darkLeft: lv.darkLeft, smokeLeft: lv.smokeLeft, moves: lv.moves,
      guards: lv.guards.map((g) => ({ ...g, lastSeen: g.lastSeen && { ...g.lastSeen }, checked: g.checked.slice(), seenHist: g.seenHist && g.seenHist.slice(), target: g.target && { ...g.target }, seenAt: g.seenAt && { ...g.seenAt } })),
    });
    if (lv.undo.length > 6) lv.undo.shift();
  }

  // Pass a turn: you stay put, the guards move. Not recorded as a move, so the
  // guards' model of you is not polluted, and Rewind can undo it.
  function waitTurn() {
    if (!run || run.phase !== 'ready' || !ui.overlay.hidden) return;
    pushUndo();
    sfx.wait();
    announce('You wait. The guards move.', '');
    guardsTurn();
  }

  // The guards' turn, after you moved or waited.
  function guardsTurn() {
    const smokeActive = lv.smokeLeft > 0;
    const res = stepGuards(lv, lv.guards, lv.player, lv.history, {
      dark: lv.dark || lv.smokeLeft > 0, learned: lv.learned, model, levelKey: lv.key,
    });
    if (lv.dark) lv.darkLeft -= 1;
    if (lv.smokeLeft > 0) {
      lv.smokeLeft -= 1;
      if (lv.smokeLeft === 0) announce('The smoke cleared.', '');
    }
    if (res.caught) {
      caught();
      return;
    }
    if (res.spotted) {
      lv.spotted = true;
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
      model.hide[lv.dark || smokeActive ? 'lantern' : 'shadow'] += 1;
      if (run.hides === HIDES_TO_LEARN && (isEndless() || lv.index + 1 < LEVELS.length)) {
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
    run.lostLife = true;
    lv.caughtHere = true;
    lv.catches += 1;
    Track.event(isEndless() ? 'e_caught' : 'caught', { level: lv.depth || lv.index + 1, livesLeft: run.lives, moves: lv.moves });
    sfx.caught();
    buzz([80, 60, 120]);
    shakeBoard();
    flashBoard();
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
    const endless = isEndless();
    const allCoins = lv.collected === lv.coinsTotal;
    const clean = !lv.caughtHere;
    const stars = [true, allCoins, clean];
    const earned = stars.filter(Boolean).length;
    const gained = lv.levelScore + CLEAR_BONUS + (clean ? CLEAN_BONUS : 0) + (endless ? lv.depth * 10 : 0);
    run.score += gained;
    run.stars += earned;
    run.phase = 'cleared';
    const isLast = endless ? lv.depth >= run.total : lv.index + 1 >= LEVELS.length;
    saveBestIfHigher(run.score);
    lastHeat = snapshotHeat();
    sfx.clear();
    Track.event(endless ? 'e_level_clear' : 'level_clear', {
      level: lv.depth || lv.index + 1,
      stars: earned,
      coins: lv.collected,
      coinsTotal: lv.coinsTotal,
      caught: !clean,
      moves: lv.moves,
      optimal: lv.optimal || undefined,
      seconds: Math.round((Date.now() - lv.startedAt) / 1000),
      lanternUses: lv.lanternUses,
      score: run.score,
      predicted: endless ? model.accuracy(true) : undefined,
    });
    if (isLast) Track.event(endless ? 'e_win' : 'win', { score: run.score, stars: run.stars });

    let bonusLife = false;
    if (endless) {
      // The director reads how that level went and sets the next one's difficulty.
      run.skill = Director.update(run.skill, {
        cleared: true, catches: lv.catches, moves: lv.moves, optimal: lv.optimal, lanternUses: lv.lanternUses,
      });
      LS.set(SKILL_KEY, String(run.skill));
      if (lv.depth > getBestDepth()) LS.set(BEST_DEPTH_KEY, String(lv.depth));
      if (lv.depth % 3 === 0 && run.lives < MAX_LIVES) {
        run.lives += 1;
        bonusLife = true;
      }
    }
    saveModel();

    unlock('first');
    if (!lv.spotted) unlock('ghost');
    if (allCoins) unlock('pockets');
    if (run.bestStreak >= 5) unlock('mind');
    if (endless && lv.def.boss) unlock('warden');
    let smokeNote = '';
    if (endless && !isDaily() && (lv.depth === 2 || lv.depth === 4)) {
      run.smokes += 1;
      smokeNote = '\nYou earned a smoke bomb!';
    }
    if (isDaily()) {
      const dk = DAILY_PREFIX + dayNumber();
      if (run.score > Number(LS.get(dk) || 0)) LS.set(dk, String(run.score));
      unlock('daily');
    }
    if (endless && isLast && !run.lostLife) unlock('clean');
    const newBadges = fresh.splice(0);
    const badgeNote = newBadges.length ? `\nBadge unlocked: ${newBadges.join(', ')}` : '';

    let body;
    let actions;
    if (endless && !isLast) {
      const note = model.runTotal >= 8 ? `\nThe guards predicted ${model.accuracy(true)}% of your moves so far.` : '';
      const tried = lv.outsmarted + lv.readCount;
      const fool = tried ? `\nYou fooled the AI ${lv.outsmarted} of ${tried} times (best streak ${run.bestStreak}).` : '';
      body = `+${gained} points\nScore: ${run.score}${fool}${bonusLife ? '\nBonus life!' : ''}${smokeNote}${badgeNote}\nNext up: ${Director.label(run.skill).toLowerCase()} guards.`;
      const goOn = { label: 'Next level', primary: true, run: nextEndlessLevel };
      const menu = { label: 'Menu', run: showTitle };
      actions = [goOn, { label: 'AI report', run: () => showAiReport([goOn, menu]) }, menu];
    } else {
      body = isLast
        ? `+${gained} points\nFinal score: ${run.score}\nStars: ${run.stars} of ${(endless ? run.total : LEVELS.length) * 3}${badgeNote}`
        : `+${gained} points\nScore: ${run.score}`;
      actions = isLast
        ? (endless ? endActions('Play again', isDaily() ? startDaily : startEndless) : endActions())
        : earned === 3
          ? [{ label: 'Next level', primary: true, run: nextLevel }]
          : [{ label: 'Next level', primary: true, run: nextLevel }, { label: 'Replay for 3 stars', run: replayLevel }];
    }

    showOverlay({
      stars,
      title: isLast ? (lv.def.boss ? 'The Warden is beaten!' : 'You escaped!') : endless ? `Level ${lv.depth} of ${run.total} cleared` : `${lv.def.name} cleared`,
      body,
      goals: [
        ['Escaped', true],
        [`All coins (${lv.collected} of ${lv.coinsTotal})`, allCoins],
        [clean ? 'Never caught (+50)' : 'Never caught', clean],
      ],
      actions,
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
    const endless = isEndless();
    run.phase = 'over';
    Track.event(endless ? 'e_game_over' : 'game_over', {
      level: lv.depth || lv.index + 1, score: run.score, stars: run.stars,
      predicted: endless ? model.accuracy(true) : undefined,
    });
    saveBestIfHigher(run.score);
    lastHeat = snapshotHeat();
    if (endless) {
      run.skill = Director.update(run.skill, { cleared: false });
      LS.set(SKILL_KEY, String(run.skill));
    }
    saveModel();
    sfx.lose();
    showOverlay({
      title: 'Out of lives',
      body: endless
        ? `The guards got you on level ${lv.depth} of ${run.total}.\nScore: ${run.score}\nBest: ${getBestEndless()}\nThey predicted ${model.accuracy(true)}% of your moves.`
        : `The guards got you on ${lv.def.name}.\nScore: ${run.score}\nBest: ${getBest()}`,
      actions: endActions('Try again', endless ? (isDaily() ? startDaily : startEndless) : startRun),
    });
    render(true);
  }

  // End of a run: ask for feedback once, then offer to play again.
  function endActions(againLabel, againFn) {
    const start = againFn || startRun;
    const again = { label: againLabel || 'Play again', run: start };
    const menu = { label: 'Menu', run: showTitle };
    const report = { label: 'AI report', run: () => showAiReport(endActions(againLabel, againFn)) };
    if (feedbackSent) return [{ ...again, primary: true }, report, menu];
    const back = { label: 'Play again', run: start };
    return [
      { label: 'Give feedback (30 sec)', primary: true, run: () => askFeedback([{ ...back, primary: true }, menu]) },
      again,
      report,
      menu,
    ];
  }

  function snapshotHeat() {
    return {
      rows: lv.rows, cols: lv.cols, grid: lv.grid.map((row) => row.slice()), visits: new Map(lv.visits),
      start: lv.start, exit: lv.exit, name: lv.def.name,
    };
  }

  // ---------- rendering ----------
  function render(snap) {
    if (!lv || !run) return;
    renderTiles();
    renderActors(snap);

    ui.levelName.textContent = lv.def.name;
    $('#ai-hint').hidden = !(isEndless() && run && run.phase === 'ready' && model.confident() && calmNow());
    ui.smoke.hidden = !isEndless();
    ui.rewind.hidden = !isEndless();
    if (isEndless()) {
      ui.rewind.querySelector('.rewind-count').textContent = String(lv.rewindsLeft);
      ui.rewind.disabled = lv.rewindsLeft <= 0 || !lv.undo.length;
      ui.rewind.setAttribute('aria-label', `Rewind your last move. ${lv.rewindsLeft} left`);
    }
    if (isEndless()) {
      ui.smoke.querySelector('.smoke-count').textContent = String(run.smokes);
      ui.smoke.disabled = lv.smokeLeft > 0 || run.smokes <= 0;
      ui.smoke.setAttribute('aria-label', `Smoke bomb. ${run.smokes} left. Guards cannot see you for 3 steps`);
    }
    ui.frame.classList.toggle('is-smoke', lv.smokeLeft > 0);
    ui.frame.classList.toggle('alarm', lv.guards.some((g) => g.seeing));
    renderBrain();
    ui.levelCount.textContent = isDaily() ? 'Daily challenge'
      : isEndless()
      ? `Level ${lv.depth} of ${run.total} · ${lv.skillLabel} AI`
      : `Level ${lv.index + 1} of ${LEVELS.length}`;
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

    // The AI shows its guess of your next move. Do something else to outsmart it.
    let guessKey = -1;
    let guessDir = '';
    if (isEndless() && run && run.phase === 'ready' && model.confident() && calmNow()) {
      const g = model.predict(lv, lv.player, lv.history, `${lv.key}|${lv.player.r},${lv.player.c}`);
      if (g) {
        guessDir = g;
        guessKey = (lv.player.r + DIRS[g][0]) * 1000 + lv.player.c + DIRS[g][1];
      }
    }

    // Smart guards show where they are heading, so their plan is readable.
    const targets = new Map();
    if (lv.def.iq >= 2) {
      for (const g of guards) {
        if (g.alert && g.target) targets.set(g.target.r * 1000 + g.target.c, g.role || 'chaser');
      }
    }

    const marks = brainOn && run && run.phase !== 'loading' ? brainMarks() : null;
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
          if (marks && marks.has(key)) decorateBrain(cell, marks.get(key)); // the AI's plans show even on unexplored tiles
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
          if (targets.has(key)) cell.classList.add('ai-target', `role-${targets.get(key)}`);
          if (key === guessKey) {
            cell.classList.add('ai-guess');
            cell.dataset.dir = guessDir;
            cell.setAttribute('aria-label', 'No entry: the AI expects you on this tile. Avoid it for a bonus.');
          }
        }
        if (marks && marks.has(key)) decorateBrain(cell, marks.get(key));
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
      el.querySelector('.bubble').textContent = mood === 'chase' ? '!' : mood === 'search' ? '…' : '';
      el.dataset.role = g.alert && g.role ? g.role : '';
      const roleText = g.alert && g.role === 'blocker' ? ', blocking your way to the door' : '';
      el.setAttribute('aria-label', (mood === 'chase' ? 'Guard, chasing you' : mood === 'search' ? 'Guard, searching' : 'Guard, patrolling') + roleText);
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


  // ---------- AI Brain: shows what the guards are thinking ----------
  const IQ_NAME = { 1: 'Rookie', 2: 'Predictive', 3: 'Squad' };
  const DIR_WORD = { up: 'Up', down: 'Down', left: 'Left', right: 'Right' };

  ui.brainBody.addEventListener('click', (e) => {
    if (!e.target.closest('[data-more]')) return;
    brainMore = !brainMore;
    LS.set('lanternmaze_brain_more', brainMore ? 'on' : 'off');
    if (lv && run) render(); else renderBrain();
  });

  function setBrain(on) {
    brainOn = on;
    LS.set(BRAIN_KEY, on ? 'on' : 'off');
    if (lv && run) render();
    else renderBrain();
  }

  // Plain-English state of one guard, read from its real state (alert, seeing, role, target).
  function describeGuard(g) {
    const smart = (lv.def.iq || 1) >= 2 && model.confident();
    if (!g.alert) return { tone: 'calm', text: 'Patrolling its route' };
    if (g.role === 'blocker') return { tone: 'hunt', text: 'Blocker: cutting off your shortest route to the door' };
    if (g.seeing) {
      if (g.role === 'searcher') return { tone: 'hunt', text: 'Searcher: it sees you, closing in' };
      return smart
        ? { tone: 'hunt', text: 'Intercepting: heading to a tile on your predicted route' }
        : { tone: 'hunt', text: 'Chasing: it sees you, cutting in 2 tiles ahead' };
    }
    if (g.role === 'searcher') return { tone: 'search', text: 'Searcher: sweeping the tile where you were last seen' };
    if (lv.learned && g.checked && g.checked.length) return { tone: 'search', text: 'Checking dark tiles near where it lost you (learned behaviour)' };
    if (smart && g.seenAt) return { tone: 'search', text: 'Searching by prediction: walking your habits forward from where it saw you' };
    return { tone: 'search', text: 'Searching the last place it saw you' };
  }

  // The model's real probabilities for your next move (same reverse-move penalty the guards use).
  function brainPrediction() {
    const key = `${lv.key}|${lv.player.r},${lv.player.c}`;
    const w = model.weights(lv.history, key);
    const last = lv.history[lv.history.length - 1];
    const before = lv.history[lv.history.length - 2];
    const rows = DIR_NAMES.map((d) => {
      const open = isWalkable(lv.grid, lv.player.r + DIRS[d][0], lv.player.c + DIRS[d][1]);
      let x = w[d];
      if (last && OPPOSITE[last] === d) x *= 0.4;
      return { d, open, x, p: 0 };
    });
    const total = rows.filter((r) => r.open).reduce((a, r) => a + r.x, 0) || 1;
    rows.forEach((r) => { r.p = r.open ? r.x / total : 0; });
    const top = rows.filter((r) => r.open).sort((a, b) => b.p - a.p)[0] || null;

    // The evidence behind the top pick, taken from the real counts.
    let why = '';
    if (top) {
      const sum = (o, pre) => DIR_NAMES.reduce((a, d) => a + ((o && o[pre ? pre + d : d]) || 0), 0);
      const parts = [];
      const t = model.tile[key];
      if (t && sum(t)) parts.push(`from this tile you went ${top.d} ${t[top.d] || 0} of ${sum(t)} times`);
      if (last) {
        const n = sum(model.bi, `${last}>`);
        if (n) parts.push(`after "${last}" you went ${top.d} ${model.bi[`${last}>${top.d}`] || 0} of ${n}`);
      }
      if (last && before) {
        const n = sum(model.tri, `${before},${last}>`);
        if (n) parts.push(`after "${before}, ${last}" you went ${top.d} ${model.tri[`${before},${last}>${top.d}`] || 0} of ${n}`);
      }
      why = parts.length ? parts.slice(0, 3).join(' · ')
        : `overall ${top.d} was ${model.dir[top.d]} of ${model.moves} moves`;
    }
    return { rows, top, why };
  }

  function renderBrain() {
    ui.game.classList.toggle('brain-open', brainOn);
    ui.brainToggle.setAttribute('aria-pressed', String(brainOn));
    const show = brainOn && !!lv && !!run && run.phase !== 'loading';
    ui.brain.hidden = !show;
    if (!show) return;

    const dist = (g) => {
      if (!g.target) return null;
      const d = distancesFrom(lv.grid, g).get(g.target.r * 1000 + g.target.c);
      return d === undefined ? null : d;
    };
    const guards = lv.guards.map((g, i) => {
      const s = describeGuard(g);
      const d = dist(g);
      const short = !g.alert ? 'Patrolling'
        : g.role === 'blocker' ? 'Blocking your way to the door'
        : g.seeing ? 'Chasing you' : 'Lost you, searching';
      const steps = brainMore && d !== null ? `<span class="b-steps">${d} ${d === 1 ? 'step' : 'steps'} from its target</span>` : '<span></span>';
      return `<li class="b-guard tone-${s.tone}"><i class="gdot g${i % 3}" aria-hidden="true"></i><span class="b-gtext"><b>Guard ${i + 1}</b> ${brainMore ? s.text : short}</span>${steps}</li>`;
    }).join('');

    const pred = brainPrediction();
    const cold = model.moves < MIN_MOVES;
    const bars = pred.rows.map((r) => {
      const pct = Math.round(r.p * 100);
      const best = pred.top && r.d === pred.top.d && !cold;
      return `<li class="b-row${best ? ' top' : ''}${r.open ? '' : ' wall'}"><span class="b-dir">${DIR_WORD[r.d]}</span><span class="b-bar"><i style="width:${r.open ? pct : 0}%"></i></span><span class="b-pct">${r.open ? pct + '%' : 'wall'}</span></li>`;
    }).join('');

    const acc = model.accuracy(false);
    const chance = model.chanceAccuracy(false);
    const iq = lv.def.iq || 1;
    const stat = model.total >= 8 ? `reads you ${acc}% (blind guess ${chance}%)` : 'accuracy: still measuring';
    const note = iq < 2 ? '<p class="b-note">These guards use a simple rule: your most common recent direction. The model below is what AI Mode guards use.</p>' : '';
    const topWord = pred.top ? DIR_WORD[pred.top.d] : null;
    const topPct = pred.top ? Math.round(pred.top.p * 100) : 0;
    const guess = !pred.top ? 'No open direction.'
      : cold ? `Still learning you (${model.moves}/${MIN_MOVES} moves), so it is mostly guessing.`
      : `AI thinks you go <b>${topWord}</b> next (${topPct}%).`;
    const details = brainMore ? `
      <p class="b-title">Chance of each move</p>
      <ul class="b-bars${cold ? ' cold' : ''}">${bars}</ul>
      <p class="b-why"><b>Why:</b> ${pred.top ? pred.why : 'no open direction'}</p>
      <p class="b-meta"><span class="b-tier">IQ ${iq} ${IQ_NAME[iq] || ''}</span> ${model.moves} moves studied · ${stat}</p>
      ${note}
      <p class="b-legend"><span class="lg-dot"></span>guard's planned path <span class="lg-q">?</span>where the AI expects you next</p>` : '';
    ui.brainBody.innerHTML = `
      <ul class="b-guards">${guards}</ul>
      <p class="b-guess">${guess}</p>
      ${details}
      <button type="button" class="b-more" data-more="1" aria-expanded="${brainMore}">${brainMore ? 'Hide details' : 'Show details'}</button>`;
  }

  // Tiles to decorate on the board: each guard's BFS path to its target, and your predicted route.
  function brainMarks() {
    const marks = new Map();
    const at = (r, c) => {
      const k = r * 1000 + c;
      if (!marks.has(k)) marks.set(k, { dots: [], pred: false, route: false });
      return marks.get(k);
    };
    lv.guards.forEach((g, gi) => {
      const t = g.target || (g.path && { r: g.path[g.wp][0], c: g.path[g.wp][1] });
      if (!t) return;
      shortestPath(lv.grid, g, t).slice(0, brainMore ? 6 : 3).forEach((p, i) => at(p.r, p.c).dots.push({ n: i + 1, gi: gi % 3 }));
    });
    if (model.moves >= 3 && run.phase === 'ready') {
      model.predictPath(lv, lv.player, lv.history, 4, lv.key).forEach((p, i) => {
        if (!brainMore && i > 0) return;
        const m = at(p.r, p.c);
        m.route = brainMore;
        if (i === 0) m.pred = true;
      });
    }
    return marks;
  }

  function decorateBrain(cell, m) {
    if (m.route) cell.classList.add('brain-route');
    if (m.pred) cell.classList.add('brain-pred');
    let html = '';
    if (m.dots.length && !m.pred) html += `<span class="bdot g${m.dots[0].gi}">${m.dots[0].n}</span>`;
    if (m.pred) html += '<span class="bpred">?</span>';
    if (html) cell.insertAdjacentHTML('beforeend', html);
  }

  // ---------- How the AI works ----------
  const AI_TECHNIQUES = [
    ['Breadth-first search (BFS)', 'Guards find the shortest way around walls, one tile per turn.'],
    ['Line-of-sight vision', 'A guard sees you in a straight line within its range. Walls, dark tiles and your blown-out lantern block the view.'],
    ['Finite-state behaviour', 'Each guard is always in one state: patrolling, chasing or searching. Seeing you, or losing you, switches the state.'],
    ['Markov-chain player model', 'The game counts which way you move after your last one or two moves, and from each tile. Those counts become probabilities for your next move.'],
    ['Prediction and interception', 'A guard walks your most likely route forward and goes to the first tile on it that it can reach before you.'],
    ['Multi-agent roles', 'When two or more guards hunt you, one chases, one blocks your shortest way to the door, the others search.'],
    ['Learning from habits', 'If you escape by hiding in the dark twice, guards start checking dark tiles near where they lost you.'],
    ['Procedural level generation', 'AI Mode builds every maze from a random seed: carve a maze, add loops, place the door, coins, dark tiles and patrols.'],
    ['Solver verification', 'A search over every guard and player move proves each generated level has a safe escape. Impossible levels are thrown away.'],
    ['Adaptive difficulty', 'A Director reads how each level went and sets guard count, sight, speed and IQ for the next one.'],
  ];

  function showHowAiWorks() {
    const list = el(`<ol class="how-list">${AI_TECHNIQUES.map(([h, t]) => `<li><strong>${h}</strong><span>${t}</span></li>`).join('')}</ol>`);
    showOverlay({
      title: 'How the AI works',
      body: 'No chatbot and no server. All of this runs on your device, so it is instant and works offline.',
      form: list,
      actions: [{ label: 'Back', primary: true, run: hideOverlay }],
    });
    ui.overlay.querySelector('.sheet').scrollTop = 0;
  }

  // ---------- small effects ----------
  function sparkle(r, c) {
    const s = document.createElement('span');
    s.className = 'sparkle';
    s.setAttribute('aria-hidden', 'true');
    s.innerHTML = Array.from({ length: 7 }, (_, i) => `<i style="--a:${i * 51}deg"></i>`).join('');
    place(s, r, c);
    ui.actors.appendChild(s);
    setTimeout(() => s.remove(), 700);
  }

  function flashBoard() {
    ui.frame.classList.remove('flash');
    void ui.frame.offsetWidth;
    ui.frame.classList.add('flash');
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
    // First time ever: three quick tips before the first level.
    if (!LS.get('lanternmaze_tips')) {
      showOverlay({
        title: 'Quick tips',
        body: '1. Swipe or tap the arrows to move. Guards move after you.\n2. Get to the glowing door.\n3. Red stripes mean a guard sees you. Hide in dark stripes.',
        actions: [{ label: 'Got it', primary: true, run: () => { LS.set('lanternmaze_tips', '1'); showLevelIntro(); } }],
      });
      return;
    }
    showOverlay({
      title: lv.def.name,
      body: (isEndless()
        ? `Level ${lv.depth} of ${run.total}. ${lv.def.intro}\n\nAfter a few moves, a no-entry sign marks the tile the AI expects you to step on. Avoid it for bonus points.`
        : `Level ${lv.index + 1} of ${LEVELS.length}. ${lv.def.intro}`) +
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

  // The title shows at once. Each visit asks for a name once, when a run starts,
  // so every tester on a shared device is counted under their own name.
  function needName() {
    return !Track.name() || !SS.get('lanternmaze_hello');
  }

  // Ask for the player's name, then carry on.
  function askName(then, onBack, fresh) {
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
    input.value = fresh ? '' : Track.name();
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!Track.setName(input.value)) {
        error.hidden = false;
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      SS.set('lanternmaze_hello', '1');
      renderPlayer();
      then();
    });
    if (onBack) form.querySelector('[data-back]').addEventListener('click', onBack);
    showOverlay({
      title: fresh ? 'Welcome! Who is playing?' : 'Who is playing?',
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

  // ---------- Endless AI mode ----------
  let genWorker = null;

  // Builds a level in a background worker. Falls back to the main thread if workers fail.
  function generateAsync(seed, depth, skill) {
    return new Promise((resolve) => {
      const direct = () => setTimeout(() => resolve(generateLevel(seed, depth, skill)), 30);
      if (!window.Worker) { direct(); return; }
      try {
        if (!genWorker) genWorker = new Worker('gen-worker.js?v=21');
        const w = genWorker;
        const timer = setTimeout(() => { w.terminate(); genWorker = null; direct(); }, 20000);
        w.onmessage = (e) => { clearTimeout(timer); resolve(e.data); };
        w.onerror = () => { clearTimeout(timer); w.terminate(); genWorker = null; direct(); };
        w.postMessage({ seed, depth, skill });
      } catch (e) {
        direct();
      }
    });
  }

  function dayNumber() {
    const d = new Date();
    return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
  }

  function startEndless() {
    startAi('endless');
  }

  function startDaily() {
    startAi('daily');
  }

  function startAi(kind) {
    sfx.unlock();
    if (needName()) {
      askName(() => startAi(kind), hideOverlay, true);
      return;
    }
    hideOverlay();
    model.startRun();
    run = {
      mode: kind, levelIndex: 0, depth: 0, skill: kind === 'daily' ? 0.5 : loadSkill(),
      total: kind === 'daily' ? 1 : AI_LEVELS, smokes: kind === 'daily' ? 1 : 1, lostLife: false,
      lives: MAX_LIVES, score: 0, stars: 0, hides: 0, phase: 'loading', streak: 0, bestStreak: 0,
    };
    Track.event(kind === 'daily' ? 'e_daily_start' : 'e_run_start', { skill: Math.round(run.skill * 100) });
    nextEndlessLevel();
  }

  function nextEndlessLevel() {
    const token = run;
    run.depth += 1;
    run.phase = 'loading';
    const depth = run.depth;
    const daily = isDaily();
    // The daily maze comes from today's date, so everyone gets the same one.
    const seed = daily ? (dayNumber() * 97) >>> 0 : ((Date.now() % 1000003) * 31 + depth * 7919) >>> 0;
    showOverlay({
      title: 'Building your level',
      body: daily ? "The AI is building today's maze." : 'The AI is designing a maze for you and checking that there is a way out.',
      actions: [{ label: 'Cancel', run: () => { run = null; lv = null; showTitle(); } }],
    });
    generateAsync(seed, daily ? 3 : depth, token.skill).then((res) => {
      if (run !== token) return; // you left while it was building
      hideOverlay();
      ui.title.hidden = true;
      ui.game.hidden = false;
      run.levelIndex = depth - 1;
      if (daily) res.def.name = 'Daily maze';
      setupLevel(res.def, { index: depth - 1, depth, key: `${daily ? 'D' : 'E'}${seed}`, optimal: res.optimal, seed });
      showLevelIntro();
      render(true);
    });
  }

  // ---------- AI report ----------
  const DIR_LABEL = { up: 'Up', down: 'Down', left: 'Left', right: 'Right' };

  function heatMarkup(h) {
    let max = 1;
    h.visits.forEach((v) => { if (v > max) max = v; });
    const cells = [];
    for (let r = 0; r < h.rows; r++) {
      for (let c = 0; c < h.cols; c++) {
        if (h.grid[r][c] === '#') { cells.push('<i class="h-wall"></i>'); continue; }
        const v = h.visits.get(r * 1000 + c) || 0;
        const tag = h.exit.r === r && h.exit.c === c ? ' h-exit' : '';
        cells.push(`<i class="h-cell${tag}" style="--v:${v ? (0.3 + 0.7 * v / max).toFixed(2) : 0}"></i>`);
      }
    }
    return `<figure class="heat"><div class="heat-grid" style="--cols:${h.cols}" aria-hidden="true">${cells.join('')}</div>` +
      `<figcaption>Where you walked on ${h.name}. Brighter tiles are where you stood most. The cyan tile is the door.</figcaption></figure>`;
  }

  function showAiReport(actions) {
    const s = model.style();
    const acc = model.accuracy(false);
    const enough = model.moves >= 12;
    const chance = model.chanceAccuracy(false);
    const runNote = run && model.runTotal >= 8 ? ` This run: ${model.accuracy(true)}%.` : '';
    const turn = s.turnBias ? `Mostly ${s.turnBias} (${s.turnBiasPct}% of your turns)` : 'Not enough turns yet';
    const hides = s.hide.shadow + s.hide.lantern;
    const hideLine = hides ? `${s.hide.shadow} in dark tiles, ${s.hide.lantern} with the lantern` : 'No escapes yet';
    let tip = 'Play a few levels and the guards will start to learn.';
    if (enough) {
      if (acc >= 60) tip = 'You are very predictable. Change your route and the guards lose their edge.';
      else if (acc >= 40) tip = 'The guards are getting a read on you. Mix up your turns.';
      else tip = 'The guards struggle to read you. Keep varying your moves.';
    }
    const node = el(`<div class="report">
      <div class="meter" role="img" aria-label="The guards predicted ${acc} percent of your moves">
        <p class="meter-num">${enough ? acc + '%' : 'Learning'}</p>
        <p class="meter-label">of your moves the guards predicted</p>
        <div class="bar" aria-hidden="true"><span style="width:${enough ? acc : 0}%"></span><i style="left:${chance}%" title="Blind guessing"></i></div>
        <p class="meter-note">${enough ? `A guard that only guessed would get about ${chance}%.` : ''}${runNote}</p>
      </div>
      <dl class="facts">
        <div><dt>Favourite direction</dt><dd>${enough ? `${DIR_LABEL[s.favourite]} (${s.favouritePct}% of moves)` : 'Not enough moves yet'}</dd></div>
        <div><dt>When you turn</dt><dd>${turn}</dd></div>
        <div><dt>How you hide</dt><dd>${hideLine}</dd></div>
        <div><dt>Moves studied</dt><dd>${s.moves} over ${s.runs} ${s.runs === 1 ? 'run' : 'runs'}</dd></div>
      </dl>
      ${lastHeat ? heatMarkup(lastHeat) : ''}
      <p class="report-tip">${tip} In Endless AI mode the guards use this to cut you off.</p>
    </div>`);
    Track.event('ai_report', { predicted: acc, moves: s.moves });
    showOverlay({ title: 'What the guards learned', body: 'The guards keep a model of how you move. This is what it says.', form: node, actions });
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
    const bd = getBestDepth();
    ui.bestDepth.textContent = bd ? `Best: level ${bd}` : 'New';
    const db = Number(LS.get(DAILY_PREFIX + dayNumber()) || 0);
    ui.dailyBest.textContent = db ? `Today's best: ${db}` : 'Same for everyone';
    ui.badgeCount.textContent = `${loadBadges().length}/${BADGES.length}`;
    renderPlayer();
    ui.start.focus({ preventScroll: true });
  }

  function startRun() {
    sfx.unlock(); // browsers only allow sound after a tap
    if (needName()) {
      askName(startRun, hideOverlay, true);
      return;
    }
    hideOverlay();
    run = { mode: 'story', levelIndex: 0, lives: MAX_LIVES, score: 0, stars: 0, hides: 0, phase: 'ready' };
    model.startRun();
    Track.event('run_start', {});
    ui.title.hidden = true;
    ui.game.hidden = false;
    loadLevel(0);
    showLevelIntro();
    render(true);
  }

  function restartLevel() {
    if (!run || run.phase === 'over' || run.phase === 'caught' || run.phase === 'loading') return;
    if (isEndless()) {
      setupLevel(lv.def, { index: lv.index, depth: lv.depth, key: lv.key, optimal: lv.optimal, seed: lv.seed });
    } else {
      loadLevel(run.levelIndex);
    }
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
    } else if (e.key === '.' || e.key === 'x' || e.key === 'X') {
      e.preventDefault();
      waitTurn();
    } else if (e.key === 'b' || e.key === 'B') {
      e.preventDefault();
      setBrain(!brainOn);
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
  ui.wait.addEventListener('pointerdown', (e) => { e.preventDefault(); waitTurn(); });
  ui.wait.addEventListener('click', (e) => { if (e.detail === 0) waitTurn(); });
  ui.brainToggle.addEventListener('click', () => setBrain(!brainOn));
  ui.howTitle.addEventListener('click', showHowAiWorks);
  ui.howGame.addEventListener('click', showHowAiWorks);
  ui.start.addEventListener('click', startRun);
  ui.startEndless.addEventListener('click', startEndless);
  ui.startDaily.addEventListener('click', startDaily);
  ui.smoke.addEventListener('click', useSmoke);
  ui.rewind.addEventListener('click', useRewind);
  ui.badges.addEventListener('click', () => showBadges());
  ui.aiReport.addEventListener('click', () => showAiReport([{ label: 'Back', primary: true, run: hideOverlay }]));
  ui.restart.addEventListener('click', restartLevel);
  ui.lantern.addEventListener('click', toggleLantern);
  ui.menu.addEventListener('click', () => {
    if (run && lv && run.phase !== 'over') Track.event(isEndless() ? 'e_quit' : 'quit', { level: lv.depth || lv.index + 1, score: run.score });
    saveModel();
    showTitle();
  });
  ui.changeName.addEventListener('click', () => askName(showTitle, hideOverlay));
  ui.feedback.addEventListener('click', () => askFeedback([{ label: 'Back to menu', primary: true, run: showTitle }]));

  // Boot.
  (function fireflies() {
    const box = $('#ambient');
    if (!box) return;
    box.innerHTML = Array.from({ length: 16 }, () => {
      const r = Math.random;
      return `<i style="--x:${(r() * 100).toFixed(1)}%;--y:${(r() * 100).toFixed(1)}%;--s:${(2 + r() * 3).toFixed(1)}px;--d:${(6 + r() * 8).toFixed(1)}s;--dl:${(-r() * 12).toFixed(1)}s;--dx:${(r() * 80 - 40).toFixed(0)}px;--dy:${(r() * -90 - 20).toFixed(0)}px"></i>`;
    }).join('');
  })();
  renderSoundButton();
  ui.best.textContent = String(getBest());
  showTitle();
})();
