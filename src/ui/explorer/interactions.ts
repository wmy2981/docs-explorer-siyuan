import {showMessage} from "siyuan";
import {
    computeRangeSelection,
    getEntrySelectionKey,
    isInvalidMoveTarget,
    resolveDropPlacement,
    type DropPlacement,
} from "../../state/explorerLogic";
import {clampPaneWidth} from "../../state/touchLogic";
import type {ExplorerEntry, ExplorerTabState} from "../../types";
import {bindInputContextMenu, isTextEditableInput, showBlankContextMenu, showEntryContextMenu} from "../contextMenu";
import type {ExplorerContext} from "./context";
import {reopenClosedExplorerTab} from "./tabBarRenderer";

export function bindSplitterResize(ctx: ExplorerContext, splitter: HTMLElement, side: "left" | "right"): void {
    splitter.addEventListener("touchstart", (ev) => {
        ev.stopPropagation();
    }, {passive: true});

    let activeCleanup: (() => void) | null = null;
    ctx.globalListeners.push(() => {
        activeCleanup?.();
        activeCleanup = null;
    });

    const onPointerDown = (startEvent: PointerEvent): void => {
        if (startEvent.pointerType === "mouse" && startEvent.button !== 0) {
            return;
        }
        if (!startEvent.isPrimary) {
            return;
        }
        startEvent.preventDefault();
        startEvent.stopPropagation();
        const pointerId = startEvent.pointerId;
        const startX = startEvent.clientX;
        const bodyWidth = ctx.bodyEl?.clientWidth || ctx.shellEl?.clientWidth || 0;
        const otherPaneVisible = side === "left" ? ctx.showDetailsPane : ctx.settings.showNavPane;
        const otherPaneWidth = side === "left"
            ? (ctx.detailsPaneEl.offsetWidth || ctx.settings.detailsPaneWidth)
            : (ctx.navPaneEl.offsetWidth || ctx.settings.navPaneWidth);
        const currentPaneWidth = side === "left"
            ? (ctx.navPaneEl.offsetWidth || ctx.settings.navPaneWidth)
            : (ctx.detailsPaneEl.offsetWidth || ctx.settings.detailsPaneWidth);
        let latestWidth = currentPaneWidth;
        splitter.classList.add("de-splitter--dragging");
        ctx.bodyEl?.classList.add("de-body--resizing");

        try {
            splitter.setPointerCapture(pointerId);
        } catch {
            // 忽略不支持指针捕获的测试环境
        }

        const onPointerMove = (moveEvent: PointerEvent): void => {
            if (moveEvent.pointerId !== pointerId) {
                return;
            }
            moveEvent.preventDefault();
            const delta = moveEvent.clientX - startX;
            const desired = side === "left" ? currentPaneWidth + delta : currentPaneWidth - delta;
            latestWidth = clampPaneWidth(side, desired, bodyWidth, otherPaneVisible, otherPaneWidth);
            if (side === "left") {
                ctx.navPaneEl.style.width = `${latestWidth}px`;
            } else {
                ctx.detailsPaneEl.style.width = `${latestWidth}px`;
            }
        };

        let finished = false;
        const cleanup = (ev?: PointerEvent): void => {
            if (ev && ev.pointerId !== pointerId) {
                return;
            }
            if (finished) {
                return;
            }
            finished = true;
            if (activeCleanup === forceCleanup) {
                activeCleanup = null;
            }
            splitter.classList.remove("de-splitter--dragging");
            ctx.bodyEl?.classList.remove("de-body--resizing");
            try {
                if (splitter.hasPointerCapture(pointerId)) {
                    splitter.releasePointerCapture(pointerId);
                }
            } catch {
                // 忽略释放失败
            }
            ctx.doc.removeEventListener("pointermove", onPointerMove);
            ctx.doc.removeEventListener("pointerup", cleanup);
            ctx.doc.removeEventListener("pointercancel", cleanup);
            splitter.removeEventListener("lostpointercapture", cleanup);

            if (!ctx.destroyed && latestWidth !== currentPaneWidth) {
                const patch =
                    side === "left"
                        ? {navPaneWidth: Math.round(latestWidth)}
                        : {detailsPaneWidth: Math.round(latestWidth)};
                void ctx.store.update(patch).then((next) => {
                    if (!ctx.destroyed) {
                        ctx.settings = next;
                    }
                }).catch(() => {
                    if (!ctx.destroyed) {
                        ctx.applyPaneWidths();
                    }
                });
            }
        };
        const forceCleanup = (): void => cleanup();
        activeCleanup?.();
        activeCleanup = forceCleanup;

        ctx.doc.addEventListener("pointermove", onPointerMove, {passive: false});
        ctx.doc.addEventListener("pointerup", cleanup);
        ctx.doc.addEventListener("pointercancel", cleanup);
        splitter.addEventListener("lostpointercapture", cleanup);
    };
    splitter.addEventListener("pointerdown", onPointerDown);
}

export function bindGlobalShortcuts(ctx: ExplorerContext): void {
    const onKeyDown = (event: KeyboardEvent): void => {
        if (ctx.destroyed) {
            return;
        }
        const target = event.target as HTMLElement | null;
        const isInput =
            target
            && (target.tagName === "INPUT"
                || target.tagName === "TEXTAREA"
                || target.tagName === "SELECT"
                || target.isContentEditable);

        if (isInput) {
            return;
        }

        const isInteractiveButton = Boolean(target?.closest("button, a[href]"));
        const ctrl = (event.ctrlKey || event.metaKey) && !event.altKey;
        const plainCtrl = ctrl && !event.shiftKey;

        if (event.key === "F5" || (plainCtrl && event.key.toLowerCase() === "r")) {
            event.preventDefault();
            void ctx.refreshActiveTab();
            return;
        }
        if (event.key === "F2" && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault();
            const selected = ctx.getSelectedEntries();
            if (selected.length === 1) {
                ctx.startRename(selected[0]);
            }
            return;
        }
        if (event.key === "Delete" && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault();
            const docs = ctx.getSelectedEntries().filter((e) => e.kind === "doc");
            if (docs.length > 0) {
                void ctx.deleteDocs(docs);
            }
            return;
        }
        if (event.altKey && !event.ctrlKey && !event.metaKey && event.key === "Enter") {
            const selected = ctx.getSelectedEntries();
            if (selected.length === 1) {
                event.preventDefault();
                void ctx.openProperties(selected[0]);
            }
            return;
        }
        if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey && !isInteractiveButton) {
            const selected = ctx.getSelectedEntries();
            if (selected.length === 1) {
                event.preventDefault();
                ctx.handleEntryDoubleClick(selected[0]);
            }
            return;
        }
        if (event.key === "Backspace" || (event.altKey && !event.ctrlKey && !event.metaKey && event.key === "ArrowUp")) {
            event.preventDefault();
            ctx.goUp();
            return;
        }
        if (event.altKey && !event.ctrlKey && !event.metaKey && event.key === "ArrowLeft") {
            event.preventDefault();
            ctx.goBack();
            return;
        }
        if (event.altKey && !event.ctrlKey && !event.metaKey && event.key === "ArrowRight") {
            event.preventDefault();
            ctx.goForward();
            return;
        }
        if (!event.altKey && !event.ctrlKey && !event.metaKey && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            ctx.moveSelectionByDelta(event.key === "ArrowDown" ? 1 : -1, event.shiftKey);
            return;
        }
        if (!event.altKey && !event.ctrlKey && !event.metaKey && (event.key === "Home" || event.key === "End")) {
            event.preventDefault();
            ctx.moveSelectionToEdge(event.key === "Home" ? "first" : "last", event.shiftKey);
            return;
        }
        if (plainCtrl && event.key.toLowerCase() === "z") {
            event.preventDefault();
            event.stopPropagation();
            void ctx.performUndo();
            return;
        }
        if (plainCtrl && event.key.toLowerCase() === "a") {
            event.preventDefault();
            ctx.selectAll();
            return;
        }
        if (plainCtrl && event.key.toLowerCase() === "c") {
            const docs = ctx.getSelectedEntries().filter((e) => e.kind === "doc");
            if (docs.length > 0) {
                event.preventDefault();
                ctx.setClipboard("copy", docs);
            }
            return;
        }
        if (plainCtrl && event.key.toLowerCase() === "x") {
            const docs = ctx.getSelectedEntries().filter((e) => e.kind === "doc");
            if (docs.length > 0) {
                event.preventDefault();
                ctx.setClipboard("cut", docs);
            }
            return;
        }
        if (event.key === "Escape" && !event.ctrlKey && !event.metaKey && !event.altKey) {
            if (ctx.clipboard?.mode === "cut") {
                event.preventDefault();
                ctx.clipboard = null;
                ctx.renderMainPane();
                ctx.renderCommandBar();
            }
            return;
        }
        if (plainCtrl && event.key.toLowerCase() === "v") {
            if (ctx.canPaste()) {
                if (ctx.canCreateDocInCurrentLocation()) {
                    event.preventDefault();
                    void ctx.pasteItems();
                } else {
                    const selected = ctx.getSelectedEntries();
                    const pasteTarget = selected.length === 1
                        && (selected[0].kind === "doc" || (selected[0].kind === "notebook" && !selected[0].closed))
                        ? selected[0]
                        : undefined;
                    if (pasteTarget) {
                        event.preventDefault();
                        void ctx.pasteItems(pasteTarget);
                    }
                }
            }
            return;
        }
        if (plainCtrl && event.key.toLowerCase() === "l") {
            event.preventDefault();
            ctx.editingAddress = true;
            ctx.editingAddressDraft = null;
            ctx.renderNavBar();
            return;
        }
        if (plainCtrl && event.key.toLowerCase() === "f") {
            event.preventDefault();
            ctx.searchInputEl?.focus();
            ctx.searchInputEl?.select();
            return;
        }
        if (ctrl && event.shiftKey && !event.altKey && event.key.toLowerCase() === "t") {
            if ((ctx.mode === "dialog" || ctx.mode === "window") && ctx.settings.showTabBar) {
                event.preventDefault();
                reopenClosedExplorerTab(ctx);
                return;
            }
        }
        if (ctrl && !event.altKey && event.key === "Tab") {
            if ((ctx.mode === "dialog" || ctx.mode === "window") && ctx.settings.showTabBar && ctx.tabs.length > 1) {
                event.preventDefault();
                const curIdx = ctx.tabs.findIndex((t) => t.id === ctx.activeTabId);
                if (curIdx >= 0) {
                    const step = event.shiftKey ? -1 : 1;
                    const nextIdx = (curIdx + step + ctx.tabs.length) % ctx.tabs.length;
                    ctx.activateExplorerTab(ctx.tabs[nextIdx].id);
                }
                return;
            }
        }
        if (plainCtrl && /^[1-9]$/.test(event.key)) {
            if ((ctx.mode === "dialog" || ctx.mode === "window") && ctx.settings.showTabBar && ctx.tabs.length > 1) {
                event.preventDefault();
                const digit = Number(event.key);
                const targetIdx = digit === 9 ? ctx.tabs.length - 1 : Math.min(ctx.tabs.length - 1, digit - 1);
                if (ctx.tabs[targetIdx]) {
                    ctx.activateExplorerTab(ctx.tabs[targetIdx].id);
                }
                return;
            }
        }
        if (plainCtrl && event.key.toLowerCase() === "t") {
            if ((ctx.mode === "dialog" || ctx.mode === "window") && !ctx.settings.showTabBar) {
                return;
            }
            event.preventDefault();
            ctx.openNewExplorerTab(ctx.getDefaultLocation());
            return;
        }
        if (
            (ctx.mode === "dialog" || ctx.mode === "window")
            && plainCtrl
            && event.key.toLowerCase() === "w"
        ) {
            if (ctx.settings.showTabBar && ctx.tabs.length > 1) {
                event.preventDefault();
                ctx.closeExplorerTab(ctx.activeTabId);
            } else if (ctx.mode === "window") {
                event.preventDefault();
                ctx.onRequestClose?.();
            }
        }
    };

    ctx.shellEl.addEventListener("keydown", onKeyDown);
    const unbindInputContextMenu = bindInputContextMenu(ctx.shellEl, {
        t: (key) => ctx.t(key),
    });
    ctx.globalListeners.push(() => {
        ctx.shellEl.removeEventListener("keydown", onKeyDown);
        unbindInputContextMenu();
    });
}

export function moveSelectionByDelta(ctx: ExplorerContext, delta: number, extend: boolean): void {
    const tab = ctx.getActiveTab();
    const ordered = ctx.getAllVisibleEntries(tab);
    if (ordered.length === 0) {
        return;
    }
    const ids = ordered.map(getEntrySelectionKey);
    const currentId = tab.selectionFocusId ?? tab.selectedIds[tab.selectedIds.length - 1];
    const currentIdx = currentId ? ids.indexOf(currentId) : -1;
    const nextIdx =
        currentIdx < 0
            ? delta > 0 ? 0 : ids.length - 1
            : Math.min(ids.length - 1, Math.max(0, currentIdx + delta));
    const targetId = ids[nextIdx];
    if (extend) {
        const anchor = tab.selectionAnchorId ?? currentId ?? targetId;
        tab.selectionAnchorId = anchor;
        tab.selectionFocusId = targetId;
        tab.selectedIds = computeRangeSelection(ids, anchor, targetId);
    } else {
        tab.selectionAnchorId = targetId;
        tab.selectionFocusId = targetId;
        tab.selectedIds = [targetId];
    }
    ctx.syncSelectionClasses();
    ctx.renderCommandBar();
    ctx.renderStatusBar();
    void ctx.refreshDetailsForSelection();
    ctx.scrollEntryIntoView(targetId);
}

export function moveSelectionToEdge(ctx: ExplorerContext, edge: "first" | "last", extend: boolean): void {
    const tab = ctx.getActiveTab();
    const ordered = ctx.getAllVisibleEntries(tab);
    if (ordered.length === 0) {
        return;
    }
    const ids = ordered.map(getEntrySelectionKey);
    const targetId = edge === "first" ? ids[0] : ids[ids.length - 1];
    if (extend && tab.selectionAnchorId) {
        tab.selectionFocusId = targetId;
        tab.selectedIds = computeRangeSelection(ids, tab.selectionAnchorId, targetId);
    } else {
        tab.selectionAnchorId = targetId;
        tab.selectionFocusId = targetId;
        tab.selectedIds = [targetId];
    }
    ctx.syncSelectionClasses();
    ctx.renderCommandBar();
    ctx.renderStatusBar();
    void ctx.refreshDetailsForSelection();
    ctx.scrollEntryIntoView(targetId);
}

export function scrollEntryIntoView(ctx: ExplorerContext, entryId: string): void {
    const rows = ctx.mainEl.querySelectorAll<HTMLElement>(".de-selectable");
    for (const el of rows) {
        if (el.dataset.selectionKey === entryId || el.dataset.entryId === entryId) {
            el.scrollIntoView({block: "nearest"});
            break;
        }
    }
}

export function bindEntryInteractions(ctx: ExplorerContext, el: HTMLElement, entry: ExplorerEntry): void {
    const selectionKey = getEntrySelectionKey(entry);
    el.setAttribute("role", "option");
    el.setAttribute("aria-selected", String(el.classList.contains("is-selected")));
    el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (Date.now() < ctx.suppressNextClickUntil) {
            ev.preventDefault();
            return;
        }
        if (ctx.renamingId && ctx.renamingId !== selectionKey) {
            return;
        }
        ctx.handleEntryClick(entry, ev);
        ctx.shellEl.focus({preventScroll: true});
    });

    el.addEventListener("dblclick", (ev) => {
        ev.stopPropagation();
        if (Date.now() < ctx.suppressNextDblClickUntil) {
            ev.preventDefault();
            return;
        }
        ctx.handleEntryDoubleClick(entry);
    });

    el.addEventListener("auxclick", (ev) => {
        if (ev.button === 1) {
            ev.preventDefault();
            ev.stopPropagation();
            if (entry.kind === "doc") {
                ctx.openDocInSiYuan(entry, ctx.getPrimaryOpenMode());
            } else {
                ctx.openNewExplorerTab({
                    kind: "notebook",
                    notebookId: entry.notebookId,
                    notebookName: entry.notebookName,
                });
            }
        }
    });

    el.addEventListener("contextmenu", (ev) => {
        if (isTextEditableInput(ev.target)) {
            return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        const tab = ctx.getActiveTab();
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
            {x: ev.clientX, y: ev.clientY},
            selected.length > 0 ? selected : [entry],
            ctx.buildContextMenuActions(),
        );
    });

    // HTML5 拖拽：支持文档移动；在「文档树顺序」下同时支持同级文档与笔记本拖动排序
    const tabForDrag = ctx.getActiveTab();
    const canDragNotebook = entry.kind === "notebook"
        && tabForDrag.location.kind === "workspace"
        && canDragReorderInTab(tabForDrag);
    if (entry.kind === "doc" || canDragNotebook) {
        el.draggable = ctx.renamingId !== selectionKey;
        el.addEventListener("dragstart", (ev) => {
            const target = ev.target as HTMLElement | null;
            if (ctx.renamingId === selectionKey || target?.closest(".de-rename-input, input, textarea")) {
                ev.preventDefault();
                return;
            }
            const tab = ctx.getActiveTab();
            if (!tab.selectedIds.includes(selectionKey)) {
                tab.selectedIds = [selectionKey];
                tab.selectionAnchorId = selectionKey;
                ctx.syncSelectionClasses();
            }
            const selectedSameKind = ctx.getSelectedEntries().filter((item) => item.kind === entry.kind);
            const dragEntries = selectedSameKind.length > 0 ? selectedSameKind : [entry];
            ctx.dragSelectionIds = dragEntries.map((item) => item.id);
            ctx.dragEntryKind = entry.kind;
            const dragKeys = new Set(dragEntries.map(getEntrySelectionKey));
            ctx.mainEl.querySelectorAll<HTMLElement>(".de-selectable").forEach((node) => {
                const nodeKey = node.dataset.selectionKey || node.dataset.entryId || "";
                if (dragKeys.has(nodeKey)) {
                    node.classList.add("is-dragging");
                }
            });
            if (ev.dataTransfer) {
                ev.dataTransfer.effectAllowed = "move";
                ev.dataTransfer.setData("text/plain", ctx.dragSelectionIds.join(","));
            }
        });
        el.addEventListener("dragend", () => {
            ctx.dragSelectionIds = [];
            ctx.dragEntryKind = null;
            ctx.clearDropHighlights();
        });
    }

    if (entry.kind === "doc" || entry.kind === "notebook") {
        bindMainEntryDropTarget(ctx, el, entry);
    }
}

const DROP_INDICATOR_CLASSES = [
    "is-drop-target",
    "is-drop-before",
    "is-drop-after",
    "is-drop-before-x",
    "is-drop-after-x",
] as const;

function canDragReorderInTab(tab: ExplorerTabState): boolean {
    if (tab.sortField !== "sort" || tab.groupBy !== "none" || tab.searchQuery.trim()) {
        return false;
    }
    return (
        tab.location.kind === "notebook"
        || tab.location.kind === "doc"
        || tab.location.kind === "workspace"
    );
}

function getReorderAxis(tab: ExplorerTabState): "vertical" | "horizontal" {
    return tab.viewMode === "details" || tab.viewMode === "content" ? "vertical" : "horizontal";
}

function updateDragTip(ctx: ExplorerContext, text: string, clientX: number, clientY: number): void {
    if (!ctx.dragTipEl) {
        const tip = ctx.doc.createElement("div");
        tip.className = "de-drag-tip";
        tip.setAttribute("aria-hidden", "true");
        ctx.shellEl.appendChild(tip);
        ctx.dragTipEl = tip;
    }
    ctx.dragTipEl.textContent = text;
    ctx.dragTipEl.style.left = `${clientX + 14}px`;
    ctx.dragTipEl.style.top = `${clientY + 14}px`;
}

function hideDragTip(ctx: ExplorerContext): void {
    if (ctx.dragTipEl) {
        ctx.dragTipEl.remove();
        ctx.dragTipEl = null;
    }
}

function clearElementDropClasses(el: HTMLElement): void {
    el.classList.remove(...DROP_INDICATOR_CLASSES);
}

function clearOtherDropClasses(ctx: ExplorerContext, except: HTMLElement): void {
    ctx.shellEl
        .querySelectorAll<HTMLElement>(".is-drop-target, .is-drop-before, .is-drop-after, .is-drop-before-x, .is-drop-after-x")
        .forEach((node) => {
            if (node !== except) {
                clearElementDropClasses(node);
            }
        });
}

function readPlacementFromElement(el: HTMLElement): DropPlacement | null {
    if (el.classList.contains("is-drop-before") || el.classList.contains("is-drop-before-x")) {
        return "before";
    }
    if (el.classList.contains("is-drop-after") || el.classList.contains("is-drop-after-x")) {
        return "after";
    }
    if (el.classList.contains("is-drop-target")) {
        return "inside";
    }
    return null;
}

function resolveMainEntryDrop(
    ctx: ExplorerContext,
    el: HTMLElement,
    entry: ExplorerEntry,
    ev: DragEvent,
): {placement: DropPlacement; axis: "vertical" | "horizontal"} | null {
    if (ctx.dragSelectionIds.length === 0) {
        return null;
    }
    const tab = ctx.getActiveTab();
    const reorderAllowed = canDragReorderInTab(tab);
    const axis = getReorderAxis(tab);
    const rect = el.getBoundingClientRect();
    const pointerCoord = axis === "vertical" ? ev.clientY : ev.clientX;
    const rectStart = axis === "vertical" ? rect.top : rect.left;
    const rectSize = axis === "vertical" ? rect.height : rect.width;

    // 1) 拖动笔记本：仅工作空间「文档树顺序」下允许调整笔记本前后顺序
    if (ctx.dragEntryKind === "notebook") {
        if (!reorderAllowed || tab.location.kind !== "workspace" || entry.kind !== "notebook") {
            return null;
        }
        if (ctx.dragSelectionIds.includes(entry.id)) {
            return null;
        }
        const placement = resolveDropPlacement({
            pointerCoord,
            rectStart,
            rectSize,
            allowInside: false,
        });
        return {placement, axis};
    }

    // 2) 拖动文档：在「文档树顺序」下允许同级排序（前后插线）与移入子级（整行高亮）
    const canReorderDocsHere = reorderAllowed
        && (tab.location.kind === "notebook" || tab.location.kind === "doc")
        && entry.kind === "doc"
        && !ctx.dragSelectionIds.includes(entry.id);

    const targetNb = ctx.notebooks.find((n) => n.id === entry.notebookId);
    if (targetNb?.closed || (entry.kind === "notebook" && entry.closed)) {
        return null;
    }

    const targetDocPath = entry.kind === "notebook" ? "/" : entry.path;
    const sources = ctx.resolveEntriesByIds(ctx.dragSelectionIds);
    const canMoveInto = !isInvalidMoveTarget(sources, entry.notebookId, targetDocPath);

    if (canReorderDocsHere) {
        const placement = resolveDropPlacement({
            pointerCoord,
            rectStart,
            rectSize,
            allowInside: canMoveInto,
        });
        return {placement, axis};
    }

    if (!canMoveInto) {
        return null;
    }
    return {placement: "inside", axis};
}

function bindMainEntryDropTarget(ctx: ExplorerContext, el: HTMLElement, entry: ExplorerEntry): void {
    const targetDocPath = entry.kind === "notebook" ? "/" : entry.path;
    const targetId = entry.kind === "notebook" ? entry.notebookId : entry.id;
    if (entry.kind === "doc" || (entry.kind === "notebook" && !entry.closed)) {
        el.dataset.dropNotebookId = entry.notebookId;
        el.dataset.dropDocPath = targetDocPath;
        el.dataset.dropTargetId = targetId;
    }

    el.addEventListener("dragover", (ev) => {
        const resolved = resolveMainEntryDrop(ctx, el, entry, ev);
        if (!resolved) {
            clearElementDropClasses(el);
            return;
        }
        ev.preventDefault();
        if (ev.dataTransfer) {
            ev.dataTransfer.dropEffect = "move";
        }
        clearOtherDropClasses(ctx, el);
        clearElementDropClasses(el);
        if (resolved.placement === "before") {
            el.classList.add(resolved.axis === "vertical" ? "is-drop-before" : "is-drop-before-x");
            updateDragTip(ctx, ctx.t("dragTipMoveBefore", {name: entry.name}), ev.clientX, ev.clientY);
        } else if (resolved.placement === "after") {
            el.classList.add(resolved.axis === "vertical" ? "is-drop-after" : "is-drop-after-x");
            updateDragTip(ctx, ctx.t("dragTipMoveAfter", {name: entry.name}), ev.clientX, ev.clientY);
        } else {
            el.classList.add("is-drop-target");
            updateDragTip(ctx, ctx.t("dragTipMoveChild", {name: entry.name}), ev.clientX, ev.clientY);
        }
    });

    el.addEventListener("dragleave", (ev) => {
        if (ev.relatedTarget instanceof Node && el.contains(ev.relatedTarget)) {
            return;
        }
        clearElementDropClasses(el);
        if (!ctx.shellEl.querySelector(".is-drop-target, .is-drop-before, .is-drop-after, .is-drop-before-x, .is-drop-after-x")) {
            hideDragTip(ctx);
        }
    });

    el.addEventListener("drop", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const activePlacement = readPlacementFromElement(el) ?? resolveMainEntryDrop(ctx, el, entry, ev)?.placement ?? null;
        const ids = [...ctx.dragSelectionIds];
        const dragKind = ctx.dragEntryKind;
        ctx.dragSelectionIds = [];
        ctx.dragEntryKind = null;
        ctx.clearDropHighlights();

        if (ids.length === 0 || !activePlacement) {
            return;
        }

        if (activePlacement === "before" || activePlacement === "after") {
            void ctx.reorderEntries(ids, entry.id, activePlacement);
            return;
        }

        if (dragKind === "notebook") {
            return;
        }
        const targetNb = ctx.notebooks.find((n) => n.id === entry.notebookId);
        if (targetNb?.closed || (entry.kind === "notebook" && entry.closed)) {
            showMessage(ctx.t("msgReadOnlyNotebookClosed"), 3500, "error");
            return;
        }
        const sources = ctx.resolveEntriesByIds(ids);
        if (isInvalidMoveTarget(sources, entry.notebookId, targetDocPath)) {
            showMessage(ctx.t("msgMoveInvalid"), 3000, "error");
            return;
        }
        void ctx.moveDocsToTarget(sources, targetId);
    });
}

export function bindDropTarget(ctx: ExplorerContext, 
    el: HTMLElement,
    targetNotebookId: string,
    targetDocPath: string,
    targetId: string,
): void {
    el.dataset.dropNotebookId = targetNotebookId;
    el.dataset.dropDocPath = targetDocPath;
    el.dataset.dropTargetId = targetId;

    el.addEventListener("dragover", (ev) => {
        if (ctx.dragSelectionIds.length === 0 || ctx.dragEntryKind === "notebook") {
            return;
        }
        const targetNb = ctx.notebooks.find((n) => n.id === targetNotebookId);
        if (targetNb?.closed) {
            return;
        }
        const sources = ctx.resolveEntriesByIds(ctx.dragSelectionIds);
        if (isInvalidMoveTarget(sources, targetNotebookId, targetDocPath)) {
            return;
        }
        ev.preventDefault();
        if (ev.dataTransfer) {
            ev.dataTransfer.dropEffect = "move";
        }
        clearOtherDropClasses(ctx, el);
        el.classList.add("is-drop-target");
    });

    el.addEventListener("dragleave", (ev) => {
        if (ev.relatedTarget instanceof Node && el.contains(ev.relatedTarget)) {
            return;
        }
        el.classList.remove("is-drop-target");
    });

    el.addEventListener("drop", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const ids = [...ctx.dragSelectionIds];
        const dragKind = ctx.dragEntryKind;
        ctx.dragSelectionIds = [];
        ctx.dragEntryKind = null;
        ctx.clearDropHighlights();
        if (ids.length === 0 || dragKind === "notebook") {
            return;
        }
        const targetNb = ctx.notebooks.find((n) => n.id === targetNotebookId);
        if (targetNb?.closed) {
            showMessage(ctx.t("msgReadOnlyNotebookClosed"), 3500, "error");
            return;
        }
        const sources = ctx.resolveEntriesByIds(ids);
        if (isInvalidMoveTarget(sources, targetNotebookId, targetDocPath)) {
            showMessage(ctx.t("msgMoveInvalid"), 3000, "error");
            return;
        }
        void ctx.moveDocsToTarget(sources, targetId);
    });
}

export function clearDropHighlights(ctx: ExplorerContext): void {
    ctx.shellEl
        .querySelectorAll(".is-drop-target, .is-drop-before, .is-drop-after, .is-drop-before-x, .is-drop-after-x, .is-dragging")
        .forEach((node) => {
            node.classList.remove(
                "is-drop-target",
                "is-drop-before",
                "is-drop-after",
                "is-drop-before-x",
                "is-drop-after-x",
                "is-dragging",
            );
        });
    hideDragTip(ctx);
}

export function resolveEntriesByIds(ctx: ExplorerContext, ids: string[]): ExplorerEntry[] {
    const tab = ctx.getActiveTab();
    const visible = ctx.getAllVisibleEntries(tab);
    const byKey = new Map(visible.map((item) => [getEntrySelectionKey(item), item]));
    const byId = new Map<string, ExplorerEntry>();
    for (const item of visible) {
        if (!byId.has(item.id)) {
            byId.set(item.id, item);
        }
    }
    const seen = new Set<string>();
    const result: ExplorerEntry[] = [];
    for (const id of ids) {
        const entry = byKey.get(id) ?? byId.get(id);
        if (entry && !seen.has(entry.id)) {
            seen.add(entry.id);
            result.push(entry);
        }
    }
    return result;
}

export function bindMainAreaInteractions(ctx: ExplorerContext, contentArea: HTMLElement, tab: ExplorerTabState): void {
    contentArea.addEventListener("contextmenu", (ev) => {
        if (isTextEditableInput(ev.target)) {
            return;
        }
        ev.preventDefault();
        showBlankContextMenu(
            {x: ev.clientX, y: ev.clientY},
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
    });

    // 仅桌面鼠标左键启用框选（Marquee），触摸滑动由系统原生处理内容区滚动
    contentArea.addEventListener("pointerdown", (downEvent) => {
        if (downEvent.pointerType !== "mouse" || downEvent.button !== 0) {
            return;
        }
        const target = downEvent.target as HTMLElement | null;
        if (target?.closest(".de-selectable, .de-home__header, .de-details-table__head, input, button")) {
            return;
        }
        // 点击内容区原生滚动条时不清空选区、不触发框选
        if (target === contentArea) {
            const rect = contentArea.getBoundingClientRect();
            if (
                (contentArea.clientWidth > 0 && downEvent.clientX >= rect.left + contentArea.clientWidth)
                || (contentArea.clientHeight > 0 && downEvent.clientY >= rect.top + contentArea.clientHeight)
            ) {
                return;
            }
        }

        ctx.shellEl.focus({preventScroll: true});
        const pointerId = downEvent.pointerId;
        const additive = downEvent.ctrlKey || downEvent.metaKey;
        const baseSelected = additive ? new Set(tab.selectedIds) : new Set<string>();
        if (!additive) {
            tab.selectedIds = [];
            tab.selectionAnchorId = null;
            ctx.syncSelectionClasses();
            ctx.renderCommandBar();
            ctx.renderStatusBar();
        }

        const startClientX = downEvent.clientX;
        const startClientY = downEvent.clientY;
        const view = ctx.doc.defaultView ?? window;
        let marqueeEl: HTMLElement | null = null;
        let active = false;
        let finished = false;

        const onPointerMove = (moveEvent: PointerEvent): void => {
            if (finished || ctx.destroyed || moveEvent.pointerId !== pointerId) {
                return;
            }
            const dx = moveEvent.clientX - startClientX;
            const dy = moveEvent.clientY - startClientY;
            if (!active && Math.hypot(dx, dy) < 6) {
                return;
            }
            if (!active) {
                active = true;
                marqueeEl = ctx.doc.createElement("div");
                marqueeEl.className = "de-marquee";
                ctx.doc.body.appendChild(marqueeEl);
            }
            const left = Math.min(startClientX, moveEvent.clientX);
            const top = Math.min(startClientY, moveEvent.clientY);
            const width = Math.abs(dx);
            const height = Math.abs(dy);
            if (marqueeEl) {
                marqueeEl.style.left = `${left}px`;
                marqueeEl.style.top = `${top}px`;
                marqueeEl.style.width = `${width}px`;
                marqueeEl.style.height = `${height}px`;
            }

            const nextSet = new Set(baseSelected);
            const itemEls = contentArea.querySelectorAll<HTMLElement>(".de-selectable");
            itemEls.forEach((itemEl) => {
                const rect = itemEl.getBoundingClientRect();
                const intersects = !(
                    rect.right < left
                    || rect.left > left + width
                    || rect.bottom < top
                    || rect.top > top + height
                );
                const entryKey = itemEl.dataset.selectionKey || itemEl.dataset.entryId;
                if (intersects && entryKey) {
                    nextSet.add(entryKey);
                }
            });
            tab.selectedIds = [...nextSet];
            ctx.syncSelectionClasses();
            ctx.renderStatusBar();
        };

        const finish = (upEvent?: PointerEvent | Event): void => {
            if (upEvent && "pointerId" in upEvent && upEvent.pointerId !== pointerId) {
                return;
            }
            if (finished) {
                return;
            }
            finished = true;
            ctx.doc.removeEventListener("pointermove", onPointerMove);
            ctx.doc.removeEventListener("pointerup", finish);
            ctx.doc.removeEventListener("pointercancel", finish);
            view.removeEventListener("blur", finish);
            const idx = ctx.globalListeners.indexOf(disposeMarquee);
            if (idx >= 0) {
                ctx.globalListeners.splice(idx, 1);
            }
            if (marqueeEl) {
                marqueeEl.remove();
                marqueeEl = null;
            }
            if (!ctx.destroyed) {
                ctx.renderCommandBar();
                ctx.renderStatusBar();
                void ctx.refreshDetailsForSelection();
            }
        };
        const disposeMarquee = (): void => finish();

        ctx.globalListeners.push(disposeMarquee);
        ctx.doc.addEventListener("pointermove", onPointerMove);
        ctx.doc.addEventListener("pointerup", finish);
        ctx.doc.addEventListener("pointercancel", finish);
        view.addEventListener("blur", finish);
    });
}

export function handleEntryClick(ctx: ExplorerContext, entry: ExplorerEntry, event: MouseEvent): void {
    const tab = ctx.getActiveTab();
    const selectionKey = getEntrySelectionKey(entry);
    const orderedIds = ctx.getAllVisibleEntries(tab).map(getEntrySelectionKey);
    const isCtrl = event.ctrlKey || event.metaKey || ctx.touchMultiSelectMode;

    if (event.shiftKey) {
        tab.selectedIds = computeRangeSelection(orderedIds, tab.selectionAnchorId, selectionKey);
        if (!tab.selectionAnchorId) {
            tab.selectionAnchorId = selectionKey;
        }
    } else if (isCtrl) {
        if (tab.selectedIds.includes(selectionKey)) {
            tab.selectedIds = tab.selectedIds.filter((id) => id !== selectionKey);
        } else {
            tab.selectedIds = [...tab.selectedIds, selectionKey];
        }
        tab.selectionAnchorId = selectionKey;
    } else {
        tab.selectedIds = [selectionKey];
        tab.selectionAnchorId = selectionKey;
    }

    ctx.syncSelectionClasses();
    ctx.renderCommandBar();
    ctx.renderStatusBar();
    void ctx.refreshDetailsForSelection();
}

export function handleEntryDoubleClick(ctx: ExplorerContext, entry: ExplorerEntry): void {
    if (entry.kind === "notebook") {
        if (entry.closed) {
            void ctx.openClosedNotebooks([entry]);
            return;
        }
        void ctx.navigateTo({
            kind: "notebook",
            notebookId: entry.notebookId,
            notebookName: entry.notebookName,
        });
        return;
    }

    if (entry.subFileCount > 0 && ctx.settings.doubleClickMode === "enter-folder") {
        void ctx.navigateTo({
            kind: "doc",
            notebookId: entry.notebookId,
            notebookName: entry.notebookName,
            docId: entry.id,
            docPath: entry.path,
            docName: entry.name,
            hPath: entry.hPath,
        });
        return;
    }

    ctx.openDocInSiYuan(entry, ctx.getPrimaryOpenMode());
}

export function selectAll(ctx: ExplorerContext): void {
    const tab = ctx.getActiveTab();
    const ordered = ctx.getAllVisibleEntries(tab);
    tab.selectedIds = ordered.map(getEntrySelectionKey);
    tab.selectionAnchorId = tab.selectedIds[0] ?? null;
    ctx.syncSelectionClasses();
    ctx.renderCommandBar();
    ctx.renderStatusBar();
    void ctx.refreshDetailsForSelection();
}

export function invertSelection(ctx: ExplorerContext): void {
    const tab = ctx.getActiveTab();
    const current = new Set(tab.selectedIds);
    const ordered = ctx.getAllVisibleEntries(tab);
    tab.selectedIds = ordered
        .map(getEntrySelectionKey)
        .filter((key) => !current.has(key));
    tab.selectionAnchorId = tab.selectedIds[0] ?? null;
    ctx.syncSelectionClasses();
    ctx.renderCommandBar();
    ctx.renderStatusBar();
    void ctx.refreshDetailsForSelection();
}
