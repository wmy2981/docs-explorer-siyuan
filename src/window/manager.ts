import {logger} from "../utils/logger";
import {
    buildStandaloneWindowUrl,
    computeNativeWindowBounds,
    detectDesktopPlatform,
    getElectronRemote,
    isNativeElectronWindowSupported,
    resolveThemeAppearance,
} from "./platform";
import {
    NATIVE_TABBAR_HEIGHT,
    NATIVE_WINDOW_MIN_HEIGHT,
    NATIVE_WINDOW_MIN_WIDTH,
    type DisplayWorkArea,
    type ElectronRemoteLike,
    type NativeWindowOpenOptions,
    type RemoteBrowserWindowLike,
} from "./types";

const REVEAL_FALLBACK_MS = 300;
const BOUNDS_SAVE_DEBOUNCE_MS = 260;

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
                hostId: options.hostId,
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
        const openExternalSafely = (url: string): void => {
            try {
                const res = remote.shell?.openExternal?.(url);
                if (res && typeof (res as Promise<void>).catch === "function") {
                    void (res as Promise<void>).catch((err) => {
                        logger.warn("Failed to open external URL from standalone window:", err);
                    });
                }
            } catch (err) {
                logger.warn("Failed to open external URL from standalone window:", err);
            }
        };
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
                        openExternalSafely(nextUrl);
                    }
                } catch {
                    event?.preventDefault?.();
                }
            });
            win.webContents?.setWindowOpenHandler?.((details) => {
                const nextUrl = typeof details?.url === "string" ? details.url : "";
                if (nextUrl) {
                    try {
                        const parsed = new URL(nextUrl);
                        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
                            openExternalSafely(nextUrl);
                        }
                    } catch {
                        // 忽略非法 URL
                    }
                }
                return {action: "deny"};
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
                // 校准 Windows 高 DPI/边框带来的初始宽高偏差（最大化前测量），避免每次重开窗口持续膨胀
                const actual = win.getBounds?.();
                if (actual) {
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
                        const minimizedOrFull = Boolean(win.isMinimized?.() || win.isFullScreen?.());
                        if (minimizedOrFull && !closing) {
                            return;
                        }
                        const maximized = Boolean(win.isMaximized?.());
                        if (!maximized && !minimizedOrFull) {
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
                    const code = (error as {code?: string; errno?: number} | null)?.code;
                    const errno = (error as {errno?: number} | null)?.errno;
                    if (
                        this.safeIsDestroyed(win)
                        || !this.trackedWindows.has(win)
                        || code === "ERR_ABORTED"
                        || errno === -3
                    ) {
                        return;
                    }
                    logger.warn("Native BrowserWindow loadURL failed:", error);
                    this.destroyWindow(win);
                    options.onLoadFailed?.(error);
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
