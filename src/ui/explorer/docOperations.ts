import {Dialog, openEmoji, openInputDialog, showMessage} from "siyuan";
import * as api from "../../api/siyuanApi";
import {isInvalidMoveTarget} from "../../state/explorerLogic";
import {extractParentTargetId} from "../../state/undoManager";
import type {ExplorerEntry, PinnedItem} from "../../types";
import {formatFullHPath, normalizeDocPath, renderFileTreeIconElement} from "../../utils/format";
import type {ExplorerContext} from "./context";
import {openConfirmDialog} from "./notebookOperations";

export async function promptCreateDoc(ctx: ExplorerContext, targetEntry?: ExplorerEntry): Promise<void> {
    let notebookId = "";
    let parentPath = "/";

    if (targetEntry) {
        notebookId = targetEntry.notebookId;
        parentPath = targetEntry.kind === "notebook" ? "/" : targetEntry.path;
    } else {
        const loc = ctx.getActiveTab().location;
        if (loc.kind === "notebook") {
            notebookId = loc.notebookId;
            parentPath = "/";
        } else if (loc.kind === "doc") {
            notebookId = loc.notebookId;
            parentPath = loc.docPath;
        }
    }

    promptCreateDocAt(ctx, notebookId, parentPath);
}

export function promptCreateSiblingDoc(ctx: ExplorerContext, entry: ExplorerEntry): void {
    if (entry.kind !== "doc") {
        promptCreateDocAt(ctx, entry.notebookId, "/");
        return;
    }
    const norm = normalizeDocPath(entry.path);
    const idx = norm.lastIndexOf("/");
    const parentPath = idx <= 0 ? "/" : `${norm.slice(0, idx)}.sy`;
    promptCreateDocAt(ctx, entry.notebookId, parentPath);
}

function promptCreateDocAt(ctx: ExplorerContext, notebookId: string, parentPath: string): void {
    if (!notebookId) {
        return;
    }
    const nb = ctx.notebooks.find((n) => n.id === notebookId);
    if (nb?.closed) {
        showMessage(ctx.t("msgReadOnlyNotebookClosed"), 3500, "error");
        return;
    }

    openInputDialog({
        title: ctx.t("promptNewDocTitle"),
        value: ctx.t("promptDefaultDocName"),
        onConfirm: (value, dialog) => {
            const title = value.trim();
            if (!title) {
                showMessage(ctx.t("msgCannotRenameEmpty"), 3000, "error");
                return;
            }
            void (async () => {
                try {
                    const createdId = await api.createDoc(notebookId, parentPath, title, "");
                    dialog.destroy();
                    if (createdId) {
                        ctx.undoManager.push({
                            kind: "create-doc",
                            docId: createdId,
                            notebookId,
                            title,
                            label: ctx.t("undoActionCreateDoc", {name: title}),
                        });
                    }
                    showMessage(ctx.t("msgCreatedDoc", {name: title}), 2500);
                    await ctx.loadTabContent(ctx.getActiveTab());
                    ctx.focusShellSafely();
                } catch (error) {
                    showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
                }
            })();
        },
    });
}

export async function createDailyNoteForNotebook(ctx: ExplorerContext, entry: ExplorerEntry): Promise<void> {
    try {
        const {id} = await api.createDailyNote(entry.notebookId);
        ctx.openDocById(id, ctx.getPrimaryOpenMode());
        ctx.navTreeState.clear();
        await ctx.loadTabContent(ctx.getActiveTab());
    } catch (error) {
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
    }
}

export function startRename(ctx: ExplorerContext, entry: ExplorerEntry): void {
    if (entry.kind === "notebook" && entry.closed) {
        showMessage(ctx.t("msgReadOnlyNotebookClosed"), 3000, "error");
        return;
    }
    ctx.renamingId = entry.id;
    ctx.renderMainPane();
}

export async function performRename(ctx: ExplorerContext, entry: ExplorerEntry, nextTitle: string): Promise<void> {
    const oldTitle = entry.name;
    try {
        if (entry.kind === "notebook") {
            await api.renameNotebook(entry.notebookId, nextTitle);
            ctx.undoManager.push({
                kind: "rename-notebook",
                notebookId: entry.notebookId,
                oldName: oldTitle,
                newName: nextTitle,
                label: ctx.t("undoActionRename", {name: nextTitle}),
            });
            await ctx.reloadNotebooks();
        } else {
            await api.renameDoc(entry.notebookId, entry.path, nextTitle);
            ctx.undoManager.push({
                kind: "rename-doc",
                docId: entry.id,
                notebookId: entry.notebookId,
                docPath: entry.path,
                oldTitle,
                newTitle: nextTitle,
                label: ctx.t("undoActionRename", {name: nextTitle}),
            });
        }
        const pinnedIdx = ctx.settings.pinnedItems.findIndex(
            (pin) => pin.kind === entry.kind && pin.id === entry.id,
        );
        if (pinnedIdx >= 0) {
            const nextPins = ctx.settings.pinnedItems.map((pin, idx) =>
                idx === pinnedIdx
                    ? {
                        ...pin,
                        name: nextTitle,
                        ...(entry.kind === "notebook" ? {notebookName: nextTitle} : {}),
                    }
                    : pin,
            );
            try {
                ctx.settings = await ctx.store.update({pinnedItems: nextPins});
            } catch {
                // 固定项同步失败不影响主重命名结果
            }
        }
        showMessage(ctx.t("msgRenamed", {name: nextTitle}), 2500);
        await ctx.loadTabContent(ctx.getActiveTab());
        ctx.focusShellSafely();
    } catch (error) {
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
        ctx.renderMainPane();
    }
}

export function deleteDocs(ctx: ExplorerContext, entries: ExplorerEntry[]): void {
    const docs = entries.filter((e) => e.kind === "doc");
    if (docs.length === 0) {
        return;
    }
    const message =
        docs.length === 1
            ? ctx.t("confirmDeleteSingle", {name: docs[0].name})
            : ctx.t("confirmDeleteMulti", {count: docs.length});
    openConfirmDialog(ctx, {
        title: ctx.t("confirmDeleteTitle"),
        message,
        confirmLabel: ctx.t("delete"),
        isDelete: true,
        onConfirm: async () => {
            const deletedAtMs = Date.now();
            const snapshots = docs.map((item) => ({
                docId: item.id,
                notebookId: item.notebookId,
                docPath: item.path,
                name: item.name,
            }));
            for (const item of docs) {
                await api.removeDoc(item.notebookId, item.path);
            }
            ctx.undoManager.push({
                kind: "delete-docs",
                docs: snapshots,
                deletedAtMs,
                label: ctx.t("undoActionDelete", {count: snapshots.length}),
            });
            showMessage(ctx.t("msgDeleted", {count: docs.length}), 2500);
            await ctx.loadTabContent(ctx.getActiveTab());
        },
    });
}

export async function pasteItems(ctx: ExplorerContext, targetEntry?: ExplorerEntry): Promise<void> {
    if (!ctx.clipboard || ctx.clipboard.items.length === 0) {
        return;
    }
    let targetNotebookId = "";
    let targetParentPath = "/";
    let targetDocId: string | undefined;

    if (targetEntry) {
        targetNotebookId = targetEntry.notebookId;
        if (targetEntry.kind === "notebook") {
            targetParentPath = "/";
            targetDocId = targetEntry.notebookId;
        } else {
            targetParentPath = targetEntry.path;
            targetDocId = targetEntry.id;
        }
    } else {
        const loc = ctx.getActiveTab().location;
        if (loc.kind === "notebook") {
            targetNotebookId = loc.notebookId;
            targetParentPath = "/";
            targetDocId = loc.notebookId;
        } else if (loc.kind === "doc") {
            targetNotebookId = loc.notebookId;
            targetParentPath = loc.docPath;
            targetDocId = loc.docId;
        }
    }

    if (!targetNotebookId || !targetDocId) {
        return;
    }

    const items = ctx.clipboard.items.filter((e) => e.kind === "doc");
    if (items.length === 0) {
        return;
    }

    try {
        if (ctx.clipboard.mode === "cut") {
            if (isInvalidMoveTarget(items, targetNotebookId, targetParentPath)) {
                showMessage(ctx.t("msgMoveInvalid"), 3500, "error");
                return;
            }
            const moveSnapshots = items.map((item) => ({
                docId: item.id,
                name: item.name,
                originalParentId: extractParentTargetId(item.notebookId, item.path),
            }));
            await api.moveDocsByID(
                items.map((i) => i.id),
                targetDocId,
            );
            ctx.undoManager.push({
                kind: "move-docs",
                items: moveSnapshots,
                targetId: targetDocId,
                label: ctx.t("undoActionMove", {count: moveSnapshots.length}),
            });
            ctx.clipboard = null;
            showMessage(ctx.t("msgMoved", {count: items.length}), 2500);
        } else {
            const res = await api.pasteCopiedDocs(
                items,
                targetNotebookId,
                targetParentPath,
                targetDocId,
            );
            if (res.createdIds.length > 0) {
                ctx.undoManager.push({
                    kind: "paste-copy-docs",
                    createdIds: [...res.createdIds],
                    label: ctx.t("undoActionPaste", {count: res.createdIds.length}),
                });
            }
            if (res.childrenSkipped) {
                showMessage(ctx.t("msgPasteChildrenSkipped"), 4500);
            } else {
                showMessage(ctx.t("msgPasted"), 2500);
            }
        }
        ctx.navTreeState.clear();
        await ctx.loadTabContent(ctx.getActiveTab());
        ctx.focusShellSafely();
    } catch (error) {
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
    }
}

export async function moveDocsToTarget(ctx: ExplorerContext, sources: ExplorerEntry[], targetId: string): Promise<void> {
    const docs = sources.filter((item) => item.kind === "doc");
    if (docs.length === 0) {
        return;
    }
    const moveSnapshots = docs.map((item) => ({
        docId: item.id,
        name: item.name,
        originalParentId: extractParentTargetId(item.notebookId, item.path),
    }));
    try {
        await api.moveDocsByID(
            docs.map((s) => s.id),
            targetId,
        );
        ctx.undoManager.push({
            kind: "move-docs",
            items: moveSnapshots,
            targetId,
            label: ctx.t("undoActionMove", {count: moveSnapshots.length}),
        });
        ctx.navTreeState.clear();
        showMessage(ctx.t("msgMoved", {count: docs.length}), 2500);
        await ctx.loadTabContent(ctx.getActiveTab());
        ctx.focusShellSafely();
    } catch (error) {
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
    }
}

export async function duplicateEntries(ctx: ExplorerContext, entries: ExplorerEntry[], withSubTree: boolean): Promise<void> {
    const docs = entries.filter((e) => e.kind === "doc");
    if (docs.length === 0) {
        return;
    }
    try {
        const createdIds: string[] = [];
        let childrenSkipped = false;
        for (const doc of docs) {
            const res = await api.duplicateDoc(doc.id, withSubTree && doc.subFileCount > 0);
            createdIds.push(res.id);
            if (res.childrenSkipped) {
                childrenSkipped = true;
            }
        }
        if (createdIds.length > 0) {
            ctx.undoManager.push({
                kind: "duplicate-docs",
                createdIds,
                label: ctx.t("undoActionDuplicate", {count: createdIds.length}),
            });
        }
        ctx.navTreeState.clear();
        showMessage(
            childrenSkipped
                ? ctx.t("msgPasteChildrenSkipped")
                : ctx.t("msgDuplicated", {count: createdIds.length}),
            2800,
        );
        await ctx.loadTabContent(ctx.getActiveTab());
        ctx.focusShellSafely();
    } catch (error) {
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
    }
}

export function openMoveTargetDialog(ctx: ExplorerContext, entries: ExplorerEntry[]): void {
    const docs = entries.filter((e) => e.kind === "doc");
    if (docs.length === 0) {
        return;
    }

    interface MoveTargetCandidate {
        targetId: string;
        notebookId: string;
        docPath: string;
        title: string;
        subtitle: string;
        icon: string;
        kind: "notebook" | "doc";
    }

    let selectedTargetId: string | null = null;
    let searchTimer: number | null = null;
    let querySeq = 0;

    const baseCandidates: MoveTargetCandidate[] = ctx.notebooks
        .filter((nb) => !nb.closed)
        .map((nb) => ({
            targetId: nb.id,
            notebookId: nb.id,
            docPath: "/",
            title: nb.name,
            subtitle: ctx.t("moveTargetNotebookRoot"),
            icon: nb.icon,
            kind: "notebook",
        }));

    const activeTab = ctx.getActiveTab();
    for (const item of activeTab.entries) {
        if (item.kind === "doc") {
            baseCandidates.push({
                targetId: item.id,
                notebookId: item.notebookId,
                docPath: item.path,
                title: item.name,
                subtitle: formatFullHPath(item.notebookName, item.hPath),
                icon: item.icon,
                kind: "doc",
            });
        }
    }

    const dialog = new Dialog({
        title: ctx.t("moveTargetDialogTitle"),
        width: "500px",
        content: `<div class="b3-dialog__content de-move-picker">
<input type="text" class="b3-text-field fn__block de-move-picker__search" id="deMoveFilterInput">
<div class="de-move-picker__list" id="deMoveList"></div>
</div>
<div class="b3-dialog__action de-dialog-action">
<button type="button" class="b3-button b3-button--cancel" id="deMoveCancelBtn"></button>
<div class="fn__space"></div>
<button type="button" class="b3-button b3-button--text" id="deMoveConfirmBtn" disabled></button>
</div>`,
        destroyCallback: () => {
            if (searchTimer !== null) {
                window.clearTimeout(searchTimer);
                searchTimer = null;
            }
        },
    });

    const filterInput = dialog.element.querySelector<HTMLInputElement>("#deMoveFilterInput");
    const listEl = dialog.element.querySelector<HTMLElement>("#deMoveList");
    const cancelBtn = dialog.element.querySelector<HTMLButtonElement>("#deMoveCancelBtn");
    const confirmBtn = dialog.element.querySelector<HTMLButtonElement>("#deMoveConfirmBtn");

    if (filterInput) {
        filterInput.placeholder = ctx.t("moveTargetFilterPlaceholder");
    }
    if (cancelBtn) {
        cancelBtn.textContent = ctx.t("cancel");
        cancelBtn.addEventListener("click", () => dialog.destroy());
    }

    const commitMove = (targetId: string): void => {
        dialog.destroy();
        void ctx.moveDocsToTarget(docs, targetId);
    };

    if (confirmBtn) {
        confirmBtn.textContent = ctx.t("confirm");
        confirmBtn.addEventListener("click", () => {
            if (selectedTargetId) {
                commitMove(selectedTargetId);
            }
        });
    }

    const renderCandidates = (candidates: MoveTargetCandidate[], filterText: string): void => {
        if (!listEl) {
            return;
        }
        listEl.replaceChildren();
        const q = filterText.trim().toLowerCase();
        const seen = new Set<string>();
        const filtered = candidates.filter((c) => {
            if (seen.has(c.targetId)) {
                return false;
            }
            seen.add(c.targetId);
            if (!q) {
                return true;
            }
            return `${c.title} ${c.subtitle}`.toLowerCase().includes(q);
        });

        if (filtered.length === 0) {
            const empty = ctx.doc.createElement("div");
            empty.className = "de-move-picker__empty";
            empty.textContent = ctx.t("moveTargetEmpty");
            listEl.appendChild(empty);
            return;
        }

        for (const cand of filtered.slice(0, 80)) {
            const invalid = isInvalidMoveTarget(docs, cand.notebookId, cand.docPath);
            const row = ctx.doc.createElement("button");
            row.type = "button";
            row.className = `de-move-picker__item${selectedTargetId === cand.targetId ? " is-selected" : ""}`;
            row.disabled = invalid;

            row.appendChild(
                renderFileTreeIconElement(
                    ctx.doc,
                    cand.icon,
                    cand.kind === "notebook" ? "notebook" : "folder",
                    "de-move-picker__icon",
                    cand.targetId,
                ),
            );
            const meta = ctx.doc.createElement("div");
            meta.className = "de-move-picker__meta";
            const titleEl = ctx.doc.createElement("div");
            titleEl.className = "de-move-picker__title";
            titleEl.textContent = cand.title;
            const subEl = ctx.doc.createElement("div");
            subEl.className = "de-move-picker__sub";
            subEl.textContent = cand.subtitle;
            meta.append(titleEl, subEl);
            row.appendChild(meta);

            row.addEventListener("click", () => {
                if (row.disabled) {
                    return;
                }
                selectedTargetId = cand.targetId;
                if (confirmBtn) {
                    confirmBtn.disabled = false;
                }
                for (const sibling of listEl.querySelectorAll(".de-move-picker__item")) {
                    sibling.classList.toggle("is-selected", sibling === row);
                }
            });
            row.addEventListener("dblclick", () => {
                if (!row.disabled) {
                    commitMove(cand.targetId);
                }
            });

            listEl.appendChild(row);
        }
    };

    renderCandidates(baseCandidates, "");

    filterInput?.addEventListener("input", () => {
        const raw = filterInput.value;
        renderCandidates(baseCandidates, raw);
        if (searchTimer !== null) {
            window.clearTimeout(searchTimer);
        }
        const trimmed = raw.trim();
        if (!trimmed) {
            return;
        }
        const seq = ++querySeq;
        searchTimer = window.setTimeout(() => {
            searchTimer = null;
            void api.searchDocsRecursive(trimmed, {kind: "home"}, ctx.notebookNames)
                .then((hits) => {
                    if (seq !== querySeq || !dialog.element.isConnected) {
                        return;
                    }
                    const merged: MoveTargetCandidate[] = [
                        ...baseCandidates,
                        ...hits.map((h) => ({
                            targetId: h.id,
                            notebookId: h.notebookId,
                            docPath: h.path,
                            title: h.name,
                            subtitle: formatFullHPath(h.notebookName, h.hPath),
                            icon: h.icon,
                            kind: "doc" as const,
                        })),
                    ];
                    renderCandidates(merged, filterInput.value);
                })
                .catch(() => {
                    // 搜索退化为仅展示本地候选
                });
        }, 180);
    });

    filterInput?.focus({preventScroll: true});
}

export function changeEntryIcon(ctx: ExplorerContext, entry: ExplorerEntry, position: {x: number; y: number}): void {
    if (typeof openEmoji !== "function") {
        return;
    }
    const previousIcon = entry.icon;
    openEmoji({
        position: {x: position.x, y: position.y, w: 0, h: 0},
        targetID: entry.kind === "doc" ? entry.id : undefined,
        selectedCB: (emoji) => {
            void (async () => {
                try {
                    if (entry.kind === "notebook") {
                        await api.setNotebookIcon(entry.notebookId, emoji);
                        ctx.undoManager.push({
                            kind: "change-notebook-icon",
                            notebookId: entry.notebookId,
                            previousIcon,
                            label: ctx.t("undoActionChangeIcon", {name: entry.name}),
                        });
                        await syncPinnedMeta(ctx, entry.notebookId, "notebook", {icon: emoji});
                        await ctx.reloadNotebooks();
                    } else {
                        await api.setBlockIcon(entry.id, emoji);
                        ctx.undoManager.push({
                            kind: "change-doc-icon",
                            docId: entry.id,
                            previousIcon,
                            label: ctx.t("undoActionChangeIcon", {name: entry.name}),
                        });
                        await syncPinnedMeta(ctx, entry.id, "doc", {icon: emoji});
                    }
                    ctx.navTreeState.clear();
                    showMessage(ctx.t("msgIconUpdated"), 2000);
                    await ctx.loadTabContent(ctx.getActiveTab());
                } catch (error) {
                    showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 4500, "error");
                }
            })();
        },
    });
}

export function isPinned(ctx: ExplorerContext, entry: ExplorerEntry): boolean {
    return ctx.settings.pinnedItems.some(
        (pin) => pin.kind === entry.kind && pin.id === entry.id,
    );
}

export async function togglePin(ctx: ExplorerContext, entry: ExplorerEntry): Promise<void> {
    const previousPinnedItems = ctx.settings.pinnedItems.map((item) => ({...item}));
    const exists = ctx.isPinned(entry);
    let nextPins: PinnedItem[];
    if (exists) {
        nextPins = ctx.settings.pinnedItems.filter(
            (pin) => !(pin.kind === entry.kind && pin.id === entry.id),
        );
    } else {
        nextPins = [
            ...ctx.settings.pinnedItems,
            {
                kind: entry.kind,
                id: entry.id,
                notebookId: entry.notebookId,
                notebookName: entry.notebookName,
                name: entry.name,
                path: normalizeDocPath(entry.path),
                hPath: entry.hPath,
                icon: entry.icon,
            },
        ];
    }
    try {
        const next = await ctx.store.update({pinnedItems: nextPins});
        ctx.settings = next;
        ctx.undoManager.push({
            kind: "toggle-pin",
            previousPinnedItems,
            label: ctx.t("undoActionPin"),
        });
        showMessage(ctx.t(exists ? "msgUnpinned" : "msgPinned"), 2000);
        ctx.renderCommandBar();
        ctx.renderNavPane();
        if (ctx.getActiveTab().location.kind === "home") {
            await ctx.loadTabContent(ctx.getActiveTab());
        }
    } catch {
        // 写盘失败已在 SettingsStore 提示
    }
}

export function focusShellSafely(ctx: ExplorerContext): void {
    if (!ctx.destroyed && ctx.shellEl?.isConnected) {
        ctx.shellEl.focus({preventScroll: true});
    }
}

export function getUndoMenuLabel(ctx: ExplorerContext): string {
    const action = ctx.undoManager.peek();
    if (!action) {
        return ctx.t("undo");
    }
    return ctx.t("undoWithAction", {action: action.label});
}

export async function performUndo(ctx: ExplorerContext): Promise<void> {
    if (ctx.undoing) {
        return;
    }
    const action = ctx.undoManager.pop();
    if (!action) {
        showMessage(ctx.t("msgNothingToUndo"), 2000);
        return;
    }

    ctx.undoing = true;
    ctx.renderCommandBar();
    try {
        switch (action.kind) {
            case "rename-doc": {
                try {
                    await api.renameDocByID(action.docId, action.oldTitle);
                } catch {
                    await api.renameDoc(action.notebookId, action.docPath, action.oldTitle);
                }
                await syncPinnedTitle(ctx, action.docId, "doc", action.oldTitle);
                break;
            }
            case "rename-notebook": {
                await api.renameNotebook(action.notebookId, action.oldName);
                await syncPinnedTitle(ctx, action.notebookId, "notebook", action.oldName);
                await ctx.reloadNotebooks();
                break;
            }
            case "move-docs": {
                const groups = new Map<string, string[]>();
                for (const item of action.items) {
                    const bucket = groups.get(item.originalParentId) ?? [];
                    bucket.push(item.docId);
                    groups.set(item.originalParentId, bucket);
                }
                for (const [parentId, docIds] of groups.entries()) {
                    await api.moveDocsByID(docIds, parentId);
                }
                ctx.navTreeState.clear();
                break;
            }
            case "create-doc": {
                await api.removeDocByID(action.docId);
                ctx.navTreeState.clear();
                break;
            }
            case "paste-copy-docs": {
                for (const id of action.createdIds) {
                    await api.removeDocByID(id);
                }
                ctx.navTreeState.clear();
                break;
            }
            case "delete-docs": {
                for (const item of action.docs) {
                    await api.rollbackDeletedDoc(
                        item.docId,
                        item.notebookId,
                        item.docPath,
                        action.deletedAtMs,
                    );
                }
                ctx.navTreeState.clear();
                break;
            }
            case "toggle-pin": {
                ctx.settings = await ctx.store.update({pinnedItems: action.previousPinnedItems});
                ctx.renderNavPane();
                break;
            }
            case "close-notebook": {
                await api.openNotebook(action.notebookId);
                await ctx.reloadNotebooks();
                break;
            }
            case "open-notebook": {
                await api.closeNotebook(action.notebookId);
                await ctx.reloadNotebooks();
                break;
            }
            case "duplicate-docs": {
                for (const id of action.createdIds) {
                    await api.removeDocByID(id);
                }
                ctx.navTreeState.clear();
                break;
            }
            case "change-doc-icon": {
                await api.setBlockIcon(action.docId, action.previousIcon);
                await syncPinnedMeta(ctx, action.docId, "doc", {icon: action.previousIcon});
                ctx.navTreeState.clear();
                break;
            }
            case "change-notebook-icon": {
                await api.setNotebookIcon(action.notebookId, action.previousIcon);
                await syncPinnedMeta(ctx, action.notebookId, "notebook", {icon: action.previousIcon});
                await ctx.reloadNotebooks();
                ctx.navTreeState.clear();
                break;
            }
        }
        showMessage(ctx.t("msgUndone", {action: action.label}), 2500);
        await ctx.loadTabContent(ctx.getActiveTab());
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (msg === "NO_DELETE_HISTORY") {
            showMessage(ctx.t("msgUndoDeleteNoHistory"), 4500, "error");
        } else {
            showMessage(ctx.t("msgOperationFailed", {error: msg}), 5000, "error");
        }
    } finally {
        ctx.undoing = false;
        ctx.renderCommandBar();
        ctx.focusShellSafely();
    }
}

async function syncPinnedTitle(ctx: ExplorerContext, id: string, kind: "notebook" | "doc", nextTitle: string): Promise<void> {
    await syncPinnedMeta(ctx, id, kind, {name: nextTitle});
}

async function syncPinnedMeta(ctx: ExplorerContext, 
    id: string,
    kind: "notebook" | "doc",
    patch: {name?: string; icon?: string},
): Promise<void> {
    const idx = ctx.settings.pinnedItems.findIndex((p) => p.kind === kind && p.id === id);
    if (idx < 0) {
        return;
    }
    const nextPins = ctx.settings.pinnedItems.map((pin, index) =>
        index === idx
            ? {
                ...pin,
                ...(patch.name !== undefined ? {name: patch.name} : {}),
                ...(patch.name !== undefined && kind === "notebook" ? {notebookName: patch.name} : {}),
                ...(patch.icon !== undefined ? {icon: patch.icon} : {}),
            }
            : pin,
    );
    try {
        ctx.settings = await ctx.store.update({pinnedItems: nextPins});
    } catch {
        // 同步固定项失败不阻断撤销主流程
    }
}
