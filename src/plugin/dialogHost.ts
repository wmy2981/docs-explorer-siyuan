import {Dialog, type Plugin} from "siyuan";
import type {SessionStore} from "../state/sessionState";
import type {SettingsStore} from "../state/settings";
import {computeDialogMoveResizeRect, type DialogResizeDirection} from "../state/touchLogic";
import type {ExplorerLocation, ExplorerSessionState} from "../types";
import {ExplorerWindow} from "../ui/explorerWindow";
import type {I18nMap} from "../ui/settingsDialog";
import {computeMaximizedTopOffset} from "./hostHelpers";

export interface OpenExplorerDialogOptions {
    plugin: Plugin;
    store: SettingsStore;
    sessionStore: SessionStore;
    i18n: I18nMap;
    initialLocation?: ExplorerLocation;
    canPersistSession?: () => boolean;
    mergeSessionSnapshot: (snapshot: ExplorerSessionState) => ExplorerSessionState;
    onOpenSettings: () => void;
    onExplorerMounted: (explorer: ExplorerWindow) => void;
    onExplorerDestroyed: (explorer: ExplorerWindow) => void;
    onDialogClosed: (dialog: Dialog) => void;
}

/** 创建可最大化、支持触控拖拽缩放的浮动资源管理器窗口。 */
export function createExplorerDialog(options: OpenExplorerDialogOptions): Dialog | null {
    const {
        plugin,
        store,
        sessionStore,
        i18n,
        initialLocation,
        canPersistSession,
        mergeSessionSnapshot,
        onOpenSettings,
        onExplorerMounted,
        onExplorerDestroyed,
        onDialogClosed,
    } = options;

    const canRestore = store.get().rememberSession;
    const initialSession = !canRestore || initialLocation ? null : sessionStore.get();
    let explorer: ExplorerWindow | null = null;
    let maximized = Boolean(initialSession?.dialogMaximized);
    let resizeBound = false;
    let abortActiveTouchResize: (() => void) | null = null;

    let containerEl: HTMLElement | null = null;
    let dialogWrapperEl: HTMLElement | null = null;
    let maximizeAnimTimer: number | null = null;
    let savedRect: {
        wrapperDisplay: string;
        left: string;
        top: string;
        width: string;
        height: string;
        maxWidth: string;
        maxHeight: string;
    } | null = null;

    const getView = (): Window => containerEl?.ownerDocument?.defaultView ?? window;

    const syncMaximizedOffset = (): void => {
        if (!containerEl || !maximized) {
            return;
        }
        const topOffset = computeMaximizedTopOffset(containerEl.ownerDocument);
        containerEl.style.setProperty("--de-maximized-top", `${topOffset}px`);
    };

    const unbindResize = (): void => {
        if (resizeBound) {
            getView().removeEventListener("resize", syncMaximizedOffset);
            resizeBound = false;
        }
    };

    const applyMaximized = (nextMaximized: boolean, animate = true): void => {
        if (!containerEl) {
            return;
        }
        const view = getView();
        if (maximizeAnimTimer !== null) {
            view.clearTimeout(maximizeAnimTimer);
            maximizeAnimTimer = null;
        }
        if (animate) {
            containerEl.classList.add("de-dialog--animating");
            maximizeAnimTimer = view.setTimeout(() => {
                maximizeAnimTimer = null;
                containerEl?.classList.remove("de-dialog--animating");
            }, 260);
        } else {
            containerEl.classList.remove("de-dialog--animating");
        }
        maximized = nextMaximized;
        if (nextMaximized) {
            abortActiveTouchResize?.();
            if (!savedRect) {
                savedRect = {
                    wrapperDisplay: dialogWrapperEl?.style.display || "",
                    left: containerEl.style.left,
                    top: containerEl.style.top,
                    width: containerEl.style.width,
                    height: containerEl.style.height,
                    maxWidth: containerEl.style.maxWidth,
                    maxHeight: containerEl.style.maxHeight,
                };
            }
            syncMaximizedOffset();
            containerEl.classList.add("de-dialog--maximized");
            if (!resizeBound) {
                view.addEventListener("resize", syncMaximizedOffset);
                resizeBound = true;
            }
        } else {
            unbindResize();
            containerEl.classList.remove("de-dialog--maximized");
            containerEl.style.removeProperty("--de-maximized-top");
            if (savedRect) {
                if (dialogWrapperEl) {
                    dialogWrapperEl.style.display = savedRect.wrapperDisplay;
                }
                containerEl.style.left = savedRect.left;
                containerEl.style.top = savedRect.top;
                containerEl.style.width = savedRect.width;
                containerEl.style.height = savedRect.height;
                containerEl.style.maxWidth = savedRect.maxWidth;
                containerEl.style.maxHeight = savedRect.maxHeight;
                savedRect = null;
            }
        }
    };

    const bindDialogTouchMoveResize = (): (() => void) | null => {
        if (!containerEl) {
            return null;
        }
        const container = containerEl;
        let activeFinish: (() => void) | null = null;
        const VALID_RESIZE_DIRS = new Set<DialogResizeDirection>([
            "move", "l", "r", "t", "d", "lt", "rt", "ld", "rd",
        ]);
        const onTouchStart = (ev: TouchEvent): void => {
            if (maximized) {
                return;
            }
            const target = ev.target as HTMLElement | null;
            if (!target) {
                return;
            }
            const resizeHandle = target.closest<HTMLElement>(
                ".de-tabbar__drag.resize__move, .b3-dialog__container > [class^='resize__']",
            );
            if (resizeHandle && container.contains(resizeHandle)) {
                ev.stopPropagation();
            }
        };

        const onPointerDown = (ev: PointerEvent): void => {
            if ((ev.pointerType !== "touch" && ev.pointerType !== "pen") || !ev.isPrimary || maximized) {
                return;
            }
            const target = ev.target as HTMLElement | null;
            if (!target) {
                return;
            }
            if (target.closest("button, input, textarea, select, .de-tabbar__tab")) {
                return;
            }
            const moveEl = target.closest<HTMLElement>(".de-tabbar__drag.resize__move");
            const resizeEl = !moveEl
                ? target.closest<HTMLElement>(".b3-dialog__container > [class^='resize__']")
                : null;
            const handleEl = moveEl || resizeEl;
            if (!handleEl || !container.contains(handleEl)) {
                return;
            }

            const dirClass = Array.from(handleEl.classList).find((cls) => cls.startsWith("resize__"));
            const rawDir = dirClass?.slice("resize__".length) as DialogResizeDirection | undefined;
            if (!rawDir || !VALID_RESIZE_DIRS.has(rawDir)) {
                return;
            }

            ev.preventDefault();
            ev.stopPropagation();
            const pointerId = ev.pointerId;
            const doc = container.ownerDocument;
            const win = doc.defaultView;
            const rect = container.getBoundingClientRect();
            const startRect = {
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
            };
            if (dialogWrapperEl && dialogWrapperEl.style.display !== "block") {
                dialogWrapperEl.style.display = "block";
                container.style.left = `${rect.left}px`;
                container.style.top = `${rect.top}px`;
                container.style.width = `${rect.width}px`;
                container.style.height = `${rect.height}px`;
                container.style.transform = "none";
            }
            container.style.maxWidth = "none";
            container.style.maxHeight = "";
            container.classList.add("de-resize-active");

            try {
                handleEl.setPointerCapture(pointerId);
            } catch {
                // 忽略不支持指针捕获的宿主环境
            }

            const startPoint = {x: ev.clientX, y: ev.clientY};
            const topOffset = computeMaximizedTopOffset(doc);

            const onPointerMove = (moveEv: PointerEvent): void => {
                if (moveEv.pointerId !== pointerId) {
                    return;
                }
                moveEv.preventDefault();
                const nextRect = computeDialogMoveResizeRect(
                    rawDir,
                    startRect,
                    startPoint,
                    {x: moveEv.clientX, y: moveEv.clientY},
                    {
                        width: win?.innerWidth || window.innerWidth,
                        height: win?.innerHeight || window.innerHeight,
                        topOffset,
                    },
                );
                container.style.left = `${nextRect.left}px`;
                container.style.top = `${nextRect.top}px`;
                container.style.width = `${nextRect.width}px`;
                container.style.height = `${nextRect.height}px`;
            };

            let done = false;
            const finish = (endEv?: PointerEvent): void => {
                if (endEv && endEv.pointerId !== pointerId) {
                    return;
                }
                if (done) {
                    return;
                }
                done = true;
                if (activeFinish === forceFinish) {
                    activeFinish = null;
                }
                if (abortActiveTouchResize === forceFinish) {
                    abortActiveTouchResize = null;
                }
                container.classList.remove("de-resize-active");
                try {
                    if (handleEl.hasPointerCapture(pointerId)) {
                        handleEl.releasePointerCapture(pointerId);
                    }
                } catch {
                    // 忽略释放失败
                }
                doc.removeEventListener("pointermove", onPointerMove);
                doc.removeEventListener("pointerup", finish);
                doc.removeEventListener("pointercancel", finish);
                handleEl.removeEventListener("lostpointercapture", finish);
            };
            const forceFinish = (): void => finish();
            activeFinish?.();
            activeFinish = forceFinish;
            abortActiveTouchResize = forceFinish;

            doc.addEventListener("pointermove", onPointerMove, {passive: false});
            doc.addEventListener("pointerup", finish);
            doc.addEventListener("pointercancel", finish);
            handleEl.addEventListener("lostpointercapture", finish);
        };

        container.addEventListener("touchstart", onTouchStart, {passive: true});
        container.addEventListener("pointerdown", onPointerDown);
        return () => {
            activeFinish?.();
            activeFinish = null;
            container.removeEventListener("touchstart", onTouchStart);
            container.removeEventListener("pointerdown", onPointerDown);
        };
    };

    let unbindTouchDialogResize: (() => void) | null = null;

    const dialog = new Dialog({
        positionId: "docs-explorer-dialog",
        width: "84vw",
        height: "82vh",
        hideCloseIcon: true,
        containerClassName: "de-dialog-container",
        content: '<div class="de-tab-root"></div>',
        destroyCallback: () => {
            if (maximizeAnimTimer !== null) {
                getView().clearTimeout(maximizeAnimTimer);
                maximizeAnimTimer = null;
            }
            unbindResize();
            unbindTouchDialogResize?.();
            unbindTouchDialogResize = null;
            if (explorer) {
                onExplorerDestroyed(explorer);
                explorer.destroy();
                explorer = null;
            }
            void sessionStore.flush();
            onDialogClosed(dialog);
        },
    });

    dialogWrapperEl = dialog.element.querySelector<HTMLElement>(".b3-dialog");
    containerEl = dialog.element.querySelector<HTMLElement>(".b3-dialog__container");
    containerEl?.classList.add("de-dialog--enter");
    unbindTouchDialogResize = bindDialogTouchMoveResize();
    const mountEl = dialog.element.querySelector<HTMLElement>(".de-tab-root");
    if (!mountEl) {
        dialog.destroy();
        return null;
    }

    if (maximized) {
        applyMaximized(true, false);
    }

    explorer = new ExplorerWindow({
        container: mountEl,
        plugin,
        store,
        i18n,
        mode: "dialog",
        initialLocation,
        initialSession,
        onRequestClose: () => {
            dialog.destroy();
        },
        onToggleMaximize: () => {
            applyMaximized(!maximized);
            const allowPersist = canPersistSession ? canPersistSession() : store.get().rememberSession;
            if (explorer && allowPersist) {
                const snapshot = mergeSessionSnapshot(explorer.exportSessionState());
                snapshot.dialogMaximized = maximized;
                sessionStore.scheduleSave(snapshot);
            }
        },
        isMaximized: () => maximized,
        onStateChange: (snapshot) => {
            const allowPersist = canPersistSession ? canPersistSession() : store.get().rememberSession;
            if (!allowPersist) {
                return;
            }
            const merged = mergeSessionSnapshot(snapshot);
            merged.dialogMaximized = maximized;
            sessionStore.scheduleSave(merged);
        },
        onOpenSettings,
    });

    onExplorerMounted(explorer);
    return dialog;
}
