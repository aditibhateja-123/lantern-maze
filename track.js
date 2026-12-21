// Play-test logging: who played, how far they got, and their feedback.
// Sends small JSON records to server.py (/api/event, /api/feedback).
// If there is no server (for example a static host), sending fails quietly
// and the game is not affected.
window.Track = (() => {
  'use strict';

  // Some browsers and in-app viewers block storage. Never let that stop the game.
  const mem = new Map();
  const store = {
    get(k) {
      try { const v = localStorage.getItem(k); if (v !== null) return v; } catch (e) { /* blocked */ }
      return mem.has(k) ? mem.get(k) : null;
    },
    set(k, v) {
      mem.set(k, String(v));
      try { localStorage.setItem(k, v); } catch (e) { /* blocked */ }
    },
  };

  const NAME_KEY = 'lanternmaze_name';
  const PLAYER_KEY = 'lanternmaze_player';

  const randomId = () => Math.random().toString(36).slice(2, 10);

  let player = store.get(PLAYER_KEY);
  if (!player) {
    player = randomId();
    store.set(PLAYER_KEY, player);
  }
  const session = randomId(); // one per page load

  const device = {
    w: window.innerWidth,
    h: window.innerHeight,
    touch: 'ontouchstart' in window || navigator.maxTouchPoints > 0,
    mobile: /Android|iPhone|iPad|iPod/i.test(navigator.userAgent),
  };

  function name() {
    return store.get(NAME_KEY) || '';
  }

  function setName(value) {
    const clean = String(value || '').trim().slice(0, 40);
    // A different name on the same phone is a different person, so give them their own row.
    if (clean && clean !== name()) {
      player = randomId();
      store.set(PLAYER_KEY, player);
    }
    if (clean) store.set(NAME_KEY, clean);
    return clean;
  }

  function send(path, data) {
    const body = JSON.stringify({
      player,
      session,
      name: name(),
      at: new Date().toISOString(),
      device,
      ...data,
    });
    try {
      fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
      }).catch(() => {});
    } catch (e) {
      /* no server: ignore */
    }
  }

  return {
    name,
    setName,
    event: (type, data) => send('api/event', { type, ...data }),
    feedback: (answers) => send('api/feedback', { answers }),
  };
})();
