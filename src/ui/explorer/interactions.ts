import {showMessage} from "siyuan";
import {computeRangeSelection, isInvalidMoveTarget} from "../../state/explorerLogic";
import {clampPaneWidth} from "../../state/touchLogic";
import type {ExplorerEntry, ExplorerTabState} from "../../types";
import {showBlankContextMenu, showEntryContextMenu} from "../contextMenu";
import type {ExplorerContext} from "./context";

export function bindSplitterResize(ctx: ExplorerContext, splitter: HTMLElement, side: "left" | "right"): void {
    splitter.addEventListener("touchstart", (ev) => {
        ev.stopPropagation();
    }, {passive: true});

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

            if (latestWidth !== currentPaneWidth) {
                const patch =
                    side === "left"
                        ? {navPaneWidth: Math.round(latestWidth)}
                        : {detailsPaneWidth: Math.round(latestWidth)};
                void ctx.store.update(patch).then((next) => {
                    ctx.settings = next;
                }).catch(() => {
                    ctx.applyPaneWidths();
                });
            }
        };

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
                || target.isContentEditable);

        if (isInput) {
            return;
        }

        const ctrl = event.ctrlKey || event.metaKey;

        if (event.key === "F5" || (ctrl && event.key.toLowerCase() === "r")) {
            event.preventDefault();
            void ctx.refreshActiveTab();
            return;
        }
        if (event.key === "F2") {
            event.preventDefault();
            const selected = ctx.getSelectedEntries();
            if (selected.length === 1) {
                ctx.startRename(selected[0]);
            }
            return;
        }
        if (event.key === "Delete") {
            event.preventDefault();
            const docs = ctx.getSelectedEntries().filter((e) => e.kind === "doc");
            if (docs.length > 0) {
                void ctx.deleteDocs(docs);
            }
            return;
        }
        if (event.altKey && event.key === "Enter") {
            const selected = ctx.getSelectedEntries();
            if (selected.length === 1) {
                event.preventDefault();
                void ctx.openProperties(selected[0]);
            }
            return;
        }
        if (event.key === "Enter") {
            const selected = ctx.getSelectedEntries();
            if (selected.length === 1) {
                event.preventDefault();
                ctx.handleEntryDoubleClick(selected[0]);
            }
            return;
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            ctx.moveSelectionByDelta(event.key === "ArrowDown" ? 1 : -1, event.shiftKey);
            return;
        }
        if (event.key === "Home" || event.key === "End") {
            event.preventDefault();
            ctx.moveSelectionToEdge(event.key === "Home" ? "first" : "last", event.shiftKey);
            return;
        }
        if (event.key === "Backspace" || (event.altKey && event.key === "ArrowUp")) {
            event.preventDefault();
            ctx.goUp();
            return;
        }
        if (event.altKey && event.key === "ArrowLeft") {
            event.preventDefault();
            ctx.goBack();
            return;
        }
        if (event.altKey && event.key === "ArrowRight") {
            event.preventDefault();
            ctx.goForward();
            return;
        }
        if (ctrl && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "z") {
            event.preventDefault();
            event.stopPropagation();
            void ctx.performUndo();
            return;
        }
        if (ctrl && event.key.toLowerCase() === "a") {
            event.preventDefault();
            ctx.selectAll();
            return;
        }
        if (ctrl && event.key.toLowerCase() === "c") {
            const docs = ctx.getSelectedEntries().filter((e) => e.kind === "doc");
            if (docs.length > 0) {
                event.preventDefault();
                ctx.setClipboard("copy", docs);
            }
            return;
        }
        if (ctrl && event.key.toLowerCase() === "x") {
            const docs = ctx.getSelectedEntries().filter((e) => e.kind === "doc");
            if (docs.length > 0) {
                event.preventDefault();
                ctx.setClipboard("cut", docs);
            }
            return;
        }
        if (ctrl && event.key.toLowerCase() === "v") {
            if (ctx.canPaste() && ctx.canCreateDocInCurrentLocation()) {
                event.preventDefault();
                void ctx.pasteItems();
            }
            return;
        }
        if (ctrl && event.key.toLowerCase() === "l") {
            event.preventDefault();
            ctx.editingAddress = true;
            ctx.editingAddressDraft = null;
            ctx.renderNavBar();
            return;
        }
        if (ctrl && event.key.toLowerCase() === "f") {
            event.preventDefault();
            ctx.searchInputEl?.focus();
            ctx.searchInputEl?.select();
            return;
        }
        if (ctrl && event.key.toLowerCase() === "t") {
            event.preventDefault();
            ctx.openNewExplorerTab(ctx.getDefaultLocation());
            return;
        }
        if (
            (ctx.mode === "dialog" || ctx.mode === "window")
            && ctrl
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
    ctx.globalListeners.push(() => ctx.shellEl.removeEventListener("keydown", onKeyDown));
}

export function moveSelectionByDelta(ctx: ExplorerContext, delta: number, extend: boolean): void {
    const tab = ctx.getActiveTab();
    const ordered = ctx.getAllVisibleEntries(tab);
    if (ordered.length === 0) {
        return;
    }
    const ids = ordered.map((item) => item.id);
    const currentId = tab.selectedIds[tab.selectedIds.length - 1];
    const currentIdx = currentId ? ids.indexOf(currentId) : -1;
    const nextIdx =
        currentIdx < 0
            ? delta > 0 ? 0 : ids.length - 1
            : Math.min(ids.length - 1, Math.max(0, currentIdx + delta));
    const targetId = ids[nextIdx];
    if (extend) {
        const anchor = tab.selectionAnchorId ?? currentId ?? targetId;
        tab.selectionAnchorId = anchor;
        tab.selectedIds = computeRangeSelection(ids, anchor, targetId);
    } else {
        tab.selectionAnchorId = targetId;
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
    const ids = ordered.map((item) => item.id);
    const targetId = edge === "first" ? ids[0] : ids[ids.length - 1];
    if (extend && tab.selectionAnchorId) {
        tab.selectedIds = computeRangeSelection(ids, tab.selectionAnchorId, targetId);
    } else {
        tab.selectionAnchorId = targetId;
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
        if (el.dataset.entryId === entryId) {
            el.scrollIntoView({block: "nearest"});
            break;
        }
    }
}

export function bindEntryInteractions(ctx: ExplorerContext, el: HTMLElement, entry: ExplorerEntry): void {
    el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (Date.now() < ctx.suppressNextClickUntil) {
            ev.preventDefault();
            return;
        }
        if (ctx.renamingId && ctx.renamingId !== entry.id) {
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
        ev.preventDefault();
        ev.stopPropagation();
        const tab = ctx.getActiveTab();
        if (!tab.selectedIds.includes(entry.id)) {
            tab.selectedIds = [entry.id];
            tab.selectionAnchorId = entry.id;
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

    // HTML5 拖拽移动（仅对文档开放）
    if (entry.kind === "doc") {
        el.draggable = true;
        el.addEventListener("dragstart", (ev) => {
            const tab = ctx.getActiveTab();
            if (!tab.selectedIds.includes(entry.id)) {
                tab.selectedIds = [entry.id];
                tab.selectionAnchorId = entry.id;
            }
            const selectedDocs = ctx.getSelectedEntries().filter((item) => item.kind === "doc");
            ctx.dragSelectionIds = selectedDocs.map((item) => item.id);
            if (ev.dataTransfer) {
                ev.dataTransfer.effectAllowed = "move";
                ev.dataTransfer.setData("text/plain", ctx.dragSelectionIds.join(","));
            }
        });
        el.addEventListener("dragend", () => {
            ctx.dragSelectionIds = [];
            ctx.clearDropHighlights();
        });
    }

    if (entry.kind === "doc" || (entry.kind === "notebook" && !entry.closed)) {
        ctx.bindDropTarget(
            el,
            entry.notebookId,
            entry.kind === "notebook" ? "/" : entry.path,
            entry.kind === "notebook" ? entry.notebookId : entry.id,
        );
    }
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
        if (ctx.dragSelectionIds.length === 0) {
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
        el.classList.add("is-drop-target");
    });

    el.addEventListener("dragleave", () => {
        el.classList.remove("is-drop-target");
    });

    el.addEventListener("drop", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        el.classList.remove("is-drop-target");
        const ids = [...ctx.dragSelectionIds];
        ctx.dragSelectionIds = [];
        if (ids.length === 0) {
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
    ctx.shellEl.querySelectorAll(".is-drop-target").forEach((node) => {
        node.classList.remove("is-drop-target");
    });
}

export function resolveEntriesByIds(ctx: ExplorerContext, ids: string[]): ExplorerEntry[] {
    const tab = ctx.getActiveTab();
    const visible = ctx.getAllVisibleEntries(tab);
    const map = new Map(visible.map((item) => [item.id, item]));
    return ids.map((id) => map.get(id)).filter((item): item is ExplorerEntry => Boolean(item));
}

export function bindMainAreaInteractions(ctx: ExplorerContext, contentArea: HTMLElement, tab: ExplorerTabState): void {
    contentArea.addEventListener("contextmenu", (ev) => {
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
        let marqueeEl: HTMLElement | null = null;
        let active = false;

        const onPointerMove = (moveEvent: PointerEvent): void => {
            if (moveEvent.pointerId !== pointerId) {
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
                const entryId = itemEl.dataset.entryId;
                if (intersects && entryId) {
                    nextSet.add(entryId);
                }
            });
            tab.selectedIds = [...nextSet];
            ctx.syncSelectionClasses();
            ctx.renderStatusBar();
        };

        const finish = (upEvent?: PointerEvent): void => {
            if (upEvent && upEvent.pointerId !== pointerId) {
                return;
            }
            ctx.doc.removeEventListener("pointermove", onPointerMove);
            ctx.doc.removeEventListener("pointerup", finish);
            ctx.doc.removeEventListener("pointercancel", finish);
            if (marqueeEl) {
                marqueeEl.remove();
                marqueeEl = null;
            }
            ctx.renderCommandBar();
            ctx.renderStatusBar();
            void ctx.refreshDetailsForSelection();
        };

        ctx.doc.addEventListener("pointermove", onPointerMove);
        ctx.doc.addEventListener("pointerup", finish);
        ctx.doc.addEventListener("pointercancel", finish);
    });
}

export function handleEntryClick(ctx: ExplorerContext, entry: ExplorerEntry, event: MouseEvent): void {
    const tab = ctx.getActiveTab();
    const orderedIds = ctx.getAllVisibleEntries(tab).map((e) => e.id);
    const isCtrl = event.ctrlKey || event.metaKey || ctx.touchMultiSelectMode;

    if (event.shiftKey) {
        tab.selectedIds = computeRangeSelection(orderedIds, tab.selectionAnchorId, entry.id);
        if (!tab.selectionAnchorId) {
            tab.selectionAnchorId = entry.id;
        }
    } else if (isCtrl) {
        if (tab.selectedIds.includes(entry.id)) {
            tab.selectedIds = tab.selectedIds.filter((id) => id !== entry.id);
        } else {
            tab.selectedIds = [...tab.selectedIds, entry.id];
        }
        tab.selectionAnchorId = entry.id;
    } else {
        tab.selectedIds = [entry.id];
        tab.selectionAnchorId = entry.id;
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
    tab.selectedIds = ordered.map((e) => e.id);
    tab.selectionAnchorId = ordered[0]?.id ?? null;
    ctx.syncSelectionClasses();
    ctx.renderCommandBar();
    ctx.renderStatusBar();
    void ctx.refreshDetailsForSelection();
}

export function invertSelection(ctx: ExplorerContext): void {
    const tab = ctx.getActiveTab();
    const current = new Set(tab.selectedIds);
    const ordered = ctx.getAllVisibleEntries(tab);
    tab.selectedIds = ordered.filter((e) => !current.has(e.id)).map((e) => e.id);
    tab.selectionAnchorId = tab.selectedIds[0] ?? null;
    ctx.syncSelectionClasses();
    ctx.renderCommandBar();
    ctx.renderStatusBar();
    void ctx.refreshDetailsForSelection();
}
