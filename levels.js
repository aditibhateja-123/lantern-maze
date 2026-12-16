// Lantern Maze levels.
// Map legend: '#' wall, '.' floor, 'P' start, 'E' exit, 'C' coin, 'S' shadow (hidden from guards).
// guards.path: patrol waypoints [row, col]. guardSpeed: 1 = moves every turn, 0.5 = every other turn.
// Every level is checked winnable by tools/solve-levels.js.
const LEVELS = [
  {
    name: 'Dusk Alley',
    intro: 'One sleepy guard. You can only see near your lantern, so explore carefully.',
    sightRange: 3,
    alertTurns: 4,
    guardSpeed: 0.5,
    map: [
      '#######',
      '#P...C#',
      '#.#.#.#',
      '#.#S..#',
      '#C....#',
      '#.###.#',
      '#S..C.#',
      '#.#.#.#',
      '#...#E#',
    ],
    guards: [{ path: [[4, 3], [4, 5]] }],
  },
  {
    name: 'Night Patrol',
    intro: 'Two guards. If one spots you, it radios the other.',
    // Eased after play-tests (Dec 16): every tester ran out of lives here.
    sightRange: 3,
    alertTurns: 3,
    guardSpeed: 1,
    map: [
      '#########',
      '#P.C....#',
      '#.#.###.#',
      '#.#...#C#',
      '#S#.#.#.#',
      '#...#..S#',
      '###.#.###',
      '#C..S...#',
      '#.###.#.#',
      '#...C.#E#',
      '#########',
    ],
    guards: [{ path: [[5, 2], [5, 3]] }, { path: [[7, 5], [7, 7]] }],
  },
  {
    name: 'Blackout',
    intro: 'Three guards who see far. Save your dark steps for when you need them.',
    sightRange: 5,
    alertTurns: 6,
    guardSpeed: 1,
    map: [
      '#########',
      '#P.C#...#',
      '#.#.#.#.#',
      '#.#.S.#.#',
      '#...#.#.#',
      '#.#.#..C#',
      '#.#.#.#.#',
      '#C..#.S.#',
      '#.#.#.#.#',
      '#.....#E#',
      '#########',
    ],
    guards: [
      { path: [[1, 5], [1, 7]] },
      { path: [[7, 1], [7, 3]] },
      { path: [[9, 1], [9, 5]] },
    ],
  },
];
