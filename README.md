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
```

## Layout

| Path                           | What                                                                   |
| ------------------------------ | ---------------------------------------------------------------------- |
| `types.ts`                     | `Note`, `Task`, `Routine`, `Folder`, `Profile` — list-level entities   |
| `actions/`                     | CRUD action creators over a `StorageAdapter`, shared by both platforms |
| `storage/`                     | Storage interfaces the platforms implement (SQLite, AsyncStorage)      |
| `format/`, `theme/`, `time.ts` | Text formatting, tone/accent tokens, date helpers                      |
