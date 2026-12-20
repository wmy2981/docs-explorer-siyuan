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
    "unmount",
    "closeBox",
    "removeBox",
    "createdailynote",
    "li2doc",
    "filetreeSortChanged",
    "notebookSortChanged",
    "docSortModeChanged",
]);

export interface SiyuanDockLike {
    data?: Record<string, unknown>;
    elements?: Array<HTMLElement | null | undefined>;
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
        const docks = [layout?.leftDock, layout?.rightDock, layout?.bottomDock];
        const dockItem = doc.querySelector<HTMLElement>('.dock__item[data-type="file"]');
        const dock =
            docks.find((item) => item?.data?.file)
            ?? docks.find((item) => Boolean(dockItem && item?.elements?.some((el) => el?.contains(dockItem))))
            ?? layout?.leftDock;
        if (!dock) {
            return;
        }
        const isActive = Boolean(dockItem?.classList.contains("dock__item--active"));
        if (!isActive && typeof dock.toggleModel === "function") {
            // 与思源原生定位保持一致：使用 toggleModel("file", true) 激活并展开文档树，
            // 严禁调用 showDock(true)，否则新版思源固定侧栏会被强行写入 translateX 与 zIndex 导致 DOM 错位。
            dock.toggleModel("file", true);
            return;
        }
        dock.togglePanel?.(true);
        dock.showDock?.(false);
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
