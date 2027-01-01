[English](./README.md) · [简体中文](./README.zh-CN.md) · [繁體中文](./README.zh-TW.md)

# Docs Explorer for SiYuan

A Windows 11 Explorer-style document manager plugin for [SiYuan Note](https://b3log.org/siyuan), built natively on SiYuan's UI design system (`--b3-*` theme variables, built-in icons, and native dialogs/menus).

![Preview](https://gcore.jsdelivr.net/gh/wmy2981/docs-explorer-siyuan@main/assets/preview.png)

## Features

- **Workspace Tab, Floating Window & Independent Native Window (Desktop)**: Open Docs Explorer via the top bar icon, its right-click menu, or the Command Palette (`Open Docs Explorer`, `Open in Workspace Tab`, `Open in Floating Window`, `Open in Independent Window`, `Explorer Settings`). Workspace tab mode uses SiYuan's native tabs directly, the floating dialog provides a Win11 multi-tab strip and maximizes cleanly below SiYuan's top bar, and on Electron desktop builds you can launch a true standalone OS native window with integrated title bar controls, always-on-top pinning, single-instance reuse, and remembered multi-monitor bounds (automatically hidden or degraded to a workspace tab where unavailable).
- **Session Memory & Restore**: Automatically remembers your last tabs, navigation history, view/sort/group layout, search scope, expanded tree nodes, pane visibility, and dialog maximize state (configurable and resettable in settings).
- **Windows 11 24H2 Explorer Layout**:
  - **Built-in Multi-Tab Strip (Floating / Independent Window)**: Create, switch, close, and middle-click close tabs, each keeping its own navigation history, sort order, and view mode. Can be toggled off in settings; independent native windows integrate native caption controls, draggable titlebar areas, and an always-on-top pin toggle.
  - **Navigation & Address Bar**: Back, forward, history dropdown, up one level, refresh, clickable breadcrumb segments with inline child-folder dropdown menus, editable address bar (`Ctrl+L`) with live path autocomplete, `Tab` completion, direct notebook/doc paths (supporting `/` or `\`, `.sy`, optional Workspace prefix), SiYuan block ID / `siyuan://blocks/<id>` lookup, and scoped search (`Ctrl+F`) supporting both recursive search and current-folder instant filtering with quick clear.
  - **Command Bar**: New document / child document / daily note / notebook, cut, copy, paste, rename, open, copy SiYuan link, undo (`Ctrl+Z`), delete, sort & group menu, view layout switcher, more actions, and details pane toggle.
  - **Resizable Navigation Pane**: Home, Quick Access (user-pinned notebooks/docs), and This Workspace (all notebooks with lazy-loaded expandable document trees and drag-and-drop targets).
  - **8 View Modes, Grouping & Resizable Columns**: Extra large / Large / Medium / Small icons, List, Details (with clickable column sorting plus draggable and double-click auto-fit/reset column widths persisted across sessions), Tiles, and Content views, plus compact spacing and grouping by type or modified date (also supported on Home along with inline rename).
  - **Customizable Document Opening**: Supports 6 open modes (New tab, Replace current tab, Split right, Split bottom, New window on desktop, and Preview). Configure primary and secondary open modes independently for Workspace Tab, Floating Window, and Independent Native Window modes inside the collapsible settings group (on browser-desktop, `New window` automatically falls back to `New tab` at runtime without overwriting saved desktop settings). Double-clicking a document with child documents enters its child list by default (configurable in settings).
  - **Details & Preview Pane**: Collapsible and resizable right pane displaying document properties, tags, reference count, and a read-only Markdown summary preview.
  - **Home View**: Three collapsible sections — Quick Access (pinned items), Favorites (synced from SiYuan bookmarks), and Recent Documents.
- **Productivity, Touch Support & Context Menus**:
  - Multi-selection via click, `Ctrl+Click`, `Shift+Click`, marquee box selection, and touch multi-select toggle.
  - Full tablet/touch support for pane splitters, floating dialog move/resize, long-press drag-and-drop moving, double-tap navigation, and persistent touch context menus.
  - Built-in Undo (`Ctrl+Z` or blank-area **Undo**) across rename, move, reorder, create, paste, duplicate, delete rollback, icon changes, quick-access pinning, and notebook open/close.
  - Native file-tree drag-and-drop sorting when sorted by **File tree order** (syncs directly to SiYuan's document tree for sibling documents and notebooks), plus native-style right-click context menus (undo, redo, cut, copy, paste, delete, select all) across all explorer inputs.
  - Full native SiYuan file-tree context menu actions: inline `F2` rename, copy-as variants (SiYuan link, block ref/embed, URL, readable path, doc ID, Markdown), duplicate & duplicate tree, target picker move dialog, change icon, flashcard review, scoped search & replace, reveal in SiYuan file tree, import (`.sy.zip` / Markdown `.zip`), export (`.sy.zip`, Markdown, save as template, PDF/HTML/DOCX/LaTeX/RTF/EPUB), notebook configuration & sort order, delete document/notebook with confirmation, and native Properties (`Alt+Enter`).

## Supported Platforms

- `desktop`, `desktop-window`, `browser-desktop` (SiYuan `>= 3.1.0`)

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Alt+Cmd/Ctrl+E` | Open Docs Explorer (configured default container) |
| `Shift+Alt+E` | Open Docs Explorer in floating window |
| `F5` / `Ctrl+R` | Refresh current view |
| `F2` | Rename selected notebook or document inline |
| `Alt+Enter` | Open properties for selected document or notebook |
| `Delete` | Delete selected documents (with confirmation) |
| `Enter` | Enter child list or open selected document |
| `Backspace` / `Alt+↑` | Go up one level |
| `Alt+←` / `Alt+→` | Back / Forward |
| `Ctrl+A` | Select all visible items |
| `Ctrl+Z` | Undo last explorer action |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / Cut / Paste documents |
| `Ctrl+L` | Edit address path |
| `Ctrl+F` | Focus search box |
| `Ctrl+T` / `Ctrl+W` | Open / close built-in explorer tab |

## Settings

Organized into categorized tabs with cross-language search (`en`, `zh-CN`, `zh-TW`), collapsible groups, and support for SiYuan's standalone settings window (SiYuan 3.8.7+):

- **General & Startup**: Default window mode (Workspace Tab / Floating Window / Independent Window on Desktop), Top bar icon position (Left default / Right plugins area), Default start location (Home / This Workspace), and Remember last full state (with one-click reset).
- **Layout**: Show built-in Win11 tab bar, Show navigation pane, Show details pane by default, Show bottom status bar, Show inline row quick actions.
- **Interaction & Open**: Double-click behavior on parent documents, Close floating window after opening doc, Default search scope (recursive or local filter), and inline collapsible Document open modes (primary/secondary per window container with one-click reset).
- **View & Sorting**: Default view layout, Compact view, Show hidden documents, Home recent items limit (8–100), Default sort field & direction, Default grouping, and Show parent docs before leaf docs.
- **Data & Management**: Export settings JSON, Import settings JSON (compatible with legacy flat `settings.json`), and Reset all settings to defaults (without affecting pinned items, pane/column widths, or saved sessions).

## Limitations

- Designed for desktop and desktop browser layouts; mobile frontends are not targeted.
- Independent native window mode relies on `@electron/remote` exposed by the SiYuan Electron desktop runtime; on browser-desktop or runtimes without it, the entry is hidden and falls back to opening in a workspace tab.
- Copying a document with child documents uses `/api/filetree/duplicateDocTree` when supported by the kernel and falls back to single-document duplication on older kernel builds.

## Development & Manual Verification

```bash
pnpm install
pnpm run typecheck
pnpm test
pnpm run build
pnpm run verify:package
```

To test locally in SiYuan, symlink or copy the `dist/` output directory (or run `pnpm run dev` in a development workspace plugin directory) into `<workspace>/data/plugins/docs-explorer-siyuan` and enable the plugin in SiYuan Settings -> Marketplace -> Downloaded.

## License

[MIT](./LICENSE)
