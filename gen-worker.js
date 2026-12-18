// Builds Endless AI levels off the main thread, so the game never freezes while the
// AI searches. The game falls back to doing the same work on the main thread if
// workers are unavailable.
importScripts('ai.js?v=18', 'solver.js?v=18', 'endless.js?v=18');

self.onmessage = function (e) {
  const { seed, depth, skill } = e.data;
  self.postMessage(generateLevel(seed, depth, skill));
};
