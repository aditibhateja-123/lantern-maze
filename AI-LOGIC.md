# Lantern Maze: how the AI works

No LLM and no API key. Everything runs in the browser, so it is fast, free and works offline. The game logic is pure code (no screen), so the game and the test tools share it.

## 1. Guards that learn you (`ai.js`, `PlayerModel`)
- Every move you make is recorded: direction after your last 1 and 2 moves, what you do on each tile, how you turn, and where you hide.
- Before each move the guards guess it. The guess is scored, so the game knows how well it reads you.
- The model is saved on your phone (localStorage) and loads next time.
- **Measured:** after learning a habitual player it predicts 90% of moves. A blind guess among open directions scores about 25-50%.

## 2. Three guard levels (`iq`)
| iq | Behaviour |
|---|---|
| 1 | Simple rules: patrol, chase what it sees, search the last known spot. Story mode. |
| 2 | Uses the model: runs to the tile it predicts you will reach, and searches along your predicted route after losing you. |
| 3 | Team roles: **chaser** follows you, **blocker** goes to a tile on your shortest route to the door, **searcher** checks nearby dark tiles. |

Honest result: against a hidden habitual runner, learned guards caught 70 of 120 vs 65 of 120 for simple guards. Never worse, a small gain. The big, clear gain is prediction accuracy and the team behaviour you can see on screen (dashed markers show where a guard is heading).

## 3. AI level generator (`endless.js`, `solver.js`)
- A seeded random generator carves a maze, adds loops, then places the door, coins, dark tiles and guard patrols.
- A BFS **solver** searches every guard move and your moves to prove a safe escape exists. Levels with no escape are thrown away and regenerated.
- **Measured:** 128 of 128 generated levels verified escapable. Runs in a Web Worker so the game never freezes.

## 4. Difficulty Director (`Director`)
Reads how each level went (caught or not, extra moves vs the shortest escape, lantern use) and moves a skill score between 0 and 1. That score sets guard count, sight range, alert time, speed and guard iq for the next level. Clean play makes it harder; sloppy play makes it easier.

## 5. AI report
"What the guards learned": prediction accuracy vs blind guessing, favourite direction, turn habit, how you hide, and a heatmap of where you walked.

## Tests
`node tools/solve-levels.js` checks all story levels. `node tools/test-ai.js` runs 12 checks: generator, model, guard comparison, director, team roles and a 5,000-move fuzz test. All pass.
