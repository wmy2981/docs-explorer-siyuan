import {logger} from "../utils/logger";
import {
    detectDesktopPlatform,
    getElectronRemote,
    getZoomFactorSafe,
    resolveThemeAppearance,
} from "./platform";
import {
    NATIVE_TABBAR_HEIGHT,
    type NativeTitleBarMode,
    type RemoteBrowserWindowLike,
    type StandaloneWindowController,
    type WindowControlsOverlayLike,
} from "./types";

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

    let titleBarMode: NativeTitleBarMode = resolveTitleBarMode();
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
        if (disposed) {
            return;
        }
        const nextMode = resolveTitleBarMode();
        if (nextMode !== titleBarMode) {
            titleBarMode = nextMode;
            options.onChromeStateChange?.();
        }
        if (titleBarMode !== "overlay") {
            doc.documentElement.style.removeProperty("--de-wco-right");
            return;
        }
        const rootEl = doc.documentElement;
        try {
            const inFullScreen = Boolean(currentWin && !currentWin.isDestroyed() && currentWin.isFullScreen?.());
            const rect = overlay?.getTitlebarAreaRect?.();
            if (inFullScreen) {
                rootEl.style.setProperty("--de-wco-right", "0px");
            } else if (rect && rect.width > 0 && win.innerWidth > rect.width) {
                const rightInset = Math.max(0, Math.round(win.innerWidth - (rect.x + rect.width)));
                rootEl.style.setProperty("--de-wco-right", `${rightInset}px`);
            } else if (rect && (rect.width === 0 || rect.width >= win.innerWidth)) {
                rootEl.style.setProperty("--de-wco-right", "0px");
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
        if (disposed || (platform !== "win32" && titleBarMode !== "overlay")) {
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

    if (platform === "win32" && overlay) {
        const onGeometryChange = (): void => scheduleOverlaySync();
        overlay.addEventListener?.("geometrychange", onGeometryChange);
        cleanups.push(() => overlay.removeEventListener?.("geometrychange", onGeometryChange));

        win.addEventListener("resize", onGeometryChange);
        cleanups.push(() => win.removeEventListener("resize", onGeometryChange));

        if (typeof MutationObserver !== "undefined") {
            const themeObserver = new MutationObserver(onGeometryChange);
            themeObserver.observe(doc.documentElement, {
                attributes: true,
                attributeFilter: ["data-theme-mode", "data-ui-density", "class"],
            });
            if (doc.head) {
                themeObserver.observe(doc.head, {
                    childList: true,
                    subtree: true,
                    attributes: true,
                    attributeFilter: ["href"],
                });
                const onStyleLoad = (ev: Event): void => {
                    const target = ev.target as HTMLElement | null;
                    if (target?.tagName === "LINK" && (target as HTMLLinkElement).rel === "stylesheet") {
                        scheduleOverlaySync();
                    }
                };
                doc.head.addEventListener("load", onStyleLoad, true);
                cleanups.push(() => doc.head?.removeEventListener("load", onStyleLoad, true));
            }
            cleanups.push(() => themeObserver.disconnect());
        }

        scheduleOverlaySync();
    }

    return {
        get titleBarMode() {
            return titleBarMode;
        },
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
            doc.documentElement.style.removeProperty("--de-wco-right");
        },
    };
}
