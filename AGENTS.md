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

- `src/index.ts` & `src/plugin/`: plugin entry (`DocsExplorerPlugin`), synchronous registration (`addTab`, `addTopBar`, `addCommand`, `ws-main` listener), lifecycle cleanup, plus modular host adapters in `src/plugin/` (`hostHelpers.ts`, `dialogHost.ts`, `standaloneHost.ts`).
- `src/index.scss` & `src/styles/`: modular SCSS stylesheets split by UI region (`_tokens.scss`, `_tabbar.scss`, `_navbar.scss`, `_commandbar.scss`, `_workspace.scss`, `_main-pane.scss`, `_views.scss`, `_home.scss`, `_details-pane.scss`, `_statusbar.scss`, `_overlays.scss`, `_responsive.scss`).
- `src/types.ts`: shared domain types (`ExplorerLocation`, `ExplorerEntry`, `ExplorerTabState`, `PluginSettings`, etc.).
- `src/api/`: domain-split SiYuan API wrappers (`client.ts`, `notebookApi.ts`, `docApi.ts`, `searchApi.ts`, `transferApi.ts`) re-exported through `src/api/siyuanApi.ts`.
- `src/state/settings.ts` & `src/state/settingsSchema.ts`: settings schema, categories, legacy flat `settings.json` migration, `SingleFileConfigStore`-backed `SettingsStore`, and separate `ui-state.json` persistence for pinned items and pane/column widths.
- `src/state/sessionState.ts`: `SessionStore` and `normalizeSessionState` for debounced persistence and restoration of tabs, history, view/sort/group state, pane toggles, and expanded navigation tree nodes.
- `src/state/explorerLogic.ts`: pure functions for tab history stacks, breadcrumb segmentation, sorting/grouping, local filtering, scoped SQL search construction, range selection, and move-target cycle validation.
- `src/state/undoManager.ts`: bounded undo stack (`UndoManager`) plus pure path helpers for reverting document/notebook explorer mutations.
- `src/state/touchLogic.ts`: pure calculations for tablet/touch pane width clamping, floating dialog touch move/resize bounds, double-tap detection, and drag auto-scroll deltas.
- `.github/workflows/ci.yml` & `.github/workflows/cd.yml`: GitHub Actions CI verification on `main`/`dev` and automated CD packaging/release on `main`.
- `src/ui/explorerWindow.ts` & `src/ui/explorer/`: Win11-layout Explorer coordinator (`ExplorerWindow`) delegating to focused modules (`types.ts`, `context.ts`, `tabBarRenderer.ts`, `navBarRenderer.ts`, `commandBarRenderer.ts`, `navPaneRenderer.ts`, `mainPaneRenderer.ts`, `detailsAndStatusRenderer.ts`, `interactions.ts`, `touchGestures.ts`, `notebookOperations.ts`, `docOperations.ts`, `hostActions.ts`).
- `src/ui/contextMenu.ts` & `src/ui/contextMenu/`: native SiYuan `Menu` builders split into `types.ts`, `helpers.ts`, `submenus.ts`, and `menus.ts`, re-exported via `src/ui/contextMenu.ts`.
- `src/ui/settingsDialog.ts`: `@wmy2981/plugin-settings-panel-siyuan` `SettingsPanel` integration (categorized tabs, cross-language search, standalone settings window support, JSON export/import/reset).
- `src/window/` & `src/utils/nativeWindow.ts`: Electron `@electron/remote` standalone native window subsystem (`types.ts`, `platform.ts`, `bridge.ts`, `manager.ts`, `controller.ts`) re-exported via `src/utils/nativeWindow.ts`.
- `src/utils/format.ts` & `src/utils/logger.ts`: `.sy` stripping, path/timestamp/byte formatting, safe SVG/emoji/dynamic icon rendering, clipboard helper, and prefixed logger.

## Manifest & Known Constraints

- `plugin.json` targets `frontends: ["desktop", "desktop-window", "browser-desktop"]`, `settingsWindow: true`, and `minAppVersion: "3.1.0"`.
- Built-in `FileTreeFile.name` from `/api/filetree/listDocsByPath` can carry a `.sy` suffix; always normalize via `stripSyExt`.
- `vite.config.ts` asserts that `console.` remains present in the minified production bundle (`assertConsoleKept`); do not strip console calls from `src/utils/logger.ts`.
- `uninstall()` intentionally preserves `data/storage/petal/docs-explorer-siyuan/`.
