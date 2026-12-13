import {
    getFrontend,
    openTab,
    openWindow,
    type App,
} from "siyuan";
import {resolveEffectiveDocOpenMode} from "../state/settings";
import type {DocOpenMode} from "../types";
import {logger} from "../utils/logger";

export const EXPLORER_TAB_TYPE = "docs-explorer-tab";

export const FILETREE_WS_CMDS = new Set([
    "create",
    "removeDoc",
    "rename",
    "move",
    "reloadFiletree",
    "boxDocFeatureChanged",
    "notebookIconChanged",
    "renamenotebook",
    "reloadNotebookInfo",
    "createnotebook",
    "mount",
    "closeBox",
    "removeBox",
    "createdailynote",
    "li2doc",
]);

export interface SiyuanDockLike {
    data?: Record<string, unknown>;
    toggleModel?: (type: string, show?: boolean, close?: boolean) => void;
    togglePanel?: (visible?: boolean) => void;
    showDock?: (reset?: boolean) => void;
}

export interface SiyuanGlobalWindow {
    siyuan?: {
        isReady?: boolean;
        layout?: {
            leftDock?: SiyuanDockLike;
            rightDock?: SiyuanDockLike;
            bottomDock?: SiyuanDockLike;
        };
    };
}

export function computeMaximizedTopOffset(doc: Document): number {
    let maxBottom = 0;
    for (const selector of ["#toolbar", "#windowControls"]) {
        const el = doc.querySelector<HTMLElement>(selector);
        if (!el) {
            continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.height > 0 && rect.bottom > maxBottom) {
            maxBottom = rect.bottom;
        }
    }
    return Math.min(64, Math.max(0, Math.round(maxBottom)));
}

export function ensureHostFileTreeDockOpen(doc: Document): void {
    try {
        const win = doc.defaultView as (Window & SiyuanGlobalWindow) | null;
        const layout = win?.siyuan?.layout;
        const dock = [layout?.leftDock, layout?.rightDock, layout?.bottomDock].find((item) => item?.data?.file);
        if (!dock) {
            return;
        }
        const dockItem = doc.querySelector<HTMLElement>('.dock__item[data-type="file"]');
        if (dockItem && !dockItem.classList.contains("dock__item--active")) {
            dock.toggleModel?.("file", false, false);
        }
        dock.togglePanel?.(true);
        dock.showDock?.(true);
    } catch (error) {
        logger.warn("Failed to open main file tree dock:", error);
    }
}

/** 判断当前宿主是否支持思源 `openWindow`（兼容排查平板桌面模式非 Electron 壳与移动端）。 */
export function isOpenWindowSupported(win: Window | null = typeof window !== "undefined" ? window : null): boolean {
    if (typeof openWindow !== "function") {
        return false;
    }
    if (typeof getFrontend === "function") {
        const frontend = getFrontend();
        if (frontend !== "desktop" && frontend !== "desktop-window") {
            return false;
        }
    }
    const ua = win?.navigator?.userAgent || "";
    if (/SiYuan\//i.test(ua) && !/Electron/i.test(ua)) {
        return false;
    }
    return true;
}

export function openDocInHost(app: App, docId: string, mode: DocOpenMode): DocOpenMode {
    const canOpenWin = isOpenWindowSupported();
    const effectiveMode = resolveEffectiveDocOpenMode(mode, canOpenWin);
    if (effectiveMode === "new-window") {
        openWindow({doc: {id: docId}});
    } else if (effectiveMode === "current-tab") {
        void openTab({app, doc: {id: docId}, removeCurrentTab: true});
    } else if (effectiveMode === "preview") {
        void openTab({app, doc: {id: docId, mode: "preview"}, removeCurrentTab: false});
    } else if (effectiveMode === "split-right") {
        void openTab({app, doc: {id: docId}, position: "right"});
    } else if (effectiveMode === "split-bottom") {
        void openTab({app, doc: {id: docId}, position: "bottom"});
    } else {
        void openTab({app, doc: {id: docId}, removeCurrentTab: false});
    }
    return effectiveMode;
}
