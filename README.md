# kaori-core

Platform-free TypeScript shared by [kaori-app](../kaori-app) (React Native) and
[kaori-desktop](../kaori-desktop) (Tauri + React). No React, no DOM, no React
Native — anything that touches a screen or a database belongs in the platforms.

## Build

`dist/` is **gitignored and not committed**, and `package.json` points `main` at
`dist/index.js`, so a fresh clone cannot resolve this package until it is built.
Both dev scripts build it first for that reason.

```bash
npm run build     # tsc
npm run dev       # tsc --watch
npm test          # build, then node --test over test/*.test.js
```

## Tests

`test/` runs on `node:test` — no framework, no dependency. It covers the canvas
scene model, which is where the logic that would otherwise be untestable inside
a renderer lives: geometry and hit-testing, transforms, text binding, frames,
arrow binding, the reducer, and serialization.

Run them before touching `src/canvas/`. They exist because these behaviours are
tedious to verify by hand on two platforms and easy to break from either.

## Layout

| Path                           | What                                                                   |
| ------------------------------ | ---------------------------------------------------------------------- |
| `types.ts`                     | `Note`, `Task`, `Routine`, `Folder`, `Canvas` — list-level entities    |
| `actions/`                     | CRUD action creators over a `StorageAdapter`, shared by both platforms |
| `storage/`                     | Storage interfaces the platforms implement (SQLite, AsyncStorage)      |
| `canvas/`                      | The scene model and interaction state machine — see below              |
| `format/`, `theme/`, `time.ts` | Text formatting, tone/accent tokens, date helpers                      |

## canvas/

The drawing model. `sceneReducer.ts` is the interaction state machine both
platforms dispatch into; `gestures/` holds one module per gesture with the
press-precedence order expressed as data in `gestures/index.ts`.

Its governing idea is **derive, don't store**: a relationship keeps an identity
and everything positional is recomputed at the reducer boundary, so no code path
can leave one stale. Bound text, arrow endpoints, frame membership and elbow
waypoints all work this way.

Frame membership is the one thing deliberately _not_ reconciled continuously —
it settles when a gesture ends, so a frame dragged across the canvas doesn't
capture and clip whatever it sweeps past.

`contrast.ts` decides when a label needs dark text, from the fill _token_ rather
than a resolved colour, so neither renderer needs a concrete palette to use it.

Full documentation: [../kaori-app/docs/canvas.md](../kaori-app/docs/canvas.md).
