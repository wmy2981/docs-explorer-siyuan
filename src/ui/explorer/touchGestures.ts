import {showMessage} from "siyuan";
import {getEntrySelectionKey, isInvalidMoveTarget} from "../../state/explorerLogic";
import {
    computeAutoScrollDelta,
    isDoubleTapMatch,
    isMoveBeyondThreshold,
    type TapRecord,
} from "../../state/touchLogic";
import type {ExplorerEntry} from "../../types";
import {isTextEditableInput, showBlankContextMenu, showEntryContextMenu} from "../contextMenu";
import type {ExplorerContext} from "./context";

export function bindTouchGestures(ctx: ExplorerContext): void {
    const win = ctx.doc.defaultView;
    let activeDraggableRestore: (() => void) | null = null;
    const onPointerDownCapture = (ev: PointerEvent): void => {
        if (ctx.destroyed) {
            return;
        }
        const isTouch = ev.pointerType === "touch" || ev.pointerType === "pen";
        ctx.shellEl.classList.toggle("de-shell--touch", isTouch);
        const target = ev.target as HTMLElement | null;
        const draggableRow = target?.closest<HTMLElement>(".de-selectable[data-entry-id]");
        if (isTouch && draggableRow?.draggable) {
            draggableRow.draggable = false;
            const restore = (): void => {
                draggableRow.draggable = true;
                ctx.doc.removeEventListener("pointerup", restore, true);
                ctx.doc.removeEventListener("pointercancel", restore, true);
                if (activeDraggableRestore === restore) {
                    activeDraggableRestore = null;
                }
            };
            activeDraggableRestore?.();
            activeDraggableRestore = restore;
            ctx.doc.addEventListener("pointerup", restore, true);
            ctx.doc.addEventListener("pointercancel", restore, true);
        } else if (!isTouch && draggableRow && draggableRow.dataset.entryKind !== "notebook") {
            const key = draggableRow.dataset.selectionKey || draggableRow.dataset.entryId || "";
            const entry = ctx.resolveEntriesByIds([key])[0];
            if (entry?.kind === "doc") {
                draggableRow.draggable = ctx.renamingId !== getEntrySelectionKey(entry);
            }
        }
    };
    ctx.shellEl.addEventListener("pointerdown", onPointerDownCapture, {capture: true});
    ctx.globalListeners.push(() => {
        activeDraggableRestore?.();
        activeDraggableRestore = null;
        ctx.shellEl.removeEventListener("pointerdown", onPointerDownCapture, true);
    });

    interface ActiveTouchSession {
        touchId: number;
        startX: number;
        startY: number;
        lastX: number;
        lastY: number;
        kind: "entry" | "nav" | "blank";
        entry?: ExplorerEntry;
        sourceEl?: HTMLElement;
        armed: boolean;
        dragging: boolean;
        yieldedToScroll: boolean;
        longPressCompleted: boolean;
        menuOpenedDuringPress: boolean;
        longPressTimer: number | null;
        menuHoldTimer: number | null;
        dragSources: ExplorerEntry[];
        ghostEl: HTMLElement | null;
        autoScrollRaf: number | null;
    }

    let session: ActiveTouchSession | null = null;
    let delayedMenuTimer: number | null = null;
    let shieldReleaseTimer: number | null = null;
    let shieldHolding = false;

    const timerWin = win ?? window;
    const clearDelayedMenuTimer = (): void => {
        if (delayedMenuTimer !== null) {
            timerWin.clearTimeout(delayedMenuTimer);
            delayedMenuTimer = null;
        }
    };

    const removeMenuShield = (): void => {
        if (shieldReleaseTimer !== null) {
            timerWin.clearTimeout(shieldReleaseTimer);
            shieldReleaseTimer = null;
        }
        shieldHolding = false;
        if (ctx.activeMenuShieldCleanup) {
            const cleanup = ctx.activeMenuShieldCleanup;
            ctx.activeMenuShieldCleanup = null;
            cleanup();
        }
    };

    const armMenuDismissShield = (holding: boolean): void => {
        removeMenuShield();
        shieldHolding = holding;

        const isInsideMenu = (target: EventTarget | null): boolean =>
            Boolean(target && typeof (target as Element).closest === "function" && (target as Element).closest(".b3-menu"));

        const blockOutsideDismiss = (ev: Event): void => {
            if (isInsideMenu(ev.target)) {
                return;
            }
            ev.preventDefault();
            ev.stopPropagation();
            ev.stopImmediatePropagation?.();
        };

        const onFreshInteraction = (): void => {
            if (shieldHolding) {
                return;
            }
            // 新一次点击或触摸开始后立刻撤掉护盾，确保点选菜单项或点外部关闭无延迟
            removeMenuShield();
        };

        const blockedEvents = ["pointerup", "mouseup", "mousedown", "click", "contextmenu"] as const;
        for (const type of blockedEvents) {
            ctx.doc.addEventListener(type, blockOutsideDismiss, {capture: true});
        }
        ctx.doc.addEventListener("touchstart", onFreshInteraction, {capture: true, passive: true});
        ctx.doc.addEventListener("pointerdown", onFreshInteraction, {capture: true});

        ctx.activeMenuShieldCleanup = () => {
            for (const type of blockedEvents) {
                ctx.doc.removeEventListener(type, blockOutsideDismiss, true);
            }
            ctx.doc.removeEventListener("touchstart", onFreshInteraction, true);
            ctx.doc.removeEventListener("pointerdown", onFreshInteraction, true);
        };

        if (!holding) {
            shieldReleaseTimer = timerWin.setTimeout(() => {
                removeMenuShield();
            }, 450);
        } else {
            // 兜底超时：防止系统丢失 touchend 事件导致全页交互被永久拦截
            shieldReleaseTimer = timerWin.setTimeout(() => {
                removeMenuShield();
            }, 10_000);
        }
    };

    const switchShieldToReleaseWindow = (): void => {
        if (!ctx.activeMenuShieldCleanup) {
            armMenuDismissShield(false);
            return;
        }
        shieldHolding = false;
        if (shieldReleaseTimer !== null) {
            timerWin.clearTimeout(shieldReleaseTimer);
        }
        shieldReleaseTimer = timerWin.setTimeout(() => {
            removeMenuShield();
        }, 450);
    };

    const onContextMenuCapture = (ev: MouseEvent): void => {
        const pointerType = (ev as MouseEvent & {pointerType?: string}).pointerType;
        if (pointerType === "mouse") {
            return;
        }
        if (session === null && isTextEditableInput(ev.target)) {
            return;
        }
        if (
            session !== null
            || Date.now() < ctx.suppressContextMenuUntil
            || pointerType === "touch"
            || pointerType === "pen"
        ) {
            ev.preventDefault();
            ev.stopPropagation();
            ev.stopImmediatePropagation?.();
        }
    };
    ctx.shellEl.addEventListener("contextmenu", onContextMenuCapture, {capture: true});

    const stopAutoScroll = (s: ActiveTouchSession): void => {
        if (s.autoScrollRaf !== null && win) {
            win.cancelAnimationFrame(s.autoScrollRaf);
            s.autoScrollRaf = null;
        }
    };

    const cleanupSession = (): void => {
        ctx.activeTouchSessionCleanup = null;
        if (!session) {
            if (shieldHolding) {
                switchShieldToReleaseWindow();
            }
            return;
        }
        const s = session;
        session = null;
        if (s.menuOpenedDuringPress || shieldHolding) {
            switchShieldToReleaseWindow();
        }
        if (s.longPressTimer !== null) {
            timerWin.clearTimeout(s.longPressTimer);
            s.longPressTimer = null;
        }
        if (s.menuHoldTimer !== null) {
            timerWin.clearTimeout(s.menuHoldTimer);
            s.menuHoldTimer = null;
        }
        stopAutoScroll(s);
        s.sourceEl?.classList.remove("is-touch-armed");
        if (s.ghostEl) {
            s.ghostEl.remove();
            s.ghostEl = null;
        }
        ctx.clearDropHighlights();
    };

    const findDropTargetElement = (x: number, y: number, ghost: HTMLElement | null): HTMLElement | null => {
        if (ghost) {
            ghost.style.display = "none";
        }
        const hit = ctx.doc.elementFromPoint(x, y) as HTMLElement | null;
        if (ghost) {
            ghost.style.display = "";
        }
        if (!hit) {
            return null;
        }
        const dropEl = hit.closest<HTMLElement>("[data-drop-target-id]");
        return dropEl && ctx.shellEl.contains(dropEl) ? dropEl : null;
    };

    const updateTouchDragFeedback = (s: ActiveTouchSession, x: number, y: number): void => {
        if (s.ghostEl) {
            s.ghostEl.style.left = `${x + 14}px`;
            s.ghostEl.style.top = `${y - 20}px`;
        }
        ctx.clearDropHighlights();
        const dropEl = findDropTargetElement(x, y, s.ghostEl);
        if (dropEl) {
            const targetNotebookId = dropEl.dataset.dropNotebookId || "";
            const targetDocPath = dropEl.dataset.dropDocPath || "/";
            const targetNb = ctx.notebooks.find((n) => n.id === targetNotebookId);
            if (!targetNb?.closed && !isInvalidMoveTarget(s.dragSources, targetNotebookId, targetDocPath)) {
                dropEl.classList.add("is-drop-target");
            }
        }
    };

    const ensureAutoScroll = (s: ActiveTouchSession): void => {
        if (!win || s.autoScrollRaf !== null) {
            return;
        }
        const step = (): void => {
            if (!session || session !== s || !s.dragging) {
                s.autoScrollRaf = null;
                return;
            }
            let scrolled = false;
            for (const scroller of [
                ctx.mainEl.querySelector<HTMLElement>(".de-content"),
                ctx.navPaneEl,
            ]) {
                if (!scroller) {
                    continue;
                }
                const rect = scroller.getBoundingClientRect();
                if (s.lastX >= rect.left && s.lastX <= rect.right && s.lastY >= rect.top && s.lastY <= rect.bottom) {
                    const dy = computeAutoScrollDelta(s.lastY, {top: rect.top, bottom: rect.bottom});
                    if (dy !== 0) {
                        scroller.scrollTop += dy;
                        scrolled = true;
                    }
                }
            }
            if (scrolled) {
                updateTouchDragFeedback(s, s.lastX, s.lastY);
            }
            s.autoScrollRaf = win.requestAnimationFrame(step);
        };
        s.autoScrollRaf = win.requestAnimationFrame(step);
    };

    const enterTouchDrag = (s: ActiveTouchSession, x: number, y: number): void => {
        if (s.dragging || !s.entry || s.entry.kind !== "doc") {
            return;
        }
        const tab = ctx.getActiveTab();
        const selectionKey = getEntrySelectionKey(s.entry);
        if (!tab.selectedIds.includes(selectionKey)) {
            tab.selectedIds = [selectionKey];
            tab.selectionAnchorId = selectionKey;
            ctx.syncSelectionClasses();
            ctx.renderCommandBar();
            ctx.renderStatusBar();
        }
        const selectedDocs = ctx.getSelectedEntries().filter((item) => item.kind === "doc");
        s.dragSources = selectedDocs.length > 0 ? selectedDocs : [s.entry];
        s.dragging = true;
        s.sourceEl?.classList.remove("is-touch-armed");

        const ghost = ctx.doc.createElement("div");
        ghost.className = "de-touch-ghost";
        ghost.textContent = s.dragSources.length > 1
            ? ctx.t("touchDragMulti", {count: s.dragSources.length})
            : s.dragSources[0].name;
        ctx.doc.body.appendChild(ghost);
        s.ghostEl = ghost;
        updateTouchDragFeedback(s, x, y);
        ensureAutoScroll(s);
    };

    const openContextMenuAt = (kind: "entry" | "nav" | "blank", entry: ExplorerEntry | undefined, x: number, y: number): void => {
        if (kind === "entry" && entry) {
            const tab = ctx.getActiveTab();
            const selectionKey = getEntrySelectionKey(entry);
            if (!tab.selectedIds.includes(selectionKey)) {
                tab.selectedIds = [selectionKey];
                tab.selectionAnchorId = selectionKey;
                ctx.syncSelectionClasses();
                ctx.renderCommandBar();
                ctx.renderStatusBar();
                void ctx.refreshDetailsForSelection();
            }
            const selected = ctx.getSelectedEntries();
            showEntryContextMenu(
                ctx.doc,
                {x, y},
                selected.length > 0 ? selected : [entry],
                ctx.buildContextMenuActions(),
            );
        } else if (kind === "nav" && entry) {
            showEntryContextMenu(
                ctx.doc,
                {x, y},
                [entry],
                ctx.buildContextMenuActions(),
            );
        } else {
            const tab = ctx.getActiveTab();
            showBlankContextMenu(
                {x, y},
                {
                    location: tab.location,
                    viewMode: tab.viewMode,
                    compactMode: tab.compactMode,
                    sortField: tab.sortField,
                    sortOrder: tab.sortOrder,
                    groupBy: tab.groupBy,
                },
                ctx.buildContextMenuActions(),
                ctx.doc,
            );
        }
    };

    const onTouchStart = (ev: TouchEvent): void => {
        // 阻止事件继续冒泡到思源全局 touchDragBridge / event.ts，避免被强行劫持为桌面拖拽或重复菜单
        ev.stopPropagation();
        ctx.shellEl.classList.add("de-shell--touch");

        if (ev.touches.length !== 1) {
            cleanupSession();
            return;
        }
        const touch = ev.touches[0];
        const target = ev.target as HTMLElement | null;
        if (!target) {
            return;
        }
        if (target.closest("input, textarea, select, button, .de-splitter, .de-details-table__resizer, .de-tabbar__drag, .de-nav__expander, .de-rename-input")) {
            cleanupSession();
            return;
        }

        const entryEl = target.closest<HTMLElement>(".de-selectable[data-entry-id]");
        const navRowEl = !entryEl ? target.closest<HTMLElement>(".de-nav__row[data-nav-context='true']") : null;
        const inBlankContent = !entryEl && !navRowEl && Boolean(target.closest(".de-content"));

        let kind: "entry" | "nav" | "blank" | null = null;
        let entry: ExplorerEntry | undefined;
        let sourceEl: HTMLElement | undefined;

        if (entryEl?.dataset.selectionKey || entryEl?.dataset.entryId) {
            const key = entryEl.dataset.selectionKey || entryEl.dataset.entryId || "";
            entry = ctx.resolveEntriesByIds([key])[0];
            if (entry) {
                kind = "entry";
                sourceEl = entryEl;
            }
        } else if (navRowEl) {
            entry = ctx.navRowEntries.get(navRowEl);
            if (entry) {
                kind = "nav";
                sourceEl = navRowEl;
            }
        } else if (inBlankContent) {
            kind = "blank";
        }

        if (!kind) {
            cleanupSession();
            return;
        }

        cleanupSession();
        const nextSession: ActiveTouchSession = {
            touchId: touch.identifier,
            startX: touch.clientX,
            startY: touch.clientY,
            lastX: touch.clientX,
            lastY: touch.clientY,
            kind,
            entry,
            sourceEl,
            armed: false,
            dragging: false,
            yieldedToScroll: false,
            longPressCompleted: false,
            menuOpenedDuringPress: false,
            longPressTimer: null,
            menuHoldTimer: null,
            dragSources: [],
            ghostEl: null,
            autoScrollRaf: null,
        };

        const isDraggableDoc = kind === "entry" && entry?.kind === "doc";
        const delayMs = isDraggableDoc ? 350 : 450;
        nextSession.longPressTimer = timerWin.setTimeout(() => {
            nextSession.longPressTimer = null;
            if (session !== nextSession || nextSession.yieldedToScroll || ctx.destroyed) {
                return;
            }
            try {
                navigator.vibrate?.(12);
            } catch {
                // 忽略不支持震动的宿主环境
            }
            if (isDraggableDoc) {
                nextSession.armed = true;
                nextSession.sourceEl?.classList.add("is-touch-armed");
                // 继续长按不动 400ms（累计 750ms）自动展开右键菜单，保持会话到抬手避免立即关闭
                nextSession.menuHoldTimer = timerWin.setTimeout(() => {
                    nextSession.menuHoldTimer = null;
                    if (
                        session !== nextSession
                        || nextSession.dragging
                        || nextSession.yieldedToScroll
                        || ctx.destroyed
                    ) {
                        return;
                    }
                    nextSession.armed = false;
                    nextSession.longPressCompleted = true;
                    nextSession.menuOpenedDuringPress = true;
                    nextSession.sourceEl?.classList.remove("is-touch-armed");
                    ctx.suppressNextClickUntil = Date.now() + 600;
                    ctx.suppressContextMenuUntil = Date.now() + 900;
                    armMenuDismissShield(true);
                    openContextMenuAt(nextSession.kind, nextSession.entry, nextSession.lastX, nextSession.lastY);
                }, 400);
            } else {
                nextSession.longPressCompleted = true;
                nextSession.menuOpenedDuringPress = true;
                ctx.suppressNextClickUntil = Date.now() + 600;
                ctx.suppressContextMenuUntil = Date.now() + 900;
                armMenuDismissShield(true);
                openContextMenuAt(nextSession.kind, nextSession.entry, nextSession.lastX, nextSession.lastY);
            }
        }, delayMs);

        session = nextSession;
        ctx.activeTouchSessionCleanup = cleanupSession;
    };

    const onTouchMove = (ev: TouchEvent): void => {
        if (!session) {
            return;
        }
        const touch = Array.from(ev.touches).find((t) => t.identifier === session?.touchId);
        if (!touch) {
            cleanupSession();
            return;
        }
        const s = session;
        s.lastX = touch.clientX;
        s.lastY = touch.clientY;

        if (s.menuOpenedDuringPress) {
            return;
        }

        if (s.dragging) {
            ev.preventDefault();
            updateTouchDragFeedback(s, touch.clientX, touch.clientY);
            return;
        }

        if (s.armed) {
            if (isMoveBeyondThreshold(s.startX, s.startY, touch.clientX, touch.clientY, 10)) {
                if (s.menuHoldTimer !== null) {
                    timerWin.clearTimeout(s.menuHoldTimer);
                    s.menuHoldTimer = null;
                }
                ctx.suppressContextMenuUntil = Date.now() + 900;
                ev.preventDefault();
                enterTouchDrag(s, touch.clientX, touch.clientY);
            }
            return;
        }

        // 未达到长按门槛且手指发生滑动：立即放行给原生滚动
        if (isMoveBeyondThreshold(s.startX, s.startY, touch.clientX, touch.clientY, 10)) {
            s.yieldedToScroll = true;
            if (s.longPressTimer !== null) {
                timerWin.clearTimeout(s.longPressTimer);
                s.longPressTimer = null;
            }
            if (s.menuHoldTimer !== null) {
                timerWin.clearTimeout(s.menuHoldTimer);
                s.menuHoldTimer = null;
            }
        }
    };

    const onTouchEnd = (ev: TouchEvent): void => {
        ev.stopPropagation();
        if (!session) {
            return;
        }
        const touch = Array.from(ev.changedTouches).find((t) => t.identifier === session?.touchId);
        if (!touch) {
            return;
        }
        const s = session;

        if (s.menuOpenedDuringPress) {
            ev.preventDefault();
            ctx.suppressNextClickUntil = Date.now() + 600;
            ctx.suppressContextMenuUntil = Date.now() + 900;
            switchShieldToReleaseWindow();
            cleanupSession();
            return;
        }

        if (s.dragging) {
            ev.preventDefault();
            ctx.suppressNextClickUntil = Date.now() + 600;
            ctx.suppressContextMenuUntil = Date.now() + 900;
            const dropEl = findDropTargetElement(touch.clientX, touch.clientY, s.ghostEl);
            const sources = [...s.dragSources];
            const targetNotebookId = dropEl?.dataset.dropNotebookId || "";
            const targetDocPath = dropEl?.dataset.dropDocPath || "/";
            const targetId = dropEl?.dataset.dropTargetId || "";
            cleanupSession();
            if (dropEl && targetId) {
                const targetNb = ctx.notebooks.find((n) => n.id === targetNotebookId);
                if (targetNb?.closed) {
                    showMessage(ctx.t("msgReadOnlyNotebookClosed"), 3500, "error");
                } else if (isInvalidMoveTarget(sources, targetNotebookId, targetDocPath)) {
                    showMessage(ctx.t("msgMoveInvalid"), 3000, "error");
                } else {
                    void ctx.moveDocsToTarget(sources, targetId);
                }
            }
            return;
        }

        if (s.armed) {
            ev.preventDefault();
            ctx.suppressNextClickUntil = Date.now() + 600;
            ctx.suppressContextMenuUntil = Date.now() + 900;
            const {kind, entry} = s;
            const x = touch.clientX;
            const y = touch.clientY;
            armMenuDismissShield(false);
            cleanupSession();
            clearDelayedMenuTimer();
            delayedMenuTimer = timerWin.setTimeout(() => {
                delayedMenuTimer = null;
                if (!ctx.destroyed) {
                    openContextMenuAt(kind, entry, x, y);
                }
            }, 30);
            return;
        }

        // 常规轻点主区条目：识别触屏双击打开/进入文件夹
        if (!s.yieldedToScroll && !s.longPressCompleted && s.kind === "entry" && s.entry && !ctx.touchMultiSelectMode) {
            const nextTap: TapRecord = {
                id: getEntrySelectionKey(s.entry),
                time: Date.now(),
                x: touch.clientX,
                y: touch.clientY,
            };
            if (isDoubleTapMatch(ctx.lastTapRecord, nextTap)) {
                ev.preventDefault();
                ctx.lastTapRecord = null;
                ctx.suppressNextClickUntil = Date.now() + 450;
                ctx.suppressNextDblClickUntil = Date.now() + 500;
                const tappedEntry = s.entry;
                cleanupSession();
                ctx.handleEntryDoubleClick(tappedEntry);
                return;
            }
            ctx.lastTapRecord = nextTap;
        }

        cleanupSession();
    };

    const onTouchCancel = (): void => {
        if (session?.menuOpenedDuringPress) {
            ctx.suppressContextMenuUntil = Date.now() + 900;
            switchShieldToReleaseWindow();
        }
        cleanupSession();
    };

    ctx.shellEl.addEventListener("touchstart", onTouchStart, {passive: true});
    ctx.shellEl.addEventListener("touchmove", onTouchMove, {passive: false});
    ctx.shellEl.addEventListener("touchend", onTouchEnd, {passive: false});
    ctx.shellEl.addEventListener("touchcancel", onTouchCancel, {passive: true});

    ctx.globalListeners.push(() => {
        clearDelayedMenuTimer();
        removeMenuShield();
        cleanupSession();
        ctx.shellEl.removeEventListener("contextmenu", onContextMenuCapture, true);
        ctx.shellEl.removeEventListener("touchstart", onTouchStart);
        ctx.shellEl.removeEventListener("touchmove", onTouchMove);
        ctx.shellEl.removeEventListener("touchend", onTouchEnd);
        ctx.shellEl.removeEventListener("touchcancel", onTouchCancel);
    });
}
