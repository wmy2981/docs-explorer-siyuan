import {
    expandDocTree,
    hideMessage,
    openAttributePanel,
    openEmoji,
    openTab,
    openWindow,
    showMessage,
} from "siyuan";
import * as api from "../../api/siyuanApi";
import {isOpenWindowSupported} from "../../plugin/hostHelpers";
import {getDocOpenModeMeta, resolveEffectiveDocOpenMode} from "../../state/settings";
import type {
    DocOpenMode,
    ExplorerEntry,
    ExplorerLocation,
    GroupBy,
    SortField,
    SortOrder,
    ViewMode,
} from "../../types";
import {copyPlainText, formatFullHPath, normalizeDocPath} from "../../utils/format";
import {logger} from "../../utils/logger";
import type {
    ContextMenuActions,
    CopyTextFormat,
    ExportActionKind,
    ImportZipFormat,
} from "../contextMenu";
import type {ExplorerContext} from "./context";
import {
    addDocsToFlashcardAction,
    collectDocTreePluginMenus,
    openAddToDatabaseDialog,
    openDocHistoryDialog,
    pinEntriesBatch,
    removeDocsFromFlashcardAction,
    setDocSortModeAction,
    setNotebooksSortModeAction,
} from "./nativeDocTreeActions";
import {openConfirmDialog, openNotebookPropertiesDialog, openSafeInputDialog} from "./notebookOperations";
import {HELP_NOTEBOOK_IDS, type SiyuanLayoutWindow} from "./types";

function isEntryEncrypted(ctx: ExplorerContext, entry: ExplorerEntry): boolean {
    if (entry.encrypted) {
        return true;
    }
    return Boolean(ctx.notebooks.find((nb) => nb.id === entry.notebookId)?.encrypted);
}

export async function revealInDocTree(ctx: ExplorerContext, id: string): Promise<void> {
    if (ctx.onRevealInDocTree) {
        await ctx.onRevealInDocTree(id);
        return;
    }
    ensureFileTreeDockOpen(ctx);
    try {
        if (typeof expandDocTree === "function") {
            await expandDocTree({id, isSetCurrent: true});
        }
    } finally {
        if (ctx.mode === "dialog") {
            ctx.onRequestClose?.();
        }
    }
}

/** 文档树停靠栏被收起或不是当前停靠页时，按思源原生逻辑展开（不会收起已展开的文档树）。 */

function ensureFileTreeDockOpen(ctx: ExplorerContext): void {
    try {
        const win = ctx.doc.defaultView as (Window & SiyuanLayoutWindow) | null;
        const layout = win?.siyuan?.layout;
        const dock = [layout?.leftDock, layout?.rightDock, layout?.bottomDock].find(
            (item) => item?.data?.file,
        );
        if (!dock) {
            return;
        }
        const dockItem = ctx.doc.querySelector<HTMLElement>('.dock__item[data-type="file"]');
        if (dockItem && !dockItem.classList.contains("dock__item--active")) {
            // 文档树不是当前停靠页：按原生逻辑激活并展开，避免对已激活项调用 toggle 反而收起
            dock.toggleModel?.("file", false, false);
        }
        // 面板被手动收起或浮窗未浮出时恢复显示
        dock.togglePanel?.(true);
        dock.showDock?.(true);
    } catch (error) {
        logger.warn("File tree dock reveal failed:", error);
    }
}

export function canOpenWindow(ctx: ExplorerContext): boolean {
    if (ctx.mode === "window" && ctx.onOpenDoc) {
        return true;
    }
    return isOpenWindowSupported(ctx.doc.defaultView ?? (typeof window !== "undefined" ? window : null));
}

export function getPrimaryOpenMode(ctx: ExplorerContext): DocOpenMode {
    const configured = ctx.settings.docOpenModes[ctx.mode].primary;
    return resolveEffectiveDocOpenMode(configured, ctx.canOpenWindow());
}

export function getPrimaryOpenMeta(ctx: ExplorerContext): {mode: DocOpenMode; icon: string; label: string} {
    const mode = ctx.getPrimaryOpenMode();
    const meta = getDocOpenModeMeta(mode);
    return {
        mode,
        icon: meta.icon,
        label: ctx.t(meta.labelKey),
    };
}

export function getSecondaryOpenMode(ctx: ExplorerContext): DocOpenMode {
    const configured = ctx.settings.docOpenModes[ctx.mode].secondary;
    return resolveEffectiveDocOpenMode(configured, ctx.canOpenWindow());
}

export function getSecondaryOpenMeta(ctx: ExplorerContext): {mode: DocOpenMode; icon: string; label: string} {
    const mode = ctx.getSecondaryOpenMode();
    const meta = getDocOpenModeMeta(mode);
    return {
        mode,
        icon: meta.icon,
        label: ctx.t(meta.labelKey),
    };
}

export function openDocInSiYuan(ctx: ExplorerContext, entry: ExplorerEntry, mode: DocOpenMode): void {
    ctx.openDocById(entry.id, mode);
}

export function openDocsInSiYuan(ctx: ExplorerContext, entries: ExplorerEntry[], mode: DocOpenMode): void {
    const docs = entries.filter((e) => e.kind === "doc");
    if (docs.length === 0) {
        return;
    }
    const effectiveMode = resolveEffectiveDocOpenMode(mode, ctx.canOpenWindow());
    docs.forEach((doc, index) => {
        // 多选以“替换当前页签”打开时，仅首篇替换当前页签，其余以新页签打开，避免连续关闭多个页签
        const itemMode = effectiveMode === "current-tab" && index > 0 ? "new-tab" : effectiveMode;
        openDocByIdImpl(ctx, doc.id, itemMode, false);
    });
    if (effectiveMode !== "new-window" && ctx.mode === "dialog" && ctx.settings.closeDialogOnOpen) {
        ctx.onRequestClose?.();
    }
}

export function openDocById(ctx: ExplorerContext, docId: string, mode: DocOpenMode): void {
    openDocByIdImpl(ctx, docId, mode, true);
}

function openDocByIdImpl(ctx: ExplorerContext, docId: string, mode: DocOpenMode, allowAutoClose: boolean): void {
    const effectiveMode = resolveEffectiveDocOpenMode(mode, ctx.canOpenWindow());
    if (ctx.onOpenDoc) {
        ctx.onOpenDoc(docId, effectiveMode);
        return;
    }
    if (effectiveMode === "new-window") {
        if (typeof openWindow === "function") {
            openWindow({doc: {id: docId}});
        }
    } else if (effectiveMode === "current-tab") {
        void openTab({app: ctx.plugin.app, doc: {id: docId}, removeCurrentTab: true});
    } else if (effectiveMode === "preview") {
        void openTab({app: ctx.plugin.app, doc: {id: docId, mode: "preview"}, removeCurrentTab: false});
    } else if (effectiveMode === "split-right") {
        void openTab({app: ctx.plugin.app, doc: {id: docId}, position: "right"});
    } else if (effectiveMode === "split-bottom") {
        void openTab({app: ctx.plugin.app, doc: {id: docId}, position: "bottom"});
    } else {
        void openTab({app: ctx.plugin.app, doc: {id: docId}, removeCurrentTab: false});
    }
    if (
        allowAutoClose
        && effectiveMode !== "new-window"
        && ctx.mode === "dialog"
        && ctx.settings.closeDialogOnOpen
    ) {
        ctx.onRequestClose?.();
    }
}

export async function openProperties(ctx: ExplorerContext, target: ExplorerEntry | ExplorerLocation): Promise<void> {
    if (target.kind === "doc") {
        const docId = "docId" in target ? target.docId : target.id;
        try {
            if (typeof openAttributePanel !== "function") {
                showMessage(ctx.t("msgOperationFailed", {error: "openAttributePanel unavailable"}), 4000, "error");
                return;
            }
            const attrs = await api.getBlockAttrs(docId);
            if (ctx.destroyed) {
                return;
            }
            openAttributePanel({
                data: attrs,
                focusName: "bookmark",
            });
        } catch (error) {
            showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 4000, "error");
        }
        return;
    }
    if (target.kind === "notebook") {
        const notebookName = "name" in target ? target.name : target.notebookName;
        await openNotebookPropertiesDialog(ctx, target.notebookId, notebookName);
    }
}

export async function copyEntriesAs(ctx: ExplorerContext, entries: ExplorerEntry[], format: CopyTextFormat): Promise<void> {
    if (format === "id" && entries.length > 0 && entries.every((e) => e.kind === "notebook")) {
        const text = entries.map((e) => e.id).join("\n");
        const ok = await copyPlainText(ctx.doc, text);
        if (ok) {
            showMessage(ctx.t("msgIdCopied"), 2000);
        }
        return;
    }
    const docs = entries.filter((e) => e.kind === "doc");
    if (docs.length === 0) {
        return;
    }
    try {
        let text = "";
        if (format === "markdown") {
            text = await api.exportDocMdContent(docs[0].id);
        } else {
            const win = ctx.doc.defaultView ?? (typeof window !== "undefined" ? window : null);
            const origin = win?.location?.origin && win.location.origin !== "null" ? win.location.origin : "http://127.0.0.1:6806";
            const lines: string[] = [];
            for (const doc of docs) {
                let piece = "";
                if (format === "ref") {
                    const refTitle = (await api.getRefText(doc.id).catch(() => "")) || doc.name;
                    piece = `((${doc.id} '${refTitle}'))`;
                } else if (format === "blockEmbed") {
                    piece = `{{select * from blocks where id='${doc.id}'}}`;
                } else if (format === "protocol") {
                    piece = `siyuan://blocks/${doc.id}`;
                } else if (format === "protocolMd") {
                    const refTitle = (await api.getRefText(doc.id).catch(() => "")) || doc.name;
                    const escaped = refTitle.replace(/\[/g, "\\[").replace(/\]/g, "\\]");
                    piece = `[${escaped}](siyuan://blocks/${doc.id})`;
                } else if (format === "webUrl") {
                    piece = `${origin}/?id=${encodeURIComponent(doc.id)}`;
                } else if (format === "hPath") {
                    const hp = (await api.getHPathByID(doc.id).catch(() => "")) || doc.hPath;
                    piece = hp;
                } else {
                    piece = doc.id;
                }
                lines.push(docs.length > 1 ? `- ${piece}` : piece);
            }
            text = lines.join("\n");
        }
        const ok = await copyPlainText(ctx.doc, text);
        if (ok) {
            const msgKey =
                format === "protocolMd" || format === "protocol" || format === "webUrl"
                    ? "msgLinkCopied"
                    : format === "ref"
                        ? "msgRefCopied"
                        : format === "id"
                            ? "msgIdCopied"
                            : "msgCopiedGeneric";
            showMessage(ctx.t(msgKey), 2000);
        }
    } catch (error) {
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 4500, "error");
    }
}

export function openScopedSearch(ctx: ExplorerContext, entries: ExplorerEntry[], hasReplace: boolean): void {
    if (entries.length === 0) {
        return;
    }
    const isNotebooks = entries.every((e) => e.kind === "notebook");
    const idPath = isNotebooks
        ? entries.map((e) => e.notebookId)
        : entries.map((e) => `${e.notebookId}${normalizeDocPath(e.path).replace(/\.sy$/i, "")}`);
    const hPath = isNotebooks
        ? entries.map((e) => e.name).join(" ")
        : entries.map((e) => formatFullHPath(e.notebookName, e.hPath)).join(" ");
    if (ctx.onOpenScopedSearch) {
        ctx.onOpenScopedSearch({idPath, hPath, hasReplace});
        return;
    }
    void openTab({
        app: ctx.plugin.app,
        search: {
            k: "",
            hasReplace,
            idPath,
            hPath,
            page: 1,
        },
    });
    if (ctx.mode === "dialog" && ctx.settings.closeDialogOnOpen) {
        ctx.onRequestClose?.();
    }
}

export function openFlashcardReview(ctx: ExplorerContext, entry: ExplorerEntry): void {
    const targetType = entry.kind === "notebook" ? "notebook" : "doc";
    if (ctx.onOpenFlashcardReview) {
        ctx.onOpenFlashcardReview({
            type: targetType,
            id: entry.id,
            title: entry.name,
        });
        return;
    }
    void openTab({
        app: ctx.plugin.app,
        card: {
            type: targetType,
            id: entry.id,
            title: entry.name,
        },
    });
    if (ctx.mode === "dialog" && ctx.settings.closeDialogOnOpen) {
        ctx.onRequestClose?.();
    }
}

export function triggerImportZip(ctx: ExplorerContext, target: ExplorerEntry, format: ImportZipFormat): void {
    const input = ctx.doc.createElement("input");
    input.type = "file";
    input.accept = ".zip,application/zip";
    input.style.display = "none";

    const cleanup = (): void => {
        if (input.isConnected) {
            input.remove();
        }
    };

    input.addEventListener("cancel", cleanup);
    input.addEventListener("change", () => {
        const file = input.files?.[0];
        cleanup();
        if (!file) {
            return;
        }
        const toPath = target.kind === "notebook" ? "/" : normalizeDocPath(target.path);
        void (async () => {
            try {
                if (format === "sy-zip") {
                    await api.importSYZip(file, target.notebookId, toPath);
                } else {
                    await api.importMarkdownZip(file, target.notebookId, toPath);
                }
                ctx.invalidateNavTree(true);
                showMessage(ctx.t("msgImported"), 2500);
                await ctx.refreshActiveTab();
            } catch (error) {
                showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
            }
        })();
    });

    ctx.doc.body.appendChild(input);
    input.click();
}

export async function exportEntries(ctx: ExplorerContext, entries: ExplorerEntry[], kind: ExportActionKind): Promise<void> {
    if (entries.length === 0) {
        return;
    }
    if (kind === "template") {
        const singleDoc = entries.find((e) => e.kind === "doc");
        if (singleDoc) {
            promptSaveAsTemplate(ctx, singleDoc);
        }
        return;
    }

    const notebooks = entries.filter((e) => e.kind === "notebook");
    const docs = entries.filter((e) => e.kind === "doc");
    if (notebooks.some((n) => isEntryEncrypted(ctx, n)) || docs.some((d) => isEntryEncrypted(ctx, d))) {
        showMessage(ctx.t("msgEncryptedNotebookNoExport"), 3500, "error");
        return;
    }

    const msgId = showMessage(ctx.t("exportingMessage"), -1);
    try {
        let result: {zip: string};
        if (notebooks.length === 1 && docs.length === 0) {
            result =
                kind === "sy-zip"
                    ? await api.exportNotebookSY(notebooks[0].notebookId)
                    : await api.exportNotebookMd(notebooks[0].notebookId);
        } else if (notebooks.length > 1 && docs.length === 0) {
            const nbIds = notebooks.map((n) => n.notebookId);
            result =
                kind === "sy-zip"
                    ? await api.exportNotebooksSY(nbIds)
                    : await api.exportNotebooksMd(nbIds);
        } else if (docs.length > 1) {
            const docIds = docs.map((d) => d.id);
            result =
                kind === "sy-zip"
                    ? await api.exportDocsSY(docIds)
                    : await api.exportDocsMd(docIds);
        } else if (docs.length === 1) {
            const docId = docs[0].id;
            if (kind === "sy-zip") {
                result = await api.exportDocSY(docId);
            } else if (kind === "md-zip") {
                result = await api.exportDocMd(docId);
            } else {
                const otherMap: Record<
                    Exclude<ExportActionKind, "template" | "sy-zip" | "md-zip">,
                    api.OtherExportFormat
                > = {
                    rst: "exportReStructuredText",
                    asciidoc: "exportAsciiDoc",
                    textile: "exportTextile",
                    opml: "exportOPML",
                    org: "exportOrgMode",
                    mediawiki: "exportMediaWiki",
                    odt: "exportODT",
                    rtf: "exportRTF",
                    epub: "exportEPUB",
                };
                result = await api.exportDocOtherFormat(otherMap[kind], docId);
            }
        } else {
            hideMessage?.(msgId);
            return;
        }
        const saveStatus = await api.saveExportZip(result.zip, msgId);
        if (saveStatus === "success") {
            showMessage(ctx.t("msgExported"), 2500);
        }
    } catch (error) {
        if (msgId) {
            hideMessage?.(msgId);
        }
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
    }
}

function promptSaveAsTemplate(ctx: ExplorerContext, entry: ExplorerEntry): void {
    const defaultName = entry.name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 32) || "template";
    openSafeInputDialog(ctx, {
        title: ctx.t("promptTemplateNameTitle"),
        value: defaultName,
        onConfirm: async (value, dialog) => {
            const cleanName = value.trim().replace(/[\\/:*?"<>|]/g, "_").slice(0, 32);
            if (!cleanName) {
                showMessage(ctx.t("msgCannotRenameEmpty"), 3000, "error");
                return;
            }
            try {
                const res = await api.docSaveAsTemplate(entry.id, cleanName, false);
                dialog.destroy();
                if (res.conflict) {
                    openConfirmDialog(ctx, {
                        title: ctx.t("confirmOverwriteTemplateTitle"),
                        message: ctx.t("confirmOverwriteTemplate", {name: cleanName}),
                        confirmLabel: ctx.t("confirm"),
                        onConfirm: async () => {
                            await api.docSaveAsTemplate(entry.id, cleanName, true);
                            showMessage(ctx.t("msgExportedTemplate", {name: cleanName}), 2500);
                        },
                    });
                } else {
                    showMessage(ctx.t("msgExportedTemplate", {name: cleanName}), 2500);
                }
            } catch (error) {
                showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
            }
        },
    });
}

export function buildContextMenuActions(ctx: ExplorerContext): ContextMenuActions {
    const tab = ctx.getActiveTab();
    return {
        t: (key) => ctx.t(key),
        canCreateDoc: () => ctx.canCreateDocInCurrentLocation(),
        canPaste: () => ctx.canPaste(),
        canUndo: () => ctx.undoManager.canUndo() && !ctx.undoing,
        canOpenWindow: () => ctx.canOpenWindow(),
        canChangeIcon: () => typeof openEmoji === "function",
        getPrimaryOpenMode: () => ctx.getPrimaryOpenMode(),
        getSecondaryOpenMode: () => ctx.getSecondaryOpenMode(),
        isHelpNotebook: (notebookId) => HELP_NOTEBOOK_IDS.has(notebookId),
        isEncrypted: (entry) => isEntryEncrypted(ctx, entry),
        getNotebookSortMode: (notebookId) =>
            ctx.notebooks.find((n) => n.id === notebookId)?.sortMode ?? 0,
        getUndoLabel: () => ctx.getUndoMenuLabel(),
        isPinned: (entry) => ctx.isPinned(entry),
        onOpenDoc: (entries, mode) => ctx.openDocsInSiYuan(entries, mode),
        onEnterFolder: (entry) => {
            if (entry.kind === "notebook") {
                void ctx.navigateTo({
                    kind: "notebook",
                    notebookId: entry.notebookId,
                    notebookName: entry.notebookName,
                });
            } else {
                void ctx.navigateTo({
                    kind: "doc",
                    notebookId: entry.notebookId,
                    notebookName: entry.notebookName,
                    docId: entry.id,
                    docPath: entry.path,
                    docName: entry.name,
                    hPath: entry.hPath,
                });
            }
        },
        onCreateDoc: (asChildOf) => void ctx.promptCreateDoc(asChildOf),
        onCreateSiblingDoc: (entry) => ctx.promptCreateSiblingDoc(entry),
        onCreateDailyNote: (entry) => void ctx.createDailyNoteForNotebook(entry),
        onCreateNotebook: () => ctx.promptCreateNotebook(),
        onCut: (entries) => ctx.setClipboard("cut", entries),
        onCopy: (entries) => ctx.setClipboard("copy", entries),
        onPaste: (target) => void ctx.pasteItems(target),
        onRename: (entry) => ctx.startRename(entry),
        onDelete: (entries) => ctx.deleteDocs(entries),
        onDeleteNotebooks: (entries) => ctx.deleteNotebooksWithConfirm(entries),
        onDuplicate: (entries, withSubTree) => void ctx.duplicateEntries(entries, withSubTree),
        onMoveTo: (entries) => ctx.openMoveTargetDialog(entries),
        onChangeIcon: (entry, position) => ctx.changeEntryIcon(entry, position),
        onCopyAs: (entries, format) => void ctx.copyEntriesAs(entries, format),
        onStartFlashcard: (entry) => ctx.openFlashcardReview(entry),
        onSearchInScope: (entries, hasReplace) => ctx.openScopedSearch(entries, hasReplace),
        onTogglePin: (entry) => void ctx.togglePin(entry),
        onRevealInTree: (entry) => void ctx.revealInDocTree(entry.id),
        onOpenNotebook: (entries) => void ctx.openClosedNotebooks(entries),
        onCloseNotebook: (entries) => ctx.closeNotebooksWithConfirm(entries),
        onOpenNotebookConfig: (entry) => void ctx.openNotebookConfigDialog(entry),
        onSetNotebookSortMode: (entry, sortMode) => void ctx.setNotebookSortMode(entry, sortMode),
        onSetNotebooksSortMode: (entries, sortMode) => void setNotebooksSortModeAction(ctx, entries, sortMode),
        onSetDocSortMode: (entry, sortMode) => void setDocSortModeAction(ctx, entry, sortMode),
        onAddToDatabase: (entries) => openAddToDatabaseDialog(ctx, entries),
        onOpenDocHistory: (entry) => void openDocHistoryDialog(ctx, entry),
        onAddFlashcard: (entries) => void addDocsToFlashcardAction(ctx, entries),
        onRemoveFlashcard: (entries) => void removeDocsFromFlashcardAction(ctx, entries),
        onPinEntries: (entries, pin) => void pinEntriesBatch(ctx, entries, pin),
        collectPluginMenus: (entries) => collectDocTreePluginMenus(ctx, entries),
        onImportZip: (target, format) => ctx.triggerImportZip(target, format),
        onExportEntries: (entries, kind) => void ctx.exportEntries(entries, kind),
        onRefresh: () => void ctx.refreshActiveTab(),
        onUndo: () => void ctx.performUndo(),
        onSelectAll: () => ctx.selectAll(),
        onInvertSelection: () => ctx.invertSelection(),
        onSetViewMode: (mode: ViewMode) => {
            tab.viewMode = mode;
            ctx.pendingContentTransition = "view";
            ctx.emitStateChange();
            ctx.renderMainPane();
            ctx.renderStatusBar();
        },
        onToggleCompact: () => {
            tab.compactMode = !tab.compactMode;
            ctx.pendingContentTransition = "view";
            ctx.emitStateChange();
            ctx.renderMainPane();
        },
        onSetSort: (field: SortField, order: SortOrder) => {
            tab.sortField = field;
            tab.sortOrder = order;
            ctx.pendingContentTransition = "view";
            ctx.emitStateChange();
            ctx.renderMainPane();
        },
        onSetGroupBy: (groupBy: GroupBy) => {
            tab.groupBy = groupBy;
            ctx.pendingContentTransition = "view";
            ctx.emitStateChange();
            ctx.renderMainPane();
        },
        onShowProperties: (target) => void ctx.openProperties(target),
        onOpenSettings: () => ctx.onOpenSettings(),
    };
}
