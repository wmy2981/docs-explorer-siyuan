import type {DocOpenMode, ExplorerLocation, NativeWindowBounds} from "../types";

export const STANDALONE_QUERY_KEY = "deStandalone";
export const STANDALONE_LOC_QUERY_KEY = "deLoc";
export const BRIDGE_CHANNEL_NAME = "docs-explorer-siyuan-window-bridge";

export const NATIVE_WINDOW_MIN_WIDTH = 680;
export const NATIVE_WINDOW_MIN_HEIGHT = 460;
export const NATIVE_TABBAR_HEIGHT = 38;

export type NativeTitleBarMode = "none" | "overlay" | "mac" | "custom";

export interface DisplayWorkArea {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface RemoteWebContentsLike {
    id?: number;
    userAgent?: string;
    session?: unknown;
    isDestroyed?: () => boolean;
    on?: (event: string, listener: (...args: unknown[]) => void) => void;
    removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
}

export interface RemoteBrowserWindowLike {
    webContents?: RemoteWebContentsLike;
    loadURL: (url: string) => Promise<void> | void;
    show: () => void;
    hide?: () => void;
    focus: () => void;
    restore?: () => void;
    minimize?: () => void;
    maximize?: () => void;
    unmaximize?: () => void;
    close?: () => void;
    destroy?: () => void;
    center?: () => void;
    isDestroyed: () => boolean;
    isMinimized?: () => boolean;
    isMaximized?: () => boolean;
    isFullScreen?: () => boolean;
    isAlwaysOnTop?: () => boolean;
    setAlwaysOnTop?: (flag: boolean, level?: string) => void;
    setTitleBarOverlay?: (options: {color?: string; symbolColor?: string; height?: number}) => void;
    getBounds?: () => {x: number; y: number; width: number; height: number};
    on?: (event: string, listener: (...args: unknown[]) => void) => void;
    once?: (event: string, listener: (...args: unknown[]) => void) => void;
    removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
    removeAllListeners?: (event?: string) => void;
}

export interface ElectronRemoteLike {
    BrowserWindow?: new (options: Record<string, unknown>) => RemoteBrowserWindowLike;
    screen?: {
        getCursorScreenPoint?: () => {x: number; y: number};
        getDisplayNearestPoint?: (point: {x: number; y: number}) => {workArea: DisplayWorkArea};
        getPrimaryDisplay?: () => {workArea: DisplayWorkArea};
        getAllDisplays?: () => Array<{workArea: DisplayWorkArea}>;
    };
    shell?: {
        openExternal?: (url: string) => Promise<void> | void;
    };
    getCurrentWindow?: () => RemoteBrowserWindowLike | null | undefined;
    getCurrentWebContents?: () => RemoteWebContentsLike | null | undefined;
    require?: (moduleName: string) => unknown;
    process?: {platform?: string};
}

export interface ElectronRequireWindow {
    require?: (moduleName: string) => unknown;
    process?: {platform?: string};
}

export interface WindowControlsOverlayLike extends EventTarget {
    readonly visible: boolean;
    getTitlebarAreaRect?: () => {x: number; y: number; width: number; height: number};
}

export type ExplorerBridgeMessage =
    | {type: "open-doc"; docId: string; mode: DocOpenMode; focusMain?: boolean}
    | {type: "reveal-in-tree"; id: string}
    | {type: "open-scoped-search"; idPath: string[]; hPath: string; hasReplace: boolean}
    | {type: "open-flashcard-review"; targetType: "notebook" | "doc"; id: string; title: string}
    | {type: "open-in-workspace-tab"; location?: ExplorerLocation}
    | {type: "navigate"; location: ExplorerLocation}
    | {type: "window-bounds-updated"; bounds: NativeWindowBounds}
    | {type: "settings-updated"};

export interface NativeWindowOpenOptions {
    title: string;
    initialLocation?: ExplorerLocation;
    savedBounds?: NativeWindowBounds | null;
    onBoundsChange?: (bounds: NativeWindowBounds, closing: boolean) => void;
    onFocusNavigate?: (location: ExplorerLocation) => void;
}

export interface StandaloneWindowController {
    readonly titleBarMode: NativeTitleBarMode;
    isMaximized: () => boolean;
    isAlwaysOnTop: () => boolean;
    minimize: () => void;
    toggleMaximize: () => void;
    toggleAlwaysOnTop: () => boolean;
    close: () => void;
    syncOverlay: () => void;
    dispose: () => void;
}
