import {Dialog, openEmoji, showMessage} from "siyuan";
import * as api from "../../api/siyuanApi";
import {
    computeReorderedIds,
    getEntrySelectionKey,
    isInvalidMoveTarget,
    pruneDescendantEntries,
} from "../../state/explorerLogic";
import {extractParentTargetId} from "../../state/undoManager";
import type {ExplorerEntry, PinnedItem} from "../../types";
import {formatFullHPath, normalizeDocPath, renderFileTreeIconElement} from "../../utils/format";
import {bindInputContextMenu, closeAllTrackedMenus} from "../contextMenu";
import type {ExplorerContext} from "./context";
import {openConfirmDialog, openSafeInputDialog} from "./notebookOperations";

function pruneClipboardByDocIds(ctx: ExplorerContext, docIds: ReadonlySet<string>): void {
    if (!ctx.clipboard || docIds.size === 0) {
        return;
    }
    const remaining = ctx.clipboard.items.filter((item) => !docIds.has(item.id));
    ctx.clipboard = remaining.length > 0 ? {...ctx.clipboard, items: remaining} : null;
}

function isDocPathAffected(targetNotebookId: string, targetPath: string, deletedDocs: ReadonlyArray<{notebookId: string; docPath: string}>): boolean {
    const normTarget = normalizeDocPath(targetPath);
    return deletedDocs.some((doc) => {
        if (doc.notebookId !== targetNotebookId) {
            return false;
        }
        const normDel = normalizeDocPath(doc.docPath);
        if (normTarget === normDel) {
            return true;
        }
        const prefix = `${normDel.replace(/\.sy$/i, "")}/`;
        return normTarget.startsWith(prefix);
    });
}

function invalidateInactiveTabs(ctx: ExplorerContext): void {
    for (const t of ctx.tabs) {
        if (t.id !== ctx.activeTabId) {
            t.loaded = false;
        }
    }
}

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

    openSafeInputDialog(ctx, {
        title: ctx.t("promptNewDocTitle"),
        value: ctx.t("promptDefaultDocName"),
        onConfirm: async (value, dialog) => {
            const title = value.trim();
            if (!title) {
                showMessage(ctx.t("msgCannotRenameEmpty"), 3000, "error");
                return;
            }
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
                ctx.invalidateNavTree(true);
                showMessage(ctx.t("msgCreatedDoc", {name: title}), 2500);
                invalidateInactiveTabs(ctx);
                await ctx.loadTabContent(ctx.getActiveTab(), {silent: true});
                ctx.focusShellSafely();
            } catch (error) {
                showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
            }
        },
    });
}

export async function createDailyNoteForNotebook(ctx: ExplorerContext, entry: ExplorerEntry): Promise<void> {
    try {
        const {id} = await api.createDailyNote(entry.notebookId);
        ctx.openDocById(id, ctx.getPrimaryOpenMode());
        ctx.invalidateNavTree(true);
        invalidateInactiveTabs(ctx);
        await ctx.loadTabContent(ctx.getActiveTab(), {silent: true});
    } catch (error) {
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
    }
}

export function startRename(ctx: ExplorerContext, entry: ExplorerEntry): void {
    if (entry.kind === "notebook" && entry.closed) {
        showMessage(ctx.t("msgReadOnlyNotebookClosed"), 3000, "error");
        return;
    }
    const selectionKey = getEntrySelectionKey(entry);
    const isVisibleInMain = ctx
        .getAllVisibleEntries(ctx.getActiveTab())
        .some((item) => getEntrySelectionKey(item) === selectionKey);
    if (!isVisibleInMain) {
        // 条目仅在左侧导航树可见、未在主区渲染时，改用输入弹窗重命名，避免 renamingId 悬空阻塞主区点击
        openSafeInputDialog(ctx, {
            title: ctx.t("rename"),
            value: entry.name,
            onConfirm: async (value, dialog) => {
                const nextTitle = value.trim();
                if (!nextTitle) {
                    showMessage(ctx.t("msgCannotRenameEmpty"), 3000, "error");
                    return;
                }
                dialog.destroy();
                if (nextTitle !== entry.name) {
                    await ctx.performRename(entry, nextTitle);
                }
            },
        });
        return;
    }
    closeAllTrackedMenus();
    ctx.renamingId = selectionKey;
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
        ctx.invalidateNavTree(true);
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
        // 乐观更新标题并以静默模式刷新，避免加载占位清空列表导致跳回顶部
        entry.name = nextTitle;
        invalidateInactiveTabs(ctx);
        await ctx.loadTabContent(ctx.getActiveTab(), {silent: true});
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
            const succeededSnapshots: Array<{docId: string; notebookId: string; docPath: string; name: string}> = [];
            let firstError: unknown = null;
            for (const item of docs) {
                try {
                    await api.removeDoc(item.notebookId, item.path);
                    succeededSnapshots.push({
                        docId: item.id,
                        notebookId: item.notebookId,
                        docPath: item.path,
                        name: item.name,
                    });
                } catch (error) {
                    firstError = error;
                    break;
                }
            }
            if (succeededSnapshots.length > 0) {
                const deletedIdSet = new Set(succeededSnapshots.map((s) => s.docId));
                pruneClipboardByDocIds(ctx, deletedIdSet);
                ctx.undoManager.push({
                    kind: "delete-docs",
                    docs: succeededSnapshots,
                    deletedAtMs,
                    label: ctx.t("undoActionDelete", {count: succeededSnapshots.length}),
                });
                ctx.invalidateNavTree(true);
                const remainingPins = ctx.settings.pinnedItems.filter(
                    (pin) => !(pin.kind === "doc" && (deletedIdSet.has(pin.id) || isDocPathAffected(pin.notebookId, pin.path, succeededSnapshots))),
                );
                if (remainingPins.length !== ctx.settings.pinnedItems.length) {
                    try {
                        ctx.settings = await ctx.store.update({pinnedItems: remainingPins});
                    } catch {
                        // 清理固定项失败不影响删除结果
                    }
                }
                if (!firstError) {
                    showMessage(ctx.t("msgDeleted", {count: succeededSnapshots.length}), 2500);
                }
                const isLocDeleted = (loc: typeof ctx.tabs[number]["location"]): boolean => {
                    if (loc.kind === "doc") {
                        return deletedIdSet.has(loc.docId)
                            || isDocPathAffected(loc.notebookId, loc.docPath, succeededSnapshots);
                    }
                    if (loc.kind === "search") {
                        return isLocDeleted(loc.scope);
                    }
                    return false;
                };
                const fallbackForDeleted = (loc: typeof ctx.tabs[number]["location"]): typeof ctx.tabs[number]["location"] => {
                    if (loc.kind === "doc") {
                        return {kind: "notebook", notebookId: loc.notebookId, notebookName: loc.notebookName};
                    }
                    if (loc.kind === "search") {
                        return fallbackForDeleted(loc.scope);
                    }
                    return {kind: "home"};
                };
                const tab = ctx.getActiveTab();
                let activeAffected = false;
                for (const t of ctx.tabs) {
                    const prevIdx = t.historyIndex;
                    const kept: typeof t.history = [];
                    let nextIdx = -1;
                    t.history.forEach((loc, idx) => {
                        if (!isLocDeleted(loc)) {
                            kept.push(loc);
                            if (idx <= prevIdx) {
                                nextIdx = kept.length - 1;
                            }
                        }
                    });
                    const locDeleted = isLocDeleted(t.location);
                    if (t.id === tab.id && locDeleted) {
                        activeAffected = true;
                    }
                    if (locDeleted) {
                        const fallback = fallbackForDeleted(t.location);
                        t.location = fallback;
                        t.history = kept.length > 0 ? [...kept, fallback] : [fallback];
                        t.historyIndex = t.history.length - 1;
                    } else if (kept.length !== t.history.length) {
                        t.history = kept.length > 0 ? kept : [t.location];
                        t.historyIndex = Math.min(t.history.length - 1, Math.max(0, nextIdx));
                    }
                    if (t.id !== tab.id) {
                        t.loaded = false;
                    }
                }
                if (activeAffected) {
                    ctx.emitStateChange();
                } else {
                    ctx.renderTabBar();
                }
                await ctx.loadTabContent(tab, {silent: true});
            }
            if (firstError) {
                throw firstError;
            }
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

    const targetNb = ctx.notebooks.find((n) => n.id === targetNotebookId);
    if (targetNb?.closed) {
        showMessage(ctx.t("msgReadOnlyNotebookClosed"), 3500, "error");
        return;
    }

    const items = pruneDescendantEntries(ctx.clipboard.items.filter((e) => e.kind === "doc"));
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
        const activeTab = ctx.getActiveTab();
        for (const tab of ctx.tabs) {
            if (tab.id !== activeTab.id) {
                tab.loaded = false;
            }
        }
        ctx.invalidateNavTree(true);
        invalidateInactiveTabs(ctx);
        await ctx.loadTabContent(activeTab, {silent: true});
        ctx.focusShellSafely();
    } catch (error) {
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
    }
}

export async function moveDocsToTarget(ctx: ExplorerContext, sources: ExplorerEntry[], targetId: string): Promise<void> {
    const docs = pruneDescendantEntries(sources.filter((item) => item.kind === "doc"));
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
        pruneClipboardByDocIds(ctx, new Set(docs.map((d) => d.id)));
        ctx.undoManager.push({
            kind: "move-docs",
            items: moveSnapshots,
            targetId,
            label: ctx.t("undoActionMove", {count: moveSnapshots.length}),
        });
        ctx.invalidateNavTree(true);
        showMessage(ctx.t("msgMoved", {count: docs.length}), 2500);
        invalidateInactiveTabs(ctx);
        await ctx.loadTabContent(ctx.getActiveTab(), {silent: true});
        ctx.focusShellSafely();
    } catch (error) {
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
    }
}

const CUSTOM_SORT_MODE = 6;
const FOLLOW_FILETREE_SORT_MODE = 15;

interface SiyuanSortWindow {
    siyuan?: {
        config?: {
            fileTree?: {
                sort?: number;
            };
        };
        layout?: {
            leftDock?: {
                data?: {
                    file?: {
                        onFiletreeSortChanged?: (data: unknown) => void;
                        onNotebookSortChanged?: () => void;
                        init?: (init?: boolean) => void;
                    };
                };
            };
        };
    };
}

function getGlobalFileTreeSortMode(ctx: ExplorerContext): number | undefined {
    const win = ctx.doc.defaultView as SiyuanSortWindow | null;
    const mode = win?.siyuan?.config?.fileTree?.sort;
    return typeof mode === "number" ? mode : undefined;
}

/** 兼容未内置排序 WS 推送的旧版思源：在缺乏原生推送处理函数时主动刷新左侧文档树。 */
function refreshLegacyHostFileTree(ctx: ExplorerContext, kind: "doc" | "notebook"): void {
    const win = ctx.doc.defaultView as SiyuanSortWindow | null;
    const fileDock = win?.siyuan?.layout?.leftDock?.data?.file;
    if (!fileDock || typeof fileDock.init !== "function") {
        return;
    }
    const hasNativePushHandler = kind === "doc"
        ? typeof fileDock.onFiletreeSortChanged === "function"
        : typeof fileDock.onNotebookSortChanged === "function";
    if (!hasNativePushHandler) {
        try {
            fileDock.init(false);
        } catch {
            // 忽略宿主文档树未初始化时的刷新异常
        }
    }
}

async function resolveEffectiveDocContainerSortMode(
    ctx: ExplorerContext,
    notebookId: string,
    tabEffectiveSortMode: number | undefined,
): Promise<number> {
    if (typeof tabEffectiveSortMode === "number") {
        return tabEffectiveSortMode;
    }
    const nb = ctx.notebooks.find((item) => item.id === notebookId);
    let nbMode = nb?.sortMode;
    if (nbMode === undefined) {
        const conf = await api.getNotebookConf(notebookId).catch(() => null);
        nbMode = conf?.sortMode;
    }
    if (nbMode === CUSTOM_SORT_MODE) {
        return CUSTOM_SORT_MODE;
    }
    if (nbMode === undefined || nbMode === FOLLOW_FILETREE_SORT_MODE) {
        return getGlobalFileTreeSortMode(ctx) ?? CUSTOM_SORT_MODE;
    }
    return nbMode;
}

function askSwitchToCustomSort(ctx: ExplorerContext): Promise<boolean> {
    return new Promise((resolve) => {
        let settled = false;
        const finish = (ok: boolean): void => {
            if (settled) {
                return;
            }
            settled = true;
            resolve(ok);
        };
        const dialog = new Dialog({
            title: ctx.t("reorderSwitchCustomSortTitle"),
            width: "460px",
            content: `<div class="b3-dialog__content"><div class="ft__breakword"></div></div>
<div class="b3-dialog__action de-dialog-action">
<button type="button" class="b3-button b3-button--cancel b3-button--focus-visible" id="deSortSwitchCancelBtn"></button>
<div class="fn__space"></div>
<button type="button" class="b3-button b3-button--text b3-button--focus-visible" id="deSortSwitchOkBtn"></button>
</div>`,
            destroyCallback: () => finish(false),
        });
        const msgEl = dialog.element.querySelector<HTMLElement>(".ft__breakword");
        if (msgEl) {
            msgEl.textContent = ctx.t("reorderSwitchCustomSortMessage");
        }
        const cancelBtn = dialog.element.querySelector<HTMLButtonElement>("#deSortSwitchCancelBtn");
        const okBtn = dialog.element.querySelector<HTMLButtonElement>("#deSortSwitchOkBtn");
        if (cancelBtn) {
            cancelBtn.textContent = ctx.t("cancel");
            cancelBtn.addEventListener("click", () => {
                finish(false);
                dialog.destroy();
            });
        }
        if (okBtn) {
            okBtn.textContent = ctx.t("reorderSwitchCustomSortConfirm");
            okBtn.addEventListener("click", () => {
                finish(true);
                dialog.destroy();
            });
        }
    });
}

/**
 * 在「文档树顺序」视图下将选中文档或笔记本拖动排序，并实时持久化且同步至思源文档树侧。
 */
export async function reorderEntries(
    ctx: ExplorerContext,
    sourceIds: string[],
    targetId: string,
    visualPosition: "before" | "after",
): Promise<void> {
    const tab = ctx.getActiveTab();
    if (tab.sortField !== "sort" || tab.groupBy !== "none" || tab.searchQuery.trim()) {
        return;
    }
    const loc = tab.location;
    const treePosition: "before" | "after" = tab.sortOrder === "desc"
        ? (visualPosition === "before" ? "after" : "before")
        : visualPosition;

    if (loc.kind === "workspace") {
        const currentIds = tab.entries.map((entry) => entry.id);
        const nextIds = computeReorderedIds(currentIds, sourceIds, targetId, treePosition);
        if (!nextIds) {
            return;
        }
        try {
            await api.changeNotebookSort(nextIds);
            ctx.undoManager.push({
                kind: "reorder-notebooks",
                previousNotebookIds: currentIds,
                label: ctx.t("undoActionReorder"),
            });
            refreshLegacyHostFileTree(ctx, "notebook");
            const globalSort = getGlobalFileTreeSortMode(ctx);
            if (globalSort !== undefined && globalSort !== CUSTOM_SORT_MODE) {
                showMessage(ctx.t("msgNotebookReorderNeedsCustomSort"), 4000);
            }
            const byId = new Map(tab.entries.map((entry) => [entry.id, entry]));
            tab.entries = nextIds
                .map((id, idx) => {
                    const entry = byId.get(id);
                    return entry ? {...entry, sort: idx + 1} : null;
                })
                .filter((item): item is ExplorerEntry => Boolean(item));
            await ctx.reloadNotebooks();
            ctx.invalidateNavTree(true);
            invalidateInactiveTabs(ctx);
            await ctx.loadTabContent(tab, {silent: true});
            ctx.focusShellSafely();
        } catch (error) {
            showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
        }
        return;
    }

    if (loc.kind !== "notebook" && loc.kind !== "doc") {
        return;
    }
    const targetNb = ctx.notebooks.find((n) => n.id === loc.notebookId);
    if (targetNb?.closed) {
        showMessage(ctx.t("msgReadOnlyNotebookClosed"), 3500, "error");
        return;
    }

    const currentIds = tab.entries.map((entry) => entry.id);
    const nextIds = computeReorderedIds(currentIds, sourceIds, targetId, treePosition);
    if (!nextIds) {
        return;
    }

    const byId = new Map(tab.entries.map((entry) => [entry.id, entry]));
    const previousPaths = tab.entries.map((entry) => entry.path);
    const nextPaths = nextIds.map((id) => byId.get(id)!.path);

    try {
        const effectiveMode = await resolveEffectiveDocContainerSortMode(ctx, loc.notebookId, tab.effectiveSortMode);
        if (effectiveMode !== CUSTOM_SORT_MODE) {
            const confirmed = await askSwitchToCustomSort(ctx);
            if (!confirmed) {
                return;
            }
            if (loc.kind === "doc") {
                try {
                    await api.setDocSortMode(loc.docId, CUSTOM_SORT_MODE);
                } catch {
                    await api.setNotebookConf(loc.notebookId, {sortMode: CUSTOM_SORT_MODE});
                    if (targetNb) {
                        targetNb.sortMode = CUSTOM_SORT_MODE;
                    }
                }
            } else {
                await api.setNotebookConf(loc.notebookId, {sortMode: CUSTOM_SORT_MODE});
                if (targetNb) {
                    targetNb.sortMode = CUSTOM_SORT_MODE;
                }
            }
            tab.effectiveSortMode = CUSTOM_SORT_MODE;
        }

        await api.changeFileTreeSort(loc.notebookId, nextPaths);
        ctx.undoManager.push({
            kind: "reorder-docs",
            notebookId: loc.notebookId,
            previousPaths,
            label: ctx.t("undoActionReorder"),
        });
        refreshLegacyHostFileTree(ctx, "doc");

        tab.entries = nextIds
            .map((id, idx) => {
                const entry = byId.get(id);
                return entry ? {...entry, sort: idx + 1} : null;
            })
            .filter((item): item is ExplorerEntry => Boolean(item));
        ctx.renderMainPane();
        ctx.invalidateNavTree(true);
        invalidateInactiveTabs(ctx);
        await ctx.loadTabContent(tab, {silent: true});
        ctx.focusShellSafely();
    } catch (error) {
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
    }
}

export async function duplicateEntries(ctx: ExplorerContext, entries: ExplorerEntry[], withSubTree: boolean): Promise<void> {
    const filteredDocs = entries.filter((e) => e.kind === "doc");
    const docs = withSubTree ? pruneDescendantEntries(filteredDocs) : filteredDocs;
    if (docs.length === 0) {
        return;
    }
    const createdIds: string[] = [];
    let childrenSkipped = false;
    let firstError: unknown = null;
    for (const doc of docs) {
        try {
            const hasChildren = withSubTree && (doc.subFileCount > 0 || await api.hasChildDocs(doc.notebookId, doc.path));
            const res = await api.duplicateDoc(doc.id, hasChildren, {
                notebookId: doc.notebookId,
                path: doc.path,
            });
            createdIds.push(res.id);
            if (res.childrenSkipped) {
                childrenSkipped = true;
            }
        } catch (error) {
            firstError = error;
            break;
        }
    }
    if (createdIds.length > 0) {
        ctx.undoManager.push({
            kind: "duplicate-docs",
            createdIds,
            label: ctx.t("undoActionDuplicate", {count: createdIds.length}),
        });
        ctx.invalidateNavTree(true);
        if (!firstError) {
            showMessage(
                childrenSkipped
                    ? ctx.t("msgPasteChildrenSkipped")
                    : ctx.t("msgDuplicated", {count: createdIds.length}),
                2800,
            );
        }
        invalidateInactiveTabs(ctx);
        await ctx.loadTabContent(ctx.getActiveTab(), {silent: true});
        ctx.focusShellSafely();
    }
    if (firstError) {
        showMessage(ctx.t("msgOperationFailed", {error: String(firstError)}), 5000, "error");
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
<div class="de-move-picker__list" id="deMoveList" role="listbox"></div>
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
    bindInputContextMenu(dialog.element, {t: (key) => ctx.t(key)});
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

        const visibleSlice = filtered.slice(0, 80);
        const selectedStillVisible = Boolean(
            selectedTargetId
            && visibleSlice.some(
                (cand) => cand.targetId === selectedTargetId && !isInvalidMoveTarget(docs, cand.notebookId, cand.docPath),
            ),
        );
        if (!selectedStillVisible) {
            selectedTargetId = null;
            if (confirmBtn) {
                confirmBtn.disabled = true;
            }
        }

        if (visibleSlice.length === 0) {
            const empty = ctx.doc.createElement("div");
            empty.className = "de-move-picker__empty";
            empty.textContent = ctx.t("moveTargetEmpty");
            listEl.appendChild(empty);
            return;
        }

        for (const cand of visibleSlice) {
            const invalid = isInvalidMoveTarget(docs, cand.notebookId, cand.docPath);
            const row = ctx.doc.createElement("button");
            row.type = "button";
            row.className = `de-move-picker__item${selectedTargetId === cand.targetId ? " is-selected" : ""}`;
            row.setAttribute("role", "option");
            row.setAttribute("aria-selected", String(selectedTargetId === cand.targetId));
            row.dataset.targetId = cand.targetId;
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
                    const active = sibling === row;
                    sibling.classList.toggle("is-selected", active);
                    sibling.setAttribute("aria-selected", String(active));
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

    filterInput?.addEventListener("keydown", (ev) => {
        if (!listEl) {
            return;
        }
        if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
            const enabledRows = Array.from(
                listEl.querySelectorAll<HTMLButtonElement>(".de-move-picker__item:not(:disabled)"),
            );
            if (enabledRows.length === 0) {
                return;
            }
            ev.preventDefault();
            const curIdx = enabledRows.findIndex((r) => r.classList.contains("is-selected"));
            const nextIdx = ev.key === "ArrowDown"
                ? (curIdx < 0 ? 0 : (curIdx + 1) % enabledRows.length)
                : (curIdx <= 0 ? enabledRows.length - 1 : curIdx - 1);
            const targetRow = enabledRows[nextIdx];
            targetRow.click();
            targetRow.scrollIntoView({block: "nearest"});
            return;
        }
        if (ev.key === "Enter" && selectedTargetId) {
            ev.preventDefault();
            commitMove(selectedTargetId);
        }
    });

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
                        ctx.docIconCache.set(entry.id, emoji);
                        ctx.undoManager.push({
                            kind: "change-doc-icon",
                            docId: entry.id,
                            previousIcon,
                            label: ctx.t("undoActionChangeIcon", {name: entry.name}),
                        });
                        await syncPinnedMeta(ctx, entry.id, "doc", {icon: emoji});
                    }
                    ctx.invalidateNavTree(true);
                    showMessage(ctx.t("msgIconUpdated"), 2000);
                    invalidateInactiveTabs(ctx);
                await ctx.loadTabContent(ctx.getActiveTab(), {silent: true});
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
            await ctx.loadTabContent(ctx.getActiveTab(), {silent: true});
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
    switch (action.kind) {
        case "rename-doc":
        case "rename-notebook":
            return ctx.t("undoMenuRename");
        case "move-docs":
            return ctx.t("undoMenuMove");
        case "create-doc":
            return ctx.t("undoMenuCreate");
        case "paste-copy-docs":
            return ctx.t("undoMenuPaste");
        case "delete-docs":
            return ctx.t("undoMenuDelete");
        case "duplicate-docs":
            return ctx.t("undoMenuDuplicate");
        case "change-doc-icon":
        case "change-notebook-icon":
            return ctx.t("undoMenuChangeIcon");
        case "toggle-pin":
            return ctx.t("undoMenuPin");
        case "close-notebook":
            return ctx.t("undoMenuCloseNotebook");
        case "open-notebook":
            return ctx.t("undoMenuOpenNotebook");
        case "reorder-docs":
        case "reorder-notebooks":
            return ctx.t("undoMenuReorder");
        default:
            return ctx.t("undo");
    }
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
                ctx.invalidateNavTree(true);
                break;
            }
            case "rename-notebook": {
                await api.renameNotebook(action.notebookId, action.oldName);
                await syncPinnedTitle(ctx, action.notebookId, "notebook", action.oldName);
                await ctx.reloadNotebooks();
                ctx.invalidateNavTree(true);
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
                pruneClipboardByDocIds(ctx, new Set(action.items.map((item) => item.docId)));
                ctx.invalidateNavTree(true);
                break;
            }
            case "create-doc": {
                await api.removeDocByID(action.docId);
                pruneClipboardByDocIds(ctx, new Set([action.docId]));
                ctx.invalidateNavTree(true);
                break;
            }
            case "paste-copy-docs": {
                for (const id of action.createdIds) {
                    await api.removeDocByID(id);
                }
                pruneClipboardByDocIds(ctx, new Set(action.createdIds));
                ctx.invalidateNavTree(true);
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
                ctx.invalidateNavTree(true);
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
                ctx.invalidateNavTree(true);
                break;
            }
            case "open-notebook": {
                await api.closeNotebook(action.notebookId);
                await ctx.reloadNotebooks();
                ctx.invalidateNavTree(true);
                break;
            }
            case "duplicate-docs": {
                for (const id of action.createdIds) {
                    await api.removeDocByID(id);
                }
                pruneClipboardByDocIds(ctx, new Set(action.createdIds));
                ctx.invalidateNavTree(true);
                break;
            }
            case "change-doc-icon": {
                await api.setBlockIcon(action.docId, action.previousIcon);
                ctx.docIconCache.set(action.docId, action.previousIcon);
                await syncPinnedMeta(ctx, action.docId, "doc", {icon: action.previousIcon});
                ctx.invalidateNavTree(true);
                break;
            }
            case "change-notebook-icon": {
                await api.setNotebookIcon(action.notebookId, action.previousIcon);
                await syncPinnedMeta(ctx, action.notebookId, "notebook", {icon: action.previousIcon});
                await ctx.reloadNotebooks();
                ctx.invalidateNavTree(true);
                break;
            }
            case "reorder-docs": {
                await api.changeFileTreeSort(action.notebookId, action.previousPaths);
                refreshLegacyHostFileTree(ctx, "doc");
                ctx.invalidateNavTree(true);
                break;
            }
            case "reorder-notebooks": {
                await api.changeNotebookSort(action.previousNotebookIds);
                refreshLegacyHostFileTree(ctx, "notebook");
                await ctx.reloadNotebooks();
                ctx.invalidateNavTree(true);
                break;
            }
        }
        showMessage(ctx.t("msgUndone", {action: action.label}), 2500);
        invalidateInactiveTabs(ctx);
        await ctx.loadTabContent(ctx.getActiveTab(), {silent: true});
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (msg === "NO_DELETE_HISTORY") {
            showMessage(ctx.t("msgUndoDeleteNoHistory"), 4500, "error");
        } else {
            showMessage(ctx.t("msgOperationFailed", {error: msg}), 5000, "error");
        }
        // 批量撤销中途失败时刷新界面，避免已部分回滚的条目与视图状态脱节
        ctx.invalidateNavTree(true);
        await ctx.loadTabContent(ctx.getActiveTab(), {silent: true});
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
