import {getDocOpenModeMeta} from "../../state/settings";
import type {
    ExplorerEntry,
    ExplorerLocation,
    GroupBy,
    SortField,
    SortOrder,
    ViewMode,
} from "../../types";
import {formatI18n} from "../settingsDialog";
import {escapeHtml} from "../../utils/format";
import {
    buildQuickActionBar,
    createTrackedMenu,
    getSafeDoc,
    SafeMenuBuilder,
} from "./helpers";
import {
    buildCopyAsSubmenu,
    buildDocSortSubmenu,
    buildExportSubmenu,
    buildFlashcardSubmenu,
    buildImportSubmenu,
    buildMultiNotebookSortSubmenu,
    buildNotebookSortSubmenu,
    buildOpenModeOption,
    buildOpenModeSubmenu,
    buildSortSubmenu,
    buildViewSubmenu,
    getResolvedPrimaryOpenMode,
    getResolvedSecondaryOpenMode,
} from "./submenus";
import type {ContextMenuActions, QuickActionDef} from "./types";

function appendPluginSubmenu(
    builder: SafeMenuBuilder,
    entries: ExplorerEntry[],
    actions: ContextMenuActions,
): void {
    const pluginMenus = actions.collectPluginMenus?.(entries) ?? [];
    if (pluginMenus.length === 0) {
        return;
    }
    builder.addSeparator();
    builder.addRawItem({
        icon: "iconPlugin",
        label: actions.t("pluginMenu"),
        submenu: pluginMenus,
    });
}

function populateSingleNotebookMenu(
    builder: SafeMenuBuilder,
    single: ExplorerEntry,
    position: {x: number; y: number},
    actions: ContextMenuActions,
): void {
    const canDelete = !actions.isHelpNotebook(single.notebookId);

    if (single.closed) {
        builder.addItem({
            icon: "iconFolder",
            label: actions.t("openNotebook"),
            click: () => actions.onOpenNotebook([single]),
        });
        if (canDelete) {
            builder.addItem({
                icon: "iconTrashcan",
                label: actions.t("deleteNotebook"),
                click: () => actions.onDeleteNotebooks([single]),
            });
        }
        builder.addSeparator();
        builder.addItem({
            icon: "iconAttr",
            label: actions.t("properties"),
            accelerator: "Alt+Enter",
            click: () => actions.onShowProperties(single),
        });
        return;
    }

    builder.addItem({
        icon: "iconFolder",
        label: actions.t("enterFolder"),
        click: () => actions.onEnterFolder(single),
    });
    builder.addItem({
        icon: "iconAddDoc",
        label: actions.t("newDoc"),
        click: () => actions.onCreateDoc(single),
    });
    builder.addItem({
        icon: "iconCalendarPlus",
        label: actions.t("createDailyNote"),
        click: () => actions.onCreateDailyNote(single),
    });
    if (actions.canPaste()) {
        builder.addItem({
            icon: "iconPaste",
            label: actions.t("paste"),
            accelerator: "Ctrl+V",
            click: () => actions.onPaste(single),
        });
    }
    builder.addSeparator();
    builder.addItem({
        icon: "iconEdit",
        label: actions.t("rename"),
        accelerator: "F2",
        click: () => actions.onRename(single),
    });
    if (actions.canChangeIcon()) {
        builder.addItem({
            icon: "iconEmoji",
            label: actions.t("changeIcon"),
            click: () => actions.onChangeIcon(single, position),
        });
    }
    builder.addItem({
        icon: "iconSettings",
        label: actions.t("notebookConfig"),
        click: () => actions.onOpenNotebookConfig(single),
    });
    builder.addItem({
        icon: "iconSort",
        label: actions.t("notebookSortMode"),
        submenu: buildNotebookSortSubmenu(single, actions),
    });
    builder.addSeparator();
    const isNotebookEncrypted = Boolean(single.encrypted || actions.isEncrypted?.(single));
    if (!isNotebookEncrypted) {
        builder.addItem({
            icon: "iconRiffCard",
            label: actions.t("flashcardReview"),
            click: () => actions.onStartFlashcard(single),
        });
    }
    builder.addItem({
        icon: "iconSearch",
        label: actions.t("searchInScope"),
        click: () => actions.onSearchInScope([single], false),
    });
    builder.addItem({
        icon: "iconReplace",
        label: actions.t("replaceInScope"),
        click: () => actions.onSearchInScope([single], true),
    });
    builder.addItem({
        icon: actions.isPinned(single) ? "iconUnpin" : "iconPin",
        label: actions.t(actions.isPinned(single) ? "unpinFromQuickAccess" : "pinToQuickAccess"),
        click: () => actions.onTogglePin(single),
    });
    builder.addSeparator();
    builder.addItem({
        icon: "iconClose",
        label: actions.t("closeNotebook"),
        click: () => actions.onCloseNotebook([single]),
    });
    if (canDelete) {
        builder.addItem({
            icon: "iconTrashcan",
            label: actions.t("deleteNotebook"),
            click: () => actions.onDeleteNotebooks([single]),
        });
    }
    builder.addSeparator();
    builder.addItem({
        icon: "iconUpload",
        label: actions.t("importMenu"),
        submenu: buildImportSubmenu(single, actions),
    });
    if (!isNotebookEncrypted) {
        builder.addItem({
            icon: "iconDownload",
            label: actions.t("exportMenu"),
            submenu: buildExportSubmenu([single], "notebook", actions),
        });
    }
    builder.addSeparator();
    builder.addItem({
        icon: "iconCopy",
        label: actions.t("copyId"),
        click: () => actions.onCopyAs([single], "id"),
    });
    builder.addItem({
        icon: "iconAttr",
        label: actions.t("properties"),
        accelerator: "Alt+Enter",
        click: () => actions.onShowProperties(single),
    });
    appendPluginSubmenu(builder, [single], actions);
}

function populateMultiNotebooksMenu(
    builder: SafeMenuBuilder,
    notebooks: ExplorerEntry[],
    actions: ContextMenuActions,
): void {
    const closed = notebooks.filter((n) => n.closed);
    const open = notebooks.filter((n) => !n.closed);
    const deletable = notebooks.filter((n) => !actions.isHelpNotebook(n.notebookId));

    if (closed.length > 0) {
        builder.addItem({
            icon: "iconFolder",
            label: actions.t("openNotebook"),
            click: () => actions.onOpenNotebook(closed),
        });
    }
    if (open.length > 0) {
        builder.addItem({
            icon: "iconSort",
            label: actions.t("notebookSortMode"),
            submenu: buildMultiNotebookSortSubmenu(open, actions),
        });
        builder.addItem({
            icon: "iconSearch",
            label: actions.t("searchInScope"),
            click: () => actions.onSearchInScope(open, false),
        });
        builder.addItem({
            icon: "iconReplace",
            label: actions.t("replaceInScope"),
            click: () => actions.onSearchInScope(open, true),
        });
        builder.addSeparator();
        builder.addItem({
            icon: "iconClose",
            label: actions.t("closeNotebook"),
            click: () => actions.onCloseNotebook(open),
        });
    }
    if (deletable.length === notebooks.length && deletable.length > 0) {
        builder.addItem({
            icon: "iconTrashcan",
            label: actions.t("deleteNotebook"),
            click: () => actions.onDeleteNotebooks(deletable),
        });
    }
    if (open.length === notebooks.length && open.every((n) => !(n.encrypted || actions.isEncrypted?.(n)))) {
        builder.addSeparator();
        builder.addItem({
            icon: "iconDownload",
            label: actions.t("exportMenu"),
            submenu: buildExportSubmenu(open, "notebooks", actions),
        });
    }
    appendPluginSubmenu(builder, notebooks, actions);
}

function populateSingleDocMenu(
    builder: SafeMenuBuilder,
    single: ExplorerEntry,
    position: {x: number; y: number},
    actions: ContextMenuActions,
): void {
    if (single.subFileCount > 0) {
        builder.addItem({
            icon: "iconFolder",
            label: actions.t("enterFolder"),
            click: () => actions.onEnterFolder(single),
        });
    }
    const primaryMode = getResolvedPrimaryOpenMode(actions);
    const primaryMeta = getDocOpenModeMeta(primaryMode);
    const primaryTooltip = formatI18n(actions.t("openDocWithMode"), {mode: actions.t(primaryMeta.labelKey)});
    builder.addItem({
        icon: primaryMeta.icon,
        label: actions.t("openDoc"),
        accelerator: "Enter",
        bind: (el) => {
            el.title = primaryTooltip;
        },
        click: () => actions.onOpenDoc([single], primaryMode),
    });
    const secondaryMode = getResolvedSecondaryOpenMode(actions);
    builder.addItem(buildOpenModeOption([single], secondaryMode, actions));
    const openSubmenu = buildOpenModeSubmenu([single], actions);
    if (openSubmenu.length > 0) {
        builder.addItem({
            icon: "iconOpen",
            label: actions.t("openByMenu"),
            submenu: openSubmenu,
        });
    }
    builder.addSeparator();
    builder.addItem({
        icon: "iconAddDoc",
        label: actions.t("newSiblingDoc"),
        click: () => actions.onCreateSiblingDoc(single),
    });
    builder.addItem({
        icon: "iconAddDoc",
        label: actions.t("newSubDoc"),
        click: () => actions.onCreateDoc(single),
    });
    if (actions.canPaste()) {
        builder.addItem({
            icon: "iconPaste",
            label: actions.t("paste"),
            accelerator: "Ctrl+V",
            click: () => actions.onPaste(single),
        });
    }
    builder.addSeparator();
    builder.addItem({
        icon: "iconCopy",
        label: actions.t("copyAsMenu"),
        submenu: buildCopyAsSubmenu([single], actions),
    });
    builder.addItem({
        icon: "iconMove",
        label: actions.t("moveTo"),
        click: () => actions.onMoveTo([single]),
    });
    if (actions.onAddToDatabase) {
        builder.addItem({
            icon: "iconDatabase",
            label: actions.t("addToDatabase"),
            click: () => actions.onAddToDatabase?.([single]),
        });
    }
    if (actions.canChangeIcon()) {
        builder.addItem({
            icon: "iconEmoji",
            label: actions.t("changeIcon"),
            click: () => actions.onChangeIcon(single, position),
        });
    }
    if (actions.onSetDocSortMode) {
        builder.addItem({
            icon: "iconSort",
            label: actions.t("docSortMode"),
            submenu: buildDocSortSubmenu(single, actions),
        });
    }
    const isSingleEncrypted = Boolean(single.encrypted || actions.isEncrypted?.(single));
    builder.addSeparator();
    if (!isSingleEncrypted) {
        const flashcardSub = buildFlashcardSubmenu([single], actions, true);
        if (flashcardSub.length > 1) {
            builder.addItem({
                icon: "iconRiffCard",
                label: actions.t("flashcardMenu"),
                submenu: flashcardSub,
            });
        } else {
            builder.addItem({
                icon: "iconRiffCard",
                label: actions.t("flashcardReview"),
                click: () => actions.onStartFlashcard(single),
            });
        }
    }
    builder.addItem({
        icon: "iconSearch",
        label: actions.t("searchInScope"),
        click: () => actions.onSearchInScope([single], false),
    });
    builder.addItem({
        icon: "iconReplace",
        label: actions.t("replaceInScope"),
        click: () => actions.onSearchInScope([single], true),
    });
    builder.addItem({
        icon: "iconFocus",
        label: actions.t("locateInFileTree"),
        click: () => actions.onRevealInTree(single),
    });
    builder.addItem({
        icon: actions.isPinned(single) ? "iconUnpin" : "iconPin",
        label: actions.t(actions.isPinned(single) ? "unpinFromQuickAccess" : "pinToQuickAccess"),
        click: () => actions.onTogglePin(single),
    });
    if (actions.onOpenDocHistory) {
        builder.addItem({
            icon: "iconHistory",
            label: actions.t("docHistory"),
            click: () => actions.onOpenDocHistory?.(single),
        });
    }
    builder.addSeparator();
    builder.addItem({
        icon: "iconUpload",
        label: actions.t("importMenu"),
        submenu: buildImportSubmenu(single, actions),
    });
    if (!isSingleEncrypted) {
        builder.addItem({
            icon: "iconDownload",
            label: actions.t("exportMenu"),
            submenu: buildExportSubmenu([single], "doc", actions),
        });
    }
    builder.addSeparator();
    builder.addItem({
        icon: "iconAttr",
        label: actions.t("properties"),
        accelerator: "Alt+Enter",
        click: () => actions.onShowProperties(single),
    });
    appendPluginSubmenu(builder, [single], actions);
}

function populateMultiDocsMenu(
    builder: SafeMenuBuilder,
    docs: ExplorerEntry[],
    actions: ContextMenuActions,
): void {
    const anyEncrypted = docs.some((doc) => doc.encrypted || actions.isEncrypted?.(doc));
    builder.addSeparator();
    builder.addItem({
        icon: "iconOpen",
        label: actions.t("openByMenu"),
        submenu: buildOpenModeSubmenu(docs, actions),
    });
    builder.addItem({
        icon: "iconCopy",
        label: actions.t("copyAsMenu"),
        submenu: buildCopyAsSubmenu(docs, actions),
    });
    builder.addItem({
        icon: "iconMove",
        label: actions.t("moveTo"),
        click: () => actions.onMoveTo(docs),
    });
    if (actions.onAddToDatabase) {
        builder.addItem({
            icon: "iconDatabase",
            label: actions.t("addToDatabase"),
            click: () => actions.onAddToDatabase?.(docs),
        });
    }
    if (actions.onPinEntries) {
        const allPinned = docs.every((doc) => actions.isPinned(doc));
        builder.addItem({
            icon: allPinned ? "iconUnpin" : "iconPin",
            label: actions.t(allPinned ? "unpinFromQuickAccess" : "pinToQuickAccess"),
            click: () => actions.onPinEntries?.(docs, !allPinned),
        });
    }
    if (!anyEncrypted) {
        const flashcardSub = buildFlashcardSubmenu(docs, actions, false);
        if (flashcardSub.length > 0) {
            builder.addSeparator();
            builder.addItem({
                icon: "iconRiffCard",
                label: actions.t("flashcardMenu"),
                submenu: flashcardSub,
            });
        }
    }
    builder.addSeparator();
    builder.addItem({
        icon: "iconSearch",
        label: actions.t("searchInScope"),
        click: () => actions.onSearchInScope(docs, false),
    });
    builder.addItem({
        icon: "iconReplace",
        label: actions.t("replaceInScope"),
        click: () => actions.onSearchInScope(docs, true),
    });
    if (!anyEncrypted) {
        builder.addSeparator();
        builder.addItem({
            icon: "iconDownload",
            label: actions.t("exportMenu"),
            submenu: buildExportSubmenu(docs, "docs", actions),
        });
    }
    appendPluginSubmenu(builder, docs, actions);
}

/** 打开条目的 Win11 风格右键菜单（顶部快捷图标栏 + 思源原生菜单项）。 */
export function showEntryContextMenu(
    doc: Document,
    position: {x: number; y: number},
    selectedEntries: ExplorerEntry[],
    actions: ContextMenuActions,
): void {
    if (selectedEntries.length === 0) {
        return;
    }

    const menu = createTrackedMenu("docs-explorer-entry-menu", doc);
    const builder = new SafeMenuBuilder(menu, doc);
    const single = selectedEntries.length === 1 ? selectedEntries[0] : null;
    const allDocs = selectedEntries.every((e) => e.kind === "doc");
    const allNotebooks = selectedEntries.every((e) => e.kind === "notebook");

    if (single && single.kind === "notebook") {
        populateSingleNotebookMenu(builder, single, position, actions);
        menu.open(position);
        return;
    }

    if (allNotebooks) {
        populateMultiNotebooksMenu(builder, selectedEntries, actions);
        menu.open(position);
        return;
    }

    if (allDocs) {
        const quickActions: QuickActionDef[] = [
            {
                icon: "iconCut",
                label: `${actions.t("cut")} (Ctrl+X)`,
                run: () => actions.onCut(selectedEntries),
            },
            {
                icon: "iconCopy",
                label: `${actions.t("copy")} (Ctrl+C)`,
                run: () => actions.onCopy(selectedEntries),
            },
            {
                icon: "iconEdit",
                label: `${actions.t("rename")} (F2)`,
                disabled: !single,
                run: () => {
                    if (single) {
                        actions.onRename(single);
                    }
                },
            },
            {
                icon: "iconLink",
                label: actions.t("copyLink"),
                disabled: !single,
                run: () => {
                    if (single) {
                        actions.onCopyAs([single], "protocolMd");
                    }
                },
            },
            {
                icon: "iconTrashcan",
                label: `${actions.t("delete")} (Del)`,
                danger: true,
                run: () => actions.onDelete(selectedEntries),
            },
        ];

        builder.addRawItem({
            type: "readonly",
            element: buildQuickActionBar(doc, menu, quickActions),
            bind: (itemEl) => {
                itemEl.setAttribute("data-type", "nobg");
                itemEl.classList.add("de-menu-quickbar-item");
            },
        });

        if (single) {
            builder.addSeparator();
            populateSingleDocMenu(builder, single, position, actions);
        } else {
            populateMultiDocsMenu(builder, selectedEntries, actions);
        }
        menu.open(position);
        return;
    }

    // 混合选中（文档 + 笔记本）：提供安全的批量删除选中文档与插件子菜单
    const selectedDocs = selectedEntries.filter((e) => e.kind === "doc");
    if (selectedDocs.length > 0) {
        builder.addItem({
            icon: "iconTrashcan",
            label: actions.t("delete"),
            accelerator: "Del",
            click: () => actions.onDelete(selectedDocs),
        });
    }
    appendPluginSubmenu(builder, selectedEntries, actions);
    menu.open(position);
}

/** 打开空白区域的右键菜单（新建、粘贴、查看、排序、撤销、刷新）。 */
export function showBlankContextMenu(
    position: {x: number; y: number},
    state: {
        location: ExplorerLocation;
        viewMode: ViewMode;
        compactMode: boolean;
        sortField: SortField;
        sortOrder: SortOrder;
        groupBy: GroupBy;
    },
    actions: ContextMenuActions,
    targetDoc?: Document,
): void {
    const doc = getSafeDoc(targetDoc);
    const menu = createTrackedMenu("docs-explorer-blank-menu", doc);
    const builder = new SafeMenuBuilder(menu, doc);

    if (actions.canCreateDoc()) {
        builder.addItem({
            icon: "iconAddDoc",
            label: actions.t("newDoc"),
            click: () => actions.onCreateDoc(),
        });
    }
    if (state.location.kind === "workspace" || state.location.kind === "home") {
        builder.addItem({
            icon: "iconNewNoteBook",
            label: actions.t("newNotebook"),
            click: () => actions.onCreateNotebook(),
        });
    }
    if (actions.canPaste() && actions.canCreateDoc()) {
        builder.addItem({
            icon: "iconPaste",
            label: actions.t("paste"),
            accelerator: "Ctrl+V",
            click: () => actions.onPaste(),
        });
    }

    builder.addSeparator();
    builder.addItem({
        icon: "iconLayoutGrid",
        label: actions.t("viewMenu"),
        submenu: buildViewSubmenu(state.viewMode, state.compactMode, actions),
    });
    builder.addItem({
        icon: "iconSort",
        label: actions.t("sortMenu"),
        submenu: buildSortSubmenu(state.sortField, state.sortOrder, state.groupBy, actions),
    });
    builder.addSeparator();
    builder.addItem({
        icon: "iconUndo",
        label: escapeHtml(actions.getUndoLabel()),
        accelerator: "Ctrl+Z",
        disabled: !actions.canUndo(),
        click: () => actions.onUndo(),
    });
    builder.addItem({
        icon: "iconRefresh",
        label: actions.t("refresh"),
        accelerator: "F5",
        click: () => actions.onRefresh(),
    });
    if (state.location.kind === "doc" || state.location.kind === "notebook") {
        builder.addSeparator();
        builder.addItem({
            icon: "iconAttr",
            label: actions.t("properties"),
            click: () => actions.onShowProperties(state.location),
        });
    }
    menu.open(position);
}
