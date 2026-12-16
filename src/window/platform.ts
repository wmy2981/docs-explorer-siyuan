import type {ExplorerLocation, NativeWindowBounds} from "../types";
import {
    NATIVE_WINDOW_MIN_HEIGHT,
    NATIVE_WINDOW_MIN_WIDTH,
    STANDALONE_HOST_QUERY_KEY,
    STANDALONE_LOC_QUERY_KEY,
    STANDALONE_QUERY_KEY,
    type DisplayWorkArea,
    type ElectronRemoteLike,
    type ElectronRequireWindow,
} from "./types";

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

export function getZoomFactorSafe(win: Window): number {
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
    const shortHex = trimmed.match(/^#([0-9a-f]{3})[0-9a-f]?$/i);
    if (shortHex) {
        const [r, g, b] = shortHex[1].split("");
        return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    const fullHex = trimmed.match(/^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i);
    if (fullHex) {
        return `#${fullHex[1]}`.toLowerCase();
    }
    const rgbMatch = trimmed.match(
        /^rgba?\(\s*(\d+(?:\.\d+)?)\s*(?:,\s*|\s+)(\d+(?:\.\d+)?)\s*(?:,\s*|\s+)(\d+(?:\.\d+)?)(?:\s*(?:,|\/)\s*[\d.]+%?)?\s*\)$/i,
    );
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
        /^rgba?\(\s*(\d+(?:\.\d+)?)\s*(?:,\s*|\s+)(\d+(?:\.\d+)?)\s*(?:,\s*|\s+)(\d+(?:\.\d+)?)(?:\s*(?:,|\/)\s*(\d+(?:\.\d+)?%?))?\s*\)$/i,
    );
    if (rgbaMatch) {
        const r = clampByte(Number(rgbaMatch[1]));
        const g = clampByte(Number(rgbaMatch[2]));
        const b = clampByte(Number(rgbaMatch[3]));
        let a = 1;
        if (rgbaMatch[4] !== undefined) {
            const rawAlpha = rgbaMatch[4];
            const parsedAlpha = rawAlpha.endsWith("%") ? Number(rawAlpha.slice(0, -1)) / 100 : Number(rawAlpha);
            a = Number.isFinite(parsedAlpha) ? Math.min(1, Math.max(0, parsedAlpha)) : 1;
        }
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

function isValidExplorerLocation(raw: unknown, allowSearch = true): raw is ExplorerLocation {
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
            return allowSearch && typeof r.query === "string" && isValidExplorerLocation(r.scope, false);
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
        hostId?: string;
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
    if (options.hostId) {
        targetUrl.searchParams.set(STANDALONE_HOST_QUERY_KEY, options.hostId);
    }
    if (options.initialLocation) {
        targetUrl.searchParams.set(STANDALONE_LOC_QUERY_KEY, JSON.stringify(options.initialLocation));
    }
    return targetUrl.href;
}

/** 解析当前窗口 URL 查询参数，判断是否为本插件的独立原生窗口。 */
export function parseStandaloneWindowParams(search: string): {
    isStandalone: boolean;
    initialLocation?: ExplorerLocation;
    hostId?: string;
} {
    try {
        const params = new URLSearchParams(search);
        if (params.get(STANDALONE_QUERY_KEY) !== "1") {
            return {isStandalone: false};
        }
        const rawHost = params.get(STANDALONE_HOST_QUERY_KEY)?.trim() || undefined;
        const rawLoc = params.get(STANDALONE_LOC_QUERY_KEY);
        if (rawLoc) {
            try {
                const parsed = JSON.parse(rawLoc) as unknown;
                if (isValidExplorerLocation(parsed)) {
                    return {isStandalone: true, initialLocation: parsed, ...(rawHost ? {hostId: rawHost} : {})};
                }
            } catch {
                // 忽略非法位置参数，回退默认起始位置或会话恢复
            }
        }
        return rawHost ? {isStandalone: true, hostId: rawHost} : {isStandalone: true};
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
            const minX = matchedArea.x;
            const maxX = Math.max(minX, matchedArea.x + matchedArea.width - width);
            const minY = matchedArea.y;
            const maxY = Math.max(minY, matchedArea.y + matchedArea.height - height);
            return {
                x: Math.min(maxX, Math.max(minX, Math.round(saved.x))),
                y: Math.min(maxY, Math.max(minY, Math.round(saved.y))),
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
