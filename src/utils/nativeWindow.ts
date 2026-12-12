import type {ExplorerLocation, NativeWindowBounds} from "../types";
import type {DocOpenMode} from "../ui/contextMenu";
import {logger} from "./logger";

export const STANDALONE_QUERY_KEY = "deStandalone";
export const STANDALONE_LOC_QUERY_KEY = "deLoc";
export const BRIDGE_CHANNEL_NAME = "docs-explorer-siyuan-window-bridge";

export const NATIVE_WINDOW_MIN_WIDTH = 680;
export const NATIVE_WINDOW_MIN_HEIGHT = 460;
export const NATIVE_TABBAR_HEIGHT = 38;
const REVEAL_FALLBACK_MS = 300;
const BOUNDS_SAVE_DEBOUNCE_MS = 260;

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

interface ElectronRequireWindow {
    require?: (moduleName: string) => unknown;
    process?: {platform?: string};
}

interface WindowControlsOverlayLike extends EventTarget {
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

/** 获取宿主注入的 `@electron/remote`（仅桌面 Electron 环境可用，其他环境安全返回 null）。 */
export function getElectronRemote(win: Window = window): ElectronRemoteLike | null {
    try {
        const ua = win.navigator?.userAgent || "";
        if (!ua.includes("Electron")) {
            return null;
        }
        const req = (win as unknown as ElectronRequireWindow).require;
        if (typeof req !== "function") {
            return null;
        }
        const remote = req("@electron/remote") as ElectronRemoteLike | null | undefined;
        if (!remote || typeof remote.BrowserWindow !== "function") {
            return null;
        }
        return remote;
    } catch {
        return null;
    }
}

/** 运行时检测当前桌面端是否支持通过 `@electron/remote` 打开独立原生窗口。 */
export function isNativeElectronWindowSupported(win: Window = window): boolean {
    return getElectronRemote(win) !== null;
}

/** 获取当前桌面平台标识（win32 / darwin / linux 等）。 */
export function detectDesktopPlatform(win: Window = window, remote?: ElectronRemoteLike | null): string {
    const fromRemote = remote?.process?.platform;
    if (typeof fromRemote === "string" && fromRemote) {
        return fromRemote;
    }
    const fromWin = (win as unknown as ElectronRequireWindow).process?.platform;
    if (typeof fromWin === "string" && fromWin) {
        return fromWin;
    }
    const navPlatform = (win.navigator?.platform || "").toUpperCase();
    if (navPlatform.includes("MAC")) {
        return "darwin";
    }
    if (navPlatform.includes("WIN")) {
        return "win32";
    }
    return "linux";
}

function getZoomFactorSafe(win: Window): number {
    try {
        const req = (win as unknown as ElectronRequireWindow).require;
        if (typeof req === "function") {
            const electron = req("electron") as {webFrame?: {getZoomFactor?: () => number}} | null | undefined;
            const factor = electron?.webFrame?.getZoomFactor?.();
            if (typeof factor === "number" && Number.isFinite(factor) && factor > 0) {
                return factor;
            }
        }
    } catch {
        // 忽略无法读取缩放倍率的场景
    }
    return 1;
}

function clampByte(n: number): number {
    return Math.min(255, Math.max(0, Math.round(n)));
}

/** 将常见 CSS 颜色（#rgb/#rrggbb/#rrggbbaa/rgb()/rgba()）转为 `#rrggbb` 供 Electron 窗口背景使用。 */
export function normalizeHexColor(raw: string, fallback: string): string {
    const trimmed = raw.trim();
    const shortHex = trimmed.match(/^#([0-9a-f]{3})$/i);
    if (shortHex) {
        const [r, g, b] = shortHex[1].split("");
        return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    const fullHex = trimmed.match(/^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i);
    if (fullHex) {
        return `#${fullHex[1]}`.toLowerCase();
    }
    const rgbMatch = trimmed.match(/^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i);
    if (rgbMatch) {
        const toHex = (val: string) => clampByte(Number(val)).toString(16).padStart(2, "0");
        return `#${toHex(rgbMatch[1])}${toHex(rgbMatch[2])}${toHex(rgbMatch[3])}`;
    }
    return fallback;
}

/** 将 CSS 颜色归一化为 `titleBarOverlay.symbolColor` 接受的 `#rrggbb` 或 `rgba(...)`。 */
export function normalizeOverlaySymbolColor(raw: string, fallback: string): string {
    const trimmed = raw.trim();
    const rgbaMatch = trimmed.match(
        /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)$/i,
    );
    if (rgbaMatch) {
        const r = clampByte(Number(rgbaMatch[1]));
        const g = clampByte(Number(rgbaMatch[2]));
        const b = clampByte(Number(rgbaMatch[3]));
        const a = rgbaMatch[4] === undefined ? 1 : Math.min(1, Math.max(0, Number(rgbaMatch[4])));
        return `rgba(${r}, ${g}, ${b}, ${a})`;
    }
    return normalizeHexColor(trimmed, fallback);
}

/** 读取当前文档的主题模式、背景色、前景色与标题栏控件图标色。 */
export function resolveThemeAppearance(doc: Document): {
    themeMode: "light" | "dark";
    backgroundColor: string;
    foregroundColor: string;
    symbolColor: string;
} {
    const attrMode = doc.documentElement?.getAttribute("data-theme-mode");
    const themeMode: "light" | "dark" = attrMode === "dark" ? "dark" : "light";
    const defaultBg = themeMode === "dark" ? "#1e1e1e" : "#ffffff";
    const defaultFg = themeMode === "dark" ? "#d4d4d4" : "#222222";
    const defaultSymbol = themeMode === "dark" ? "#d4d4d4" : "#444444";

    try {
        const style = doc.defaultView?.getComputedStyle(doc.documentElement);
        const rawBg = style?.getPropertyValue("--b3-theme-background") || "";
        const rawFg = style?.getPropertyValue("--b3-theme-on-background") || "";
        const rawSurfaceFg = style?.getPropertyValue("--b3-theme-on-surface") || rawFg;
        return {
            themeMode,
            backgroundColor: normalizeHexColor(rawBg, defaultBg),
            foregroundColor: normalizeHexColor(rawFg, defaultFg),
            symbolColor: normalizeOverlaySymbolColor(rawSurfaceFg, defaultSymbol),
        };
    } catch {
        return {
            themeMode,
            backgroundColor: defaultBg,
            foregroundColor: defaultFg,
            symbolColor: defaultSymbol,
        };
    }
}

function isValidExplorerLocation(raw: unknown): raw is ExplorerLocation {
    if (!raw || typeof raw !== "object") {
        return false;
    }
    const r = raw as Record<string, unknown>;
    switch (r.kind) {
        case "home":
        case "workspace":
            return true;
        case "notebook":
            return typeof r.notebookId === "string" && r.notebookId.trim().length > 0;
        case "doc":
            return (
                typeof r.notebookId === "string"
                && r.notebookId.trim().length > 0
                && typeof r.docId === "string"
                && r.docId.trim().length > 0
                && typeof r.docPath === "string"
                && r.docPath.trim().length > 0
            );
        case "search":
            return typeof r.query === "string" && isValidExplorerLocation(r.scope);
        default:
            return false;
    }
}

/** 构造独立原生窗口加载的思源 `window.html` URL，保留远端内核标记并透传首帧主题色。 */
export function buildStandaloneWindowUrl(
    currentHref: string,
    options: {
        themeMode: "light" | "dark";
        backgroundColor: string;
        foregroundColor: string;
        initialLocation?: ExplorerLocation;
    },
): string {
    const currentUrl = new URL(currentHref);
    const targetUrl = new URL("/stage/build/app/window.html", currentUrl.origin);
    if (currentUrl.searchParams.get("remote") === "1") {
        targetUrl.searchParams.set("remote", "1");
    }
    targetUrl.searchParams.set(STANDALONE_QUERY_KEY, "1");
    targetUrl.searchParams.set("windowThemeMode", options.themeMode);
    targetUrl.searchParams.set("windowBackground", options.backgroundColor);
    targetUrl.searchParams.set("windowForeground", options.foregroundColor);
    if (options.initialLocation) {
        targetUrl.searchParams.set(STANDALONE_LOC_QUERY_KEY, JSON.stringify(options.initialLocation));
    }
    return targetUrl.href;
}

/** 解析当前窗口 URL 查询参数，判断是否为本插件的独立原生窗口。 */
export function parseStandaloneWindowParams(search: string): {
    isStandalone: boolean;
    initialLocation?: ExplorerLocation;
} {
    try {
        const params = new URLSearchParams(search);
        if (params.get(STANDALONE_QUERY_KEY) !== "1") {
            return {isStandalone: false};
        }
        const rawLoc = params.get(STANDALONE_LOC_QUERY_KEY);
        if (rawLoc) {
            try {
                const parsed = JSON.parse(rawLoc) as unknown;
                if (isValidExplorerLocation(parsed)) {
                    return {isStandalone: true, initialLocation: parsed};
                }
            } catch {
                // 忽略非法位置参数，回退默认起始位置或会话恢复
            }
        }
        return {isStandalone: true};
    } catch {
        return {isStandalone: false};
    }
}

/** 结合已保存几何与当前连接的显示器工作区，计算不会落出屏幕的安全窗口坐标与尺寸。 */
export function computeNativeWindowBounds(
    saved: NativeWindowBounds | null | undefined,
    displays: DisplayWorkArea[],
    primaryWorkArea?: DisplayWorkArea,
    cursorWorkArea?: DisplayWorkArea,
): {x?: number; y?: number; width: number; height: number; maximized: boolean} {
    const targetArea = cursorWorkArea ?? primaryWorkArea ?? displays[0];
    const fallbackWidth = targetArea
        ? Math.min(1280, Math.max(NATIVE_WINDOW_MIN_WIDTH, Math.round(targetArea.width * 0.78)))
        : 1120;
    const fallbackHeight = targetArea
        ? Math.min(840, Math.max(NATIVE_WINDOW_MIN_HEIGHT, Math.round(targetArea.height * 0.82)))
        : 760;

    if (saved) {
        const allAreas = displays.length > 0 ? displays : targetArea ? [targetArea] : [];
        const matchedArea = allAreas.find(
            (area) =>
                saved.x + 80 > area.x
                && saved.x < area.x + area.width - 80
                && saved.y >= area.y
                && saved.y < area.y + area.height - 60,
        );
        const clampArea = matchedArea ?? targetArea;
        const maxWidth = clampArea ? Math.max(NATIVE_WINDOW_MIN_WIDTH, clampArea.width) : 7680;
        const maxHeight = clampArea ? Math.max(NATIVE_WINDOW_MIN_HEIGHT, clampArea.height) : 4320;
        const width = Math.min(maxWidth, Math.max(NATIVE_WINDOW_MIN_WIDTH, Math.round(saved.width)));
        const height = Math.min(maxHeight, Math.max(NATIVE_WINDOW_MIN_HEIGHT, Math.round(saved.height)));
        if (matchedArea) {
            return {
                x: Math.round(saved.x),
                y: Math.round(saved.y),
                width,
                height,
                maximized: Boolean(saved.maximized),
            };
        }
        if (targetArea) {
            return {
                x: targetArea.x + Math.max(0, Math.round((targetArea.width - width) / 2)),
                y: targetArea.y + Math.max(0, Math.round((targetArea.height - height) / 2)),
                width,
                height,
                maximized: Boolean(saved.maximized),
            };
        }
        return {width, height, maximized: Boolean(saved.maximized)};
    }

    if (targetArea) {
        return {
            x: targetArea.x + Math.max(0, Math.round((targetArea.width - fallbackWidth) / 2)),
            y: targetArea.y + Math.max(0, Math.round((targetArea.height - fallbackHeight) / 2)),
            width: fallbackWidth,
            height: fallbackHeight,
            maximized: false,
        };
    }

    return {
        width: fallbackWidth,
        height: fallbackHeight,
        maximized: false,
    };
}

/** 基于同源 BroadcastChannel 的主窗口与独立原生窗口双向通信桥。 */
export class ExplorerWindowBridge {
    private channel: BroadcastChannel | null = null;
    private readonly listeners = new Set<(message: ExplorerBridgeMessage) => void>();

    public constructor(channelName = BRIDGE_CHANNEL_NAME) {
        if (typeof BroadcastChannel === "undefined") {
            return;
        }
        try {
            this.channel = new BroadcastChannel(channelName);
            this.channel.onmessage = (event: MessageEvent<unknown>) => {
                const payload = event.data;
                if (!payload || typeof payload !== "object" || typeof (payload as {type?: unknown}).type !== "string") {
                    return;
                }
                for (const listener of [...this.listeners]) {
                    try {
                        listener(payload as ExplorerBridgeMessage);
                    } catch (error) {
                        logger.warn("ExplorerWindowBridge listener error:", error);
                    }
                }
            };
        } catch (error) {
            logger.warn("Failed to create BroadcastChannel for explorer window bridge:", error);
            this.channel = null;
        }
    }

    public post(message: ExplorerBridgeMessage): boolean {
        if (!this.channel) {
            return false;
        }
        try {
            this.channel.postMessage(message);
            return true;
        } catch (error) {
            logger.warn("Failed to post bridge message:", error);
            return false;
        }
    }

    public subscribe(listener: (message: ExplorerBridgeMessage) => void): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    public close(): void {
        this.listeners.clear();
        if (this.channel) {
            try {
                this.channel.close();
            } catch {
                // 忽略重复关闭
            }
            this.channel = null;
        }
    }
}

export interface NativeWindowOpenOptions {
    title: string;
    initialLocation?: ExplorerLocation;
    savedBounds?: NativeWindowBounds | null;
    onBoundsChange?: (bounds: NativeWindowBounds, closing: boolean) => void;
    onFocusNavigate?: (location: ExplorerLocation) => void;
}

/**
 * 桌面端独立 Electron 原生窗口管理器：
 * - 单实例复用并追踪所有已创建窗口引用；
 * - 统一处理 DPI 边界校准、首帧防闪白与外部链接安全拦截；
 * - 在插件卸载（onunload）和宿主主窗口关闭/刷新（beforeunload）时强制销毁，避免孤儿窗口。
 */
export class NativeWindowManager {
    private readonly hostWin: Window;
    private readonly trackedWindows = new Set<RemoteBrowserWindowLike>();
    private readonly revealTimers = new Map<RemoteBrowserWindowLike, ReturnType<typeof setTimeout>>();
    private readonly boundsTimers = new Map<RemoteBrowserWindowLike, ReturnType<typeof setTimeout>>();
    private readonly sizeOffsets = new WeakMap<RemoteBrowserWindowLike, {width: number; height: number}>();
    private activeWindow: RemoteBrowserWindowLike | null = null;
    private beforeUnloadBound = false;

    private readonly handleBeforeUnload = (): void => {
        this.destroyAll();
    };

    public constructor(hostWin: Window = window) {
        this.hostWin = hostWin;
    }

    public isSupported(): boolean {
        return isNativeElectronWindowSupported(this.hostWin);
    }

    public hasOpenWindow(): boolean {
        if (this.activeWindow && this.safeIsDestroyed(this.activeWindow)) {
            this.trackedWindows.delete(this.activeWindow);
            this.activeWindow = null;
        }
        return this.activeWindow !== null;
    }

    public openOrFocus(options: NativeWindowOpenOptions): boolean {
        const remote = getElectronRemote(this.hostWin);
        if (!remote?.BrowserWindow) {
            return false;
        }

        // 单实例复用：若已有存活的独立窗口，直接还原并聚焦，必要时通过通信桥跳转位置
        if (this.activeWindow && !this.safeIsDestroyed(this.activeWindow)) {
            try {
                if (this.activeWindow.isMinimized?.()) {
                    this.activeWindow.restore?.();
                }
                this.activeWindow.show();
                this.activeWindow.focus();
                if (options.initialLocation) {
                    options.onFocusNavigate?.(options.initialLocation);
                }
                return true;
            } catch (error) {
                logger.warn("Failed to focus existing native window, recreating:", error);
                this.cleanupWindowRef(this.activeWindow);
            }
        }

        const platform = detectDesktopPlatform(this.hostWin, remote);
        const appearance = resolveThemeAppearance(this.hostWin.document);
        let targetUrl: string;
        let isRemoteKernel = false;
        try {
            const currentUrl = new URL(this.hostWin.location.href);
            isRemoteKernel = currentUrl.searchParams.get("remote") === "1";
            targetUrl = buildStandaloneWindowUrl(this.hostWin.location.href, {
                themeMode: appearance.themeMode,
                backgroundColor: appearance.backgroundColor,
                foregroundColor: appearance.foregroundColor,
                initialLocation: options.initialLocation,
            });
        } catch (error) {
            logger.warn("Failed to build standalone window URL:", error);
            return false;
        }

        const displays = this.readDisplayWorkAreas(remote);
        const bounds = computeNativeWindowBounds(
            options.savedBounds,
            displays.all,
            displays.primary,
            displays.cursor,
        );
        let parentSession: unknown;
        try {
            parentSession = remote.getCurrentWebContents?.()?.session;
        } catch {
            parentSession = undefined;
        }

        const winOptions: Record<string, unknown> = {
            title: options.title,
            show: false,
            width: bounds.width,
            height: bounds.height,
            ...(bounds.x !== undefined && bounds.y !== undefined ? {x: bounds.x, y: bounds.y} : {}),
            minWidth: NATIVE_WINDOW_MIN_WIDTH,
            minHeight: NATIVE_WINDOW_MIN_HEIGHT,
            backgroundColor: appearance.backgroundColor,
            autoHideMenuBar: true,
            fullscreenable: true,
            resizable: true,
            minimizable: true,
            maximizable: true,
            closable: true,
            webPreferences: {
                nodeIntegration: true,
                nodeIntegrationInSubFrames: false,
                nodeIntegrationInWorker: false,
                contextIsolation: false,
                webSecurity: isRemoteKernel,
                ...(parentSession ? {session: parentSession} : {}),
                autoplayPolicy: "user-gesture-required",
            },
        };

        if (platform === "win32") {
            winOptions.frame = false;
            winOptions.titleBarStyle = "hidden";
            winOptions.titleBarOverlay = {
                color: "#00000000",
                symbolColor: appearance.symbolColor,
                height: NATIVE_TABBAR_HEIGHT,
            };
        } else if (platform === "darwin") {
            winOptions.frame = true;
            winOptions.titleBarStyle = "hidden";
            winOptions.trafficLightPosition = {x: 10, y: 11};
        } else {
            winOptions.frame = false;
            winOptions.titleBarStyle = "hidden";
        }

        let win: RemoteBrowserWindowLike;
        try {
            win = new remote.BrowserWindow(winOptions);
        } catch (error) {
            logger.warn("Failed to create native BrowserWindow:", error);
            return false;
        }

        this.bindBeforeUnloadOnce();
        this.trackedWindows.add(win);
        this.activeWindow = win;

        // 为子窗口启用 @electron/remote，并继承宿主 UA 以便 window.html 识别 desktop-window
        try {
            const remoteMain = remote.require?.("@electron/remote/main") as
                | {enable?: (wc: unknown) => void}
                | undefined;
            if (win.webContents && typeof remoteMain?.enable === "function") {
                remoteMain.enable(win.webContents);
            }
        } catch (error) {
            logger.warn("Failed to enable @electron/remote/main for child window:", error);
        }

        try {
            if (win.webContents && this.hostWin.navigator?.userAgent) {
                win.webContents.userAgent = this.hostWin.navigator.userAgent;
            }
        } catch (error) {
            logger.warn("Failed to propagate userAgent to child window:", error);
        }

        // 限制页面意外跳离当前思源窗口页，外部链接改由系统浏览器打开
        try {
            const allowedOrigin = new URL(targetUrl).origin;
            win.webContents?.on?.("will-navigate", (...args: unknown[]) => {
                const event = args[0] as {preventDefault?: () => void} | undefined;
                const nextUrl = typeof args[1] === "string" ? args[1] : "";
                if (!nextUrl) {
                    return;
                }
                try {
                    const parsed = new URL(nextUrl);
                    if (
                        parsed.origin === allowedOrigin
                        && (parsed.pathname === "/stage/build/app/window.html"
                            || parsed.pathname === "/check-auth")
                    ) {
                        return;
                    }
                    event?.preventDefault?.();
                    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
                        void remote.shell?.openExternal?.(nextUrl);
                    }
                } catch {
                    event?.preventDefault?.();
                }
            });
        } catch {
            // 忽略不支持导航事件的环境
        }

        let revealed = false;
        const revealWindow = (): void => {
            if (revealed || this.safeIsDestroyed(win)) {
                return;
            }
            revealed = true;
            const timer = this.revealTimers.get(win);
            if (timer !== undefined) {
                clearTimeout(timer);
                this.revealTimers.delete(win);
            }
            try {
                // 校准 Windows 高 DPI/边框带来的初始宽高偏差，避免每次重开窗口持续膨胀
                const actual = win.getBounds?.();
                if (actual && !bounds.maximized) {
                    this.sizeOffsets.set(win, {
                        width: Math.max(0, actual.width - bounds.width),
                        height: Math.max(0, actual.height - bounds.height),
                    });
                }
                if (bounds.maximized) {
                    win.maximize?.();
                }
                win.show();
                win.focus();
            } catch (error) {
                logger.warn("Failed to reveal native BrowserWindow:", error);
            }
        };

        win.once?.("ready-to-show", revealWindow);
        const revealTimer = setTimeout(revealWindow, REVEAL_FALLBACK_MS);
        this.revealTimers.set(win, revealTimer);

        if (options.onBoundsChange) {
            let lastNormalBounds: {x: number; y: number; width: number; height: number} = {
                x: bounds.x ?? 0,
                y: bounds.y ?? 0,
                width: bounds.width,
                height: bounds.height,
            };

            const emitBounds = (immediate = false, closing = false): void => {
                if (this.safeIsDestroyed(win)) {
                    return;
                }
                const run = (): void => {
                    this.boundsTimers.delete(win);
                    if (this.safeIsDestroyed(win)) {
                        return;
                    }
                    try {
                        if (win.isMinimized?.() || win.isFullScreen?.()) {
                            return;
                        }
                        const maximized = Boolean(win.isMaximized?.());
                        if (!maximized) {
                            const rect = win.getBounds?.();
                            if (rect) {
                                const offset = this.sizeOffsets.get(win);
                                lastNormalBounds = {
                                    x: Math.round(rect.x),
                                    y: Math.round(rect.y),
                                    width: Math.max(
                                        NATIVE_WINDOW_MIN_WIDTH,
                                        Math.round(rect.width - (offset?.width ?? 0)),
                                    ),
                                    height: Math.max(
                                        NATIVE_WINDOW_MIN_HEIGHT,
                                        Math.round(rect.height - (offset?.height ?? 0)),
                                    ),
                                };
                            }
                        }
                        options.onBoundsChange?.(
                            {
                                ...lastNormalBounds,
                                maximized,
                            },
                            closing,
                        );
                    } catch {
                        // 忽略关闭过程中的瞬态异常
                    }
                };

                const existing = this.boundsTimers.get(win);
                if (existing !== undefined) {
                    clearTimeout(existing);
                    this.boundsTimers.delete(win);
                }
                if (immediate) {
                    run();
                } else {
                    this.boundsTimers.set(win, setTimeout(run, BOUNDS_SAVE_DEBOUNCE_MS));
                }
            };

            win.on?.("moved", () => emitBounds(false, false));
            win.on?.("resized", () => emitBounds(false, false));
            win.on?.("maximize", () => emitBounds(true, false));
            win.on?.("unmaximize", () => emitBounds(true, false));
            win.on?.("close", () => emitBounds(true, true));
        }

        win.once?.("closed", () => {
            this.cleanupWindowRef(win);
        });

        try {
            const result = win.loadURL(targetUrl);
            if (result && typeof (result as Promise<void>).catch === "function") {
                void (result as Promise<void>).catch((error) => {
                    logger.warn("Native BrowserWindow loadURL failed:", error);
                    this.destroyWindow(win);
                });
            }
        } catch (error) {
            logger.warn("Native BrowserWindow loadURL threw:", error);
            this.destroyWindow(win);
            return false;
        }

        return true;
    }

    /** 将当前主窗口置前（供独立窗口触发主窗打开文档或定位文档树时调用）。 */
    public focusCurrentHostWindow(): void {
        const remote = getElectronRemote(this.hostWin);
        if (!remote?.getCurrentWindow) {
            return;
        }
        try {
            const current = remote.getCurrentWindow();
            if (!current || current.isDestroyed()) {
                return;
            }
            if (current.isMinimized?.()) {
                current.restore?.();
            }
            current.show();
            current.focus();
        } catch (error) {
            logger.warn("Failed to focus main host window:", error);
        }
    }

    /** 统一关闭并销毁所有受管独立窗口，避免插件卸载或主窗退出后残留孤儿窗口。 */
    public destroyAll(): void {
        for (const win of [...this.trackedWindows]) {
            this.destroyWindow(win);
        }
        this.trackedWindows.clear();
        this.activeWindow = null;
    }

    public dispose(): void {
        this.destroyAll();
        if (this.beforeUnloadBound) {
            this.hostWin.removeEventListener("beforeunload", this.handleBeforeUnload);
            this.beforeUnloadBound = false;
        }
    }

    private bindBeforeUnloadOnce(): void {
        if (this.beforeUnloadBound) {
            return;
        }
        this.hostWin.addEventListener("beforeunload", this.handleBeforeUnload);
        this.beforeUnloadBound = true;
    }

    private readDisplayWorkAreas(remote: ElectronRemoteLike): {
        all: DisplayWorkArea[];
        primary?: DisplayWorkArea;
        cursor?: DisplayWorkArea;
    } {
        const all: DisplayWorkArea[] = [];
        let primary: DisplayWorkArea | undefined;
        let cursor: DisplayWorkArea | undefined;
        try {
            const screen = remote.screen;
            if (!screen) {
                return {all};
            }
            const rawAll = screen.getAllDisplays?.() ?? [];
            for (const item of rawAll) {
                if (item?.workArea) {
                    all.push(item.workArea);
                }
            }
            primary = screen.getPrimaryDisplay?.()?.workArea;
            const point = screen.getCursorScreenPoint?.();
            if (point) {
                cursor = screen.getDisplayNearestPoint?.(point)?.workArea;
            }
        } catch {
            // 忽略显示器查询失败，回退默认尺寸
        }
        return {all, primary, cursor};
    }

    private safeIsDestroyed(win: RemoteBrowserWindowLike): boolean {
        try {
            return Boolean(win.isDestroyed());
        } catch {
            return true;
        }
    }

    private cleanupWindowRef(win: RemoteBrowserWindowLike): void {
        const revealTimer = this.revealTimers.get(win);
        if (revealTimer !== undefined) {
            clearTimeout(revealTimer);
            this.revealTimers.delete(win);
        }
        const boundsTimer = this.boundsTimers.get(win);
        if (boundsTimer !== undefined) {
            clearTimeout(boundsTimer);
            this.boundsTimers.delete(win);
        }
        this.trackedWindows.delete(win);
        if (this.activeWindow === win) {
            this.activeWindow = null;
        }
    }

    private destroyWindow(win: RemoteBrowserWindowLike): void {
        this.cleanupWindowRef(win);
        if (this.safeIsDestroyed(win)) {
            return;
        }
        try {
            win.removeAllListeners?.("close");
            if (typeof win.destroy === "function") {
                win.destroy();
            } else {
                win.close?.();
            }
        } catch (error) {
            logger.warn("Failed to destroy native BrowserWindow:", error);
        }
    }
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

/**
 * 独立原生窗口渲染端控制器：
 * - 自动识别 Windows TitleBarOverlay、macOS 红绿灯与 Linux/自定义标题栏；
 * - 实时同步标题栏按钮颜色、高度与右端避让宽度；
 * - 封装最小化、最大化/还原、置顶与关闭操作。
 */
export function createStandaloneWindowController(options: {
    win?: Window;
    onChromeStateChange?: () => void;
}): StandaloneWindowController {
    const win = options.win ?? window;
    const doc = win.document;
    const remote = getElectronRemote(win);
    const platform = detectDesktopPlatform(win, remote);

    let currentWin: RemoteBrowserWindowLike | null = null;
    try {
        currentWin = remote?.getCurrentWindow?.() ?? null;
    } catch {
        currentWin = null;
    }

    const overlay = (win.navigator as Navigator & {windowControlsOverlay?: WindowControlsOverlayLike})
        ?.windowControlsOverlay;

    const resolveTitleBarMode = (): NativeTitleBarMode => {
        if (platform === "darwin") {
            return "mac";
        }
        if (platform === "win32" && overlay?.visible) {
            return "overlay";
        }
        return "custom";
    };

    const titleBarMode = resolveTitleBarMode();
    const cleanups: Array<() => void> = [];
    let overlayTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const isMaximized = (): boolean => {
        try {
            return Boolean(currentWin && !currentWin.isDestroyed() && currentWin.isMaximized?.());
        } catch {
            return false;
        }
    };

    const isAlwaysOnTop = (): boolean => {
        try {
            return Boolean(currentWin && !currentWin.isDestroyed() && currentWin.isAlwaysOnTop?.());
        } catch {
            return false;
        }
    };

    const minimize = (): void => {
        try {
            if (currentWin && !currentWin.isDestroyed()) {
                currentWin.minimize?.();
            }
        } catch (error) {
            logger.warn("Failed to minimize standalone window:", error);
        }
    };

    const toggleMaximize = (): void => {
        try {
            if (!currentWin || currentWin.isDestroyed()) {
                return;
            }
            if (currentWin.isMaximized?.()) {
                currentWin.unmaximize?.();
            } else {
                currentWin.maximize?.();
            }
        } catch (error) {
            logger.warn("Failed to toggle maximize on standalone window:", error);
        }
    };

    const toggleAlwaysOnTop = (): boolean => {
        try {
            if (!currentWin || currentWin.isDestroyed()) {
                return false;
            }
            const next = !Boolean(currentWin.isAlwaysOnTop?.());
            currentWin.setAlwaysOnTop?.(next, platform === "win32" ? "pop-up-menu" : "floating");
            return next;
        } catch (error) {
            logger.warn("Failed to toggle alwaysOnTop on standalone window:", error);
            return false;
        }
    };

    const close = (): void => {
        try {
            if (currentWin && !currentWin.isDestroyed()) {
                currentWin.close?.();
                return;
            }
        } catch (error) {
            logger.warn("Failed to close standalone window via remote:", error);
        }
        win.close();
    };

    const syncOverlay = (): void => {
        if (disposed || titleBarMode !== "overlay") {
            return;
        }
        const rootEl = doc.documentElement;
        try {
            const rect = overlay?.getTitlebarAreaRect?.();
            if (rect && rect.width > 0 && win.innerWidth > rect.width) {
                const rightInset = Math.max(0, Math.round(win.innerWidth - (rect.x + rect.width)));
                rootEl.style.setProperty("--de-wco-right", `${rightInset}px`);
            } else {
                rootEl.style.setProperty("--de-wco-right", "138px");
            }
        } catch {
            rootEl.style.setProperty("--de-wco-right", "138px");
        }

        const appearance = resolveThemeAppearance(doc);
        const tabbarEl = doc.querySelector<HTMLElement>(".de-tabbar--native");
        const cssHeight = Math.round(tabbarEl?.getBoundingClientRect().height || NATIVE_TABBAR_HEIGHT);
        const zoomFactor = getZoomFactorSafe(win);
        const overlayHeight = Math.min(256, Math.max(1, Math.round(cssHeight * zoomFactor)));

        try {
            if (currentWin && !currentWin.isDestroyed() && typeof currentWin.setTitleBarOverlay === "function") {
                currentWin.setTitleBarOverlay({
                    color: "#00000000",
                    symbolColor: appearance.symbolColor,
                    height: overlayHeight,
                });
            }
        } catch {
            // 忽略不支持动态更新覆盖层颜色的宿主版本
        }
    };

    const scheduleOverlaySync = (): void => {
        if (disposed || titleBarMode !== "overlay") {
            return;
        }
        if (overlayTimer !== null) {
            clearTimeout(overlayTimer);
        }
        // 晚于思源自身 windowControlsOverlay 32ms 节流，确保标题栏按钮高度与本插件顶栏一致
        overlayTimer = setTimeout(() => {
            overlayTimer = null;
            syncOverlay();
        }, 80);
    };

    if (currentWin && !currentWin.isDestroyed()) {
        const notifyChrome = (): void => {
            if (!disposed) {
                options.onChromeStateChange?.();
                scheduleOverlaySync();
            }
        };
        for (const ev of ["maximize", "unmaximize", "enter-full-screen", "leave-full-screen"]) {
            currentWin.on?.(ev, notifyChrome);
            cleanups.push(() => {
                try {
                    if (currentWin && !currentWin.isDestroyed()) {
                        currentWin.removeListener?.(ev, notifyChrome);
                    }
                } catch {
                    // 忽略清理异常
                }
            });
        }
    }

    if (titleBarMode === "overlay") {
        const onGeometryChange = (): void => scheduleOverlaySync();
        overlay?.addEventListener?.("geometrychange", onGeometryChange);
        cleanups.push(() => overlay?.removeEventListener?.("geometrychange", onGeometryChange));

        win.addEventListener("resize", onGeometryChange);
        cleanups.push(() => win.removeEventListener("resize", onGeometryChange));

        if (typeof MutationObserver !== "undefined") {
            const themeObserver = new MutationObserver(onGeometryChange);
            themeObserver.observe(doc.documentElement, {
                attributes: true,
                attributeFilter: ["data-theme-mode", "data-ui-density", "class"],
            });
            if (doc.head) {
                themeObserver.observe(doc.head, {childList: true, subtree: true});
            }
            cleanups.push(() => themeObserver.disconnect());
        }

        scheduleOverlaySync();
    }

    return {
        titleBarMode,
        isMaximized,
        isAlwaysOnTop,
        minimize,
        toggleMaximize,
        toggleAlwaysOnTop,
        close,
        syncOverlay,
        dispose() {
            if (disposed) {
                return;
            }
            disposed = true;
            if (overlayTimer !== null) {
                clearTimeout(overlayTimer);
                overlayTimer = null;
            }
            for (const off of cleanups) {
                off();
            }
            cleanups.length = 0;
        },
    };
}
