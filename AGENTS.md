# docs-explorer-siyuan

## Commands

- `pnpm install`: install dependencies (uses `pnpm-workspace.yaml` `allowBuilds` for `@parcel/watcher`, `esbuild`, `sharp`).
- `pnpm run typecheck`: run `tsc --noEmit` across `src/` and `tests/`.
- `pnpm test`: run Vitest unit tests (`tests/**/*.test.ts` with `siyuan` aliased to `tests/mocks/siyuan.ts`).
- `pnpm run dev`: run `vite build --watch --mode development`, outputting `index.js`, `index.css`, and `i18n/` to repo root.
- `pnpm run build`: build production bundle into `dist/` and package flat `package.zip`.
- `pnpm run verify:package`: inspect `package.zip` central directory against `plugin.json` requirements and size caps.
- `pnpm run render:icon`: render `assets/icon.svg` to `assets/icon.png` (160x160).
- `pnpm run render:preview`: render `assets/preview.html` to `assets/preview.png` (1024x768) using host styles when available.

## Module Architecture

- `src/index.ts`: plugin entry (`DocsExplorerPlugin`), synchronous registration (`addTab`, `addTopBar`, `addCommand`, `ws-main` listener), dialog/tab container management, and lifecycle cleanup.
- `src/types.ts`: shared domain types (`ExplorerLocation`, `ExplorerEntry`, `ExplorerTabState`, `PluginSettings`, etc.).
- `src/api/siyuanApi.ts`: typed wrapper around `fetchSyncPost` for notebooks, `listDocsByPath`, `createDocWithMd`, `renameDoc`, `removeDoc`, `moveDocsByID`, `duplicateDocTree`/`duplicateDoc`, bookmarks, SQL recent/recursive search, and document detail preview.
- `src/state/settings.ts`: `DEFAULT_SETTINGS`, `normalizeSettings`, and serialized `SettingsStore` with read-back verification after `saveData`.
- `src/state/sessionState.ts`: `SessionStore` and `normalizeSessionState` for debounced persistence and restoration of tabs, history, view/sort/group state, pane toggles, and expanded navigation tree nodes.
- `src/state/explorerLogic.ts`: pure functions for tab history stacks, breadcrumb segmentation, sorting/grouping, local filtering, scoped SQL search construction, range selection, and move-target cycle validation.
- `src/state/undoManager.ts`: bounded undo stack (`UndoManager`) plus pure path helpers for reverting document/notebook explorer mutations.
- `src/state/touchLogic.ts`: pure calculations for tablet/touch pane width clamping, floating dialog touch move/resize bounds, double-tap detection, and drag auto-scroll deltas.
- `.github/workflows/ci.yml` & `.github/workflows/cd.yml`: GitHub Actions CI verification on `main`/`dev` and automated CD packaging/release on `main`.
- `src/ui/explorerWindow.ts`: Win11-layout Explorer UI component (`ExplorerWindow`) using `container.ownerDocument`, native SiYuan `--b3-*` styles, marquee selection, inline F2 rename, HTML5 drag-and-drop, and resizable navigation/details panes.
- `src/ui/contextMenu.ts`: native SiYuan `Menu` builders including the top quick-action bar, blank-area menu, sort submenu, and view submenu.
- `src/ui/settingsDialog.ts`: SiYuan native `Setting` dialog integration.
- `src/utils/format.ts`, `src/utils/logger.ts` & `src/utils/nativeWindow.ts`: `.sy` stripping, path/timestamp/byte formatting, safe SVG/emoji/dynamic icon rendering, clipboard helper, prefixed logger, and Electron `@electron/remote` standalone native window manager + `BroadcastChannel` cross-window bridge.

## Manifest & Known Constraints

- `plugin.json` targets `frontends: ["desktop", "desktop-window", "browser-desktop"]` and `minAppVersion: "3.1.0"`.
- Built-in `FileTreeFile.name` from `/api/filetree/listDocsByPath` can carry a `.sy` suffix; always normalize via `stripSyExt`.
- `vite.config.ts` asserts that `console.` remains present in the minified production bundle (`assertConsoleKept`); do not strip console calls from `src/utils/logger.ts`.
- `uninstall()` intentionally preserves `data/storage/petal/docs-explorer-siyuan/`.
