# Lantern Maze

A turn-based stealth puzzle for phones. You carry a lantern through a maze. Guards patrol, and once they spot you they hunt and try to cut you off. Hide in the dark, collect coins, and reach the door.

Built with plain HTML, CSS and JavaScript. No frameworks and no build step.

## How to play

- **Goal:** reach the door.
- **Lantern light:** you only see the tiles near your lantern. Tiles you have seen stay dimly remembered. Guards carry torches, so you always see them and where they are looking.
- **Blow out the lantern:** guards can't see you anywhere, but you only see the tiles touching you. 5 dark steps per level; it relights by itself at 0.
- **Red tiles:** a guard can see you there.
- **Dark stripes:** a hiding spot. Guards can't see you there.
- **Coins:** 10 points each.
- **When you move, the guards move.** Get caught and you lose a life.
- **Move:** swipe on the maze, tap a tile next to you, use the arrow buttons, or press the arrow keys / WASD.

## Rules

- **3 levels**, each harder than the last:
  1. Dusk Alley: one slow guard
  2. Night Patrol: two guards
  3. Blackout: three guards who see far
- **3 lives.** Each catch costs one life and sends everyone back to their start. Lose all three and it's game over.
- **3 stars per level:** escape, grab every coin, never get caught. "Replay for 3 stars" retries a cleared level with its points, stars and lives reset.
- **Scoring:** coins (10 each) + level clear (100) + 50 for a level with no catches.
- **Restart** the current level at any time. Your best score is saved in the browser.

## Game feel

- Pieces slide between tiles instead of jumping.
- Guards show **!** when they see you and **?** while they search.
- Sound effects are generated in code (no audio files), with a mute button that is remembered.
- Phones vibrate when you are caught (Android; iPhone Safari does not support vibration).
- Coins pop a "+10", walls give a small bump, and stars animate in on the level-clear screen.

## The AI: guard behavior

The guards are the AI opponent. They use rule-based search, not an external service, so the game works offline and costs nothing to run.

1. **Vision:** a guard sees you along a straight, unblocked row or column within its sight range, unless you are standing in shadow.
2. **Pattern reading:** the guard looks at your last five moves and guesses your dominant direction.
3. **Interception:** while hunting, the guard heads for the tile two steps ahead of you in that direction, cutting you off instead of chasing your current position.
4. **Search:** if the guard loses sight of you, it goes to the last place it saw you.
5. **Pathfinding:** breadth-first search around walls, one step per turn.
6. **Teamwork:** the guard that spots you radios every other guard, and they all head to where you were seen.
7. **Learning:** the game counts how often you escape a chase by hiding (dark tile or lantern out). After 2 escapes, guards on the next levels have learned the trick: when a search reaches the spot where they lost you, they go and check the dark tiles within 4 steps, and they search 2 turns longer. The level intro tells you when this happens.
8. **Hidden:** a guard can't see you on a dark tile or while your lantern is out.

## Testing

`tools/solve-levels.js` searches every sequence of moves, running the game's real guard AI (`stepGuards` in `ai.js`, the same function the game calls) after each one. It proves each level can be escaped, and that 3 stars (every coin, never caught) are possible, both with normal guards and with guards that have learned to check dark tiles. It never uses the lantern blow-out, so that is pure bonus for the player:

```bash
node tools/solve-levels.js
```

| Level | Shortest escape | Shortest 3-star run |
|---|---|---|
| 1. Dusk Alley | 11 moves | 19 moves |
| 2. Night Patrol | 14 moves | 30 moves |
| 3. Blackout | 14 moves | 26 moves |

The 3-star routes were replayed in the browser through all three levels, ending at 9 of 9 stars with no lives lost.

The solver also caught a design flaw: the first version of the third star was "never get seen", which turned out to be impossible on Levels 2 and 3. It was changed to "never get caught".

## Accessibility

- Every control is a real button with a label. Keyboard works throughout.
- Visible focus rings on all interactive elements.
- Colour is never the only cue: shadow uses hatching, vision uses stripes, guards use an eye icon, and coins and exits have distinct shapes.
- Status messages are announced to screen readers through a live region.
- Animations are turned off for users who prefer reduced motion.
- Touch targets are at least 48 px.

## Files

```
lantern-maze/
  index.html     # page structure: title screen, game screen, dialogs
  styles.css     # visual design, self-hosted fonts, responsive layout, reduced motion
  levels.js      # the three level maps and guard paths
  ai.js          # guard AI: vision, pathfinding, prediction, guard turn (stepGuards)
  game.js        # turn logic, lives, scoring, rendering, input, name and feedback forms
  track.js       # play-test logging: sends events and feedback to server.py
  server.py      # play-test server: serves the game, saves logs, shows /results
  tools/solve-levels.js  # proves each level is winnable using the real guard AI
  fonts/         # Syne (headings) and IBM Plex Sans (body), self-hosted WOFF2
  README.md
```

## Run locally and play-test

```bash
cd lantern-maze
python3 server.py
```

Then open http://localhost:8766. Testers on the same Wi-Fi open `http://<your-computer-ip>:8766` on their phones.

**What gets logged (first-cut user testing):**

- Each tester types their name before the first game.
- The game logs each run, level start, catch, level clear (stars, coins, moves, time, lantern use), win, game over and quit.
- After a run ends, the game asks four quick questions: how fun (1 to 5), were the rules clear, how the guards felt, what to change.

See everything at http://localhost:8766/results, or download `players.csv` and `feedback.csv` from there. Records are saved in `data/`, which is kept out of git because it holds testers' names.

On a static host such as Vercel there is no server, so logging switches itself off and the game plays normally.

## Publish (Vercel)

It's static files, so Vercel can host it directly:

```bash
npm install -g vercel
cd lantern-maze
vercel          # follow the prompts
vercel --prod   # publish to the live link
```
