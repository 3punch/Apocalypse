# DON'T LET IT LEARN

**Every mistake teaches it something.**

A complete, offline browser horror vertical slice built with Vite, TypeScript and Three.js. Explore a compact eight-room facility, recover three fuses, and escape the exit bulkhead across three escalating nights. The monster is a transparent finite-state/utility AI: it sees, hears, searches, checks hiding places, and uses weighted statistics from your actual play to make predictions between nights.

No backend, API keys, external AI service, LLM, reinforcement learning, multiplayer, or downloaded assets are required.

## Run

```bash
npm install
npm run dev
```

Open the local Vite URL (the dev server binds to `0.0.0.0`). Click **BEGIN NIGHT 1**, then click the game canvas if the browser asks for pointer lock.

Other useful commands:

```bash
npm test           # Vitest pure-logic and AI simulation tests
npm run typecheck  # strict TypeScript check
npm run build      # typecheck + production Vite build
npm run preview    # serve the production build
```

## Controls

| Input | Action |
| --- | --- |
| **W A S D** | Move |
| **Mouse** | Look (click the canvas to capture the pointer) |
| **Shift** | Sprint; faster movement creates a larger noise event |
| **E** | Collect a fuse, open/close a door, enter/leave a hiding spot, or use the exit |
| **Esc** | Pause / settings |
| **F3** | Toggle the debug overlay (off by default) |

The objective HUD shows the current room, remaining fuses, stamina, noise state, and contextual interaction prompt. The exit is the **Exit Bulkhead** at the far end of the Exit Bay. Find three fuses in distinct rooms, return there, and press **E**. Doors and hiding places are marked by their geometry and prompts.

## The three-night loop

- **Night 1** starts with no active predictions.
- Recover all three fuses and use the bulkhead to escape.
- Escaping selects adaptations from the behavior evidence gathered so far and shows a night-transition screen.
- Death preserves the learned profile. Retry restarts the current night with deterministic but different object placement and the same capped difficulty curve.
- After Night 3, escaping opens the victory screen and the final **WHAT IT LEARNED ABOUT YOU** dashboard.
- **New run** keeps weighted learned memory by default but starts a fresh night/adaptation timeline. **Erase learned behavior** removes the profile and saved run progress while preserving settings.

Progress, settings, and behavior are stored under versioned `localStorage` keys prefixed with `dont-let-it-learn:v1:`. If storage is unavailable, the save manager falls back to memory for that page session. The game saves at night events and periodically during play.

## Monster behavior

The monster has one body and one navgraph-driven controller. Its readable states are:

1. **Patrol** — walks between room/door nav nodes.
2. **Investigate sound** — walks to the origin of a noise event.
3. **Chase** — follows a visible player using line of sight and a 105° field of view.
4. **Search last known** — searches around the last legitimately seen/heard position.
5. **Check hiding spots** — inspects a queue of spots, with a warning before discovery.
6. **Predict/intercept** — walks to a learned choke point or preferred door and waits there briefly.
7. **Cooldown/reposition** — moves away after a wrong prediction or an ended search.

It does **not** read the player's current position through walls, teleport during play, or spawn in the player's view. Monster spawn candidates are filtered by path and Euclidean distance from the player spawn. It opens doors while walking, makes audible footsteps/door sounds, and has a maximum exit-bay loiter time. Visible contact or a completed hiding-spot inspection causes death.

### Adaptations and counterplay

Adaptations are selected only at a night boundary, never in response to instant current-night behavior. Weighted evidence decays by `0.72` at each new night and individual weights are capped at `12`. At most two targeted adaptations activate per night.

- **Favorite hiding spot** — requires at least 3 entries, weight ≥ 2, and at least 42% of hiding weight. The monster checks that spot first and lingers longer there.
- **Route prediction** — requires at least 3 crossings, weight ≥ 3, and at least 28% of route weight. The monster walks to the choke point; it never teleports there.
- **Door/exit preference** — a door needs at least 2 openings and weight ≥ 2. Repeated exit-bay approaches provide a separate fallback target. Visits are finite.
- **Wider patrol sweep** — the mild fallback when no habit meets the thresholds. It slightly improves hearing/patrol coverage without inventing a player-specific habit.

**Deliberate deception:** use lockers repeatedly on an early night to teach a locker preference. On the next night, avoid lockers and use another route or hiding type. The monster acts on its old evidence, checks the wrong place, and pays a cooldown/repositioning cost. Habits do not instantly rewrite themselves during the current night.

## Dashboard

The dashboard is generated from the saved `BehaviorProfile`, not random text. It includes:

- favorite hiding spot, entries, time, share, and hiding-type preference;
- most common route/choke point and noisy-route information;
- sprint/walk time, burst count, and sprint ratio;
- preferred door and exit-approach evidence;
- deaths, escapes, hiding entries, sprint time, and door activity per night;
- activated adaptations with their evidence-based reasons;
- a timeline of escapes, deaths, adaptations, and wrong predictions.

If evidence is insufficient, the dashboard says so rather than inventing a habit.

## Code organization

```text
src/
  config.ts                 central movement, perception, learning and audio tunables
  types.ts                  shared pure data types
  core/
    rng.ts                  seeded RNG and run/seed helpers
    geometry.ts             vectors, AABBs, LOS segment tests and collision movement
    BehaviorTracker.ts      aggregated weighted statistics, decay and evidence getters
    AdaptationManager.ts    evidence-gated adaptation selection and descriptions
    Perception.ts           noise events, hearing and LOS/FOV visibility
    MonsterBrain.ts         non-omniscient FSM/utility monster controller
    GameState.ts            nights, placement, retries, escapes and persistence
    SaveManager.ts          versioned localStorage + memory fallback
  world/
    WorldMap.ts             eight rooms, walls, doors, hiding spots and fuse candidates
    NavGraph.ts             room/door graph, A* and path smoothing
  game/
    InputController.ts      keyboard and pointer-lock mouse input
    PlayerController.ts     movement, interactions, hiding and behavior recording
    GameRenderer.ts         primitive-only Three.js PSX-style renderer
    AudioManager.ts         procedural WebAudio cues and ambience
  ui/
    UIController.ts         title, tutorial, HUD, pause, death, transitions, victory, dashboard
    styles.css              responsive dark interface and HUD
  main.ts                   game loop and screen/state integration
tests/                      deterministic pure-logic and simulation tests
```

Learning and world logic deliberately have no Three.js or DOM imports, so they can be tested in Node. Rendering, audio, and DOM screens are integrated only by `main.ts`.

## Debug mode

Debug is **off by default**. Press **F3** during play or enable **Debug overlay** in pause settings. The overlay shows the monster FSM state, goal, position, last known position, current sight/hearing result, active adaptations, leading hiding/route statistics, and noise-event count. It is a diagnostic view, not a second AI system.

## Verification

The following checks were run in this workspace:

- `npm test` — 8 test files, 28 tests passing, including behavior aggregation, thresholds, recency, adaptation selection, deliberate deception/wrong-prediction costs, perception, saves/reset, three-night progression, player interactions, and monster FSM transitions.
- `npm run typecheck` — passing.
- `npm run build` — passing production build (Vite reports only its large-chunk warning for Three.js).
- Vite dev server started successfully and returned HTTP 200 for the app; the production preview also returned HTTP 200 for its HTML and JavaScript assets.

No manual end-to-end browser playthrough is claimed; balance and pointer-lock behavior should still be checked in a desktop browser.

## Known limitations

- One hand-authored compact map; maps are not procedural.
- Desktop keyboard/mouse and pointer lock are the intended input; touch/mobile controls are not implemented.
- Visuals are intentionally simple primitives and procedural audio; there are no external art/audio assets.
- The monster uses the supplied navgraph, while the player uses direct keyboard movement and collision sliding.
- Save data is local to the browser profile. Clearing site data removes it; blocked storage uses only the in-memory fallback.
- Audio starts after a user gesture, as required by browser autoplay policies.
- The production bundle includes Three.js and triggers Vite's informational chunk-size warning; this does not affect functionality.
