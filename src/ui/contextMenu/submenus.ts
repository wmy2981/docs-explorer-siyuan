import type {IMenu} from "siyuan";
import {getDocOpenModeMeta, resolveEffectiveDocOpenMode} from "../../state/settings";
import type {
    DocOpenMode,
    ExplorerEntry,
    GroupBy,
    SortField,
    SortOrder,
    ViewMode,
} from "../../types";
import type {ContextMenuActions, ExportActionKind} from "./types";

export function getResolvedPrimaryOpenMode(actions: ContextMenuActions): DocOpenMode {
    const raw = actions.getPrimaryOpenMode ? actions.getPrimaryOpenMode() : "new-tab";
    return resolveEffectiveDocOpenMode(raw, actions.canOpenWindow());
}

export function getResolvedSecondaryOpenMode(actions: ContextMenuActions): DocOpenMode {
    return resolveEffectiveDocOpenMode(actions.getSecondaryOpenMode(), actions.canOpenWindow());
}

export function buildOpenModeOption(
    entries: ExplorerEntry[],
    mode: DocOpenMode,
    actions: ContextMenuActions,
): IMenu {
    const meta = getDocOpenModeMeta(mode);
    return {
        icon: meta.icon,
        label: actions.t(meta.labelKey),
        click: () => actions.onOpenDoc(entries, mode),
    };
}

export function buildOpenModeSubmenu(entries: ExplorerEntry[], actions: ContextMenuActions): IMenu[] {
    const single = entries.length === 1;
    const primary = getResolvedPrimaryOpenMode(actions);
    const secondary = getResolvedSecondaryOpenMode(actions);
    const canOpenWin = actions.canOpenWindow();
    const mainModes: DocOpenMode[] = canOpenWin
        ? ["new-tab", "current-tab", "split-right", "split-bottom", "new-window"]
        : ["new-tab", "current-tab", "split-right", "split-bottom"];

    const items: IMenu[] = [];
    if (single) {
        const excluded = new Set<DocOpenMode>([primary, secondary]);
        for (const mode of mainModes) {
            if (!excluded.has(mode)) {
                items.push(buildOpenModeOption(entries, mode, actions));
            }
        }
        if (!excluded.has("preview")) {
            if (items.length > 0) {
                items.push({type: "separator"});
            }
            items.push(buildOpenModeOption(entries, "preview", actions));
        }
        return items;
    }

    // 多选时将第二打开方式置于「打开方式」子菜单首项，其余去重后按顺序排列
    items.push(buildOpenModeOption(entries, secondary, actions));
    for (const mode of mainModes) {
        if (mode !== secondary) {
            items.push(buildOpenModeOption(entries, mode, actions));
        }
    }
    if (secondary !== "preview") {
        if (items.length > 0) {
            items.push({type: "separator"});
        }
        items.push(buildOpenModeOption(entries, "preview", actions));
    }
    return items;
}

export function buildCopyAsSubmenu(entries: ExplorerEntry[], actions: ContextMenuActions): IMenu[] {
    const single = entries.length === 1 ? entries[0] : null;
    const items: IMenu[] = [
        {
            label: actions.t("copyBlockRef"),
            click: () => actions.onCopyAs(entries, "ref"),
        },
        {
            label: actions.t("copyBlockEmbed"),
            click: () => actions.onCopyAs(entries, "blockEmbed"),
        },
        {
            label: actions.t("copyProtocolLink"),
            click: () => actions.onCopyAs(entries, "protocol"),
        },
    ];
    // 单选时顶部快捷栏已包含"复制思源链接(protocolMd)"，避免重复；多选时快捷栏禁用复制链接，因此在子菜单保留
    if (!single) {
        items.push({
            label: actions.t("copyLink"),
            click: () => actions.onCopyAs(entries, "protocolMd"),
        });
    }
    items.push(
        {
            label: actions.t("copyWebUrl"),
            click: () => actions.onCopyAs(entries, "webUrl"),
        },
        {
            label: actions.t("copyHPath"),
            click: () => actions.onCopyAs(entries, "hPath"),
        },
        {
            label: actions.t("copyDocId"),
            click: () => actions.onCopyAs(entries, "id"),
        },
    );
    if (single) {
        items.push({
            label: actions.t("copyMarkdownContent"),
            click: () => actions.onCopyAs(entries, "markdown"),
        });
    }
    items.push(
        {type: "separator"},
        {
            label: actions.t("duplicateDoc"),
            click: () => actions.onDuplicate(entries, false),
        },
    );
    if (single && single.subFileCount > 0) {
        items.push({
            label: actions.t("duplicateDocTree"),
            click: () => actions.onDuplicate(entries, true),
        });
    }
    return items;
}

export function buildImportSubmenu(target: ExplorerEntry, actions: ContextMenuActions): IMenu[] {
    return [
        {
            icon: "iconSiYuan",
            label: "SiYuan .sy.zip",
            click: () => actions.onImportZip(target, "sy-zip"),
        },
        {
            icon: "iconMarkdown",
            label: "Markdown .zip",
            click: () => actions.onImportZip(target, "md-zip"),
        },
    ];
}

function buildExportOtherFormatsSubmenu(entries: ExplorerEntry[], actions: ContextMenuActions): IMenu[] {
    const formats: Array<{kind: ExportActionKind; label: string}> = [
        {kind: "rst", label: "reStructuredText"},
        {kind: "asciidoc", label: "AsciiDoc"},
        {kind: "textile", label: "Textile"},
        {kind: "opml", label: "OPML"},
        {kind: "org", label: "Org-Mode"},
        {kind: "mediawiki", label: "MediaWiki"},
        {kind: "odt", label: "ODT"},
        {kind: "rtf", label: "RTF"},
        {kind: "epub", label: "EPUB"},
    ];
    return formats.map((fmt) => ({
        label: fmt.label,
        click: () => actions.onExportEntries(entries, fmt.kind),
    }));
}

export function buildExportSubmenu(
    entries: ExplorerEntry[],
    kind: "doc" | "docs" | "notebook" | "notebooks",
    actions: ContextMenuActions,
): IMenu[] {
    const items: IMenu[] = [];
    if (kind === "doc") {
        items.push({
            icon: "iconMarkdown",
            label: actions.t("exportSaveAsTemplate"),
            click: () => actions.onExportEntries(entries, "template"),
        });
    }
    items.push(
        {
            icon: "iconSiYuan",
            label: "SiYuan .sy.zip",
            click: () => actions.onExportEntries(entries, "sy-zip"),
        },
        {
            icon: "iconMarkdown",
            label: "Markdown .zip",
            click: () => actions.onExportEntries(entries, "md-zip"),
        },
    );
    if (kind === "doc") {
        items.push({
            icon: "iconMore",
            label: actions.t("moreMenu"),
            submenu: buildExportOtherFormatsSubmenu(entries, actions),
        });
    }
    return items;
}

function buildBaseDocTreeSortModes(
    current: number | null | undefined,
    onSelect: (mode: number) => void,
    actions: ContextMenuActions,
): IMenu[] {
    const makeMode = (mode: number, labelKey: string): IMenu => ({
        label: actions.t(labelKey),
        checked: current === mode,
        click: () => onSelect(mode),
    });

    return [
        makeMode(0, "nbSortFileNameASC"),
        makeMode(1, "nbSortFileNameDESC"),
        makeMode(4, "nbSortFileNameNatASC"),
        makeMode(5, "nbSortFileNameNatDESC"),
        {type: "separator"},
        makeMode(9, "nbSortCreatedASC"),
        makeMode(10, "nbSortCreatedDESC"),
        makeMode(2, "nbSortModifiedASC"),
        makeMode(3, "nbSortModifiedDESC"),
        {type: "separator"},
        makeMode(7, "nbSortRefCountASC"),
        makeMode(8, "nbSortRefCountDESC"),
        {type: "separator"},
        makeMode(11, "nbSortSizeASC"),
        makeMode(12, "nbSortSizeDESC"),
        {type: "separator"},
        makeMode(13, "nbSortSubDocCountASC"),
        makeMode(14, "nbSortSubDocCountDESC"),
        {type: "separator"},
        makeMode(6, "nbSortCustom"),
    ];
}

export function buildNotebookSortSubmenu(entry: ExplorerEntry, actions: ContextMenuActions): IMenu[] {
    const current = actions.getNotebookSortMode(entry.notebookId);
    const items = buildBaseDocTreeSortModes(
        current,
        (mode) => actions.onSetNotebookSortMode(entry, mode),
        actions,
    );
    items.push({
        label: actions.t("nbSortFollowFileTree"),
        checked: current === 15,
        click: () => actions.onSetNotebookSortMode(entry, 15),
    });
    return items;
}

export function buildMultiNotebookSortSubmenu(entries: ExplorerEntry[], actions: ContextMenuActions): IMenu[] {
    const modes = entries.map((e) => actions.getNotebookSortMode(e.notebookId));
    const common = modes.every((m) => m === modes[0]) ? modes[0] : -1;
    const onSelect = (mode: number): void => {
        if (actions.onSetNotebooksSortMode) {
            actions.onSetNotebooksSortMode(entries, mode);
        } else {
            for (const entry of entries) {
                actions.onSetNotebookSortMode(entry, mode);
            }
        }
    };
    const items = buildBaseDocTreeSortModes(common, onSelect, actions);
    items.push({
        label: actions.t("nbSortFollowFileTree"),
        checked: common === 15,
        click: () => onSelect(15),
    });
    return items;
}

export function buildDocSortSubmenu(entry: ExplorerEntry, actions: ContextMenuActions): IMenu[] {
    const items = buildBaseDocTreeSortModes(
        undefined,
        (mode) => actions.onSetDocSortMode?.(entry, mode),
        actions,
    );
    items.push({
        label: actions.t("docSortFollowParent"),
        click: () => actions.onSetDocSortMode?.(entry, null),
    });
    return items;
}

export function buildFlashcardSubmenu(
    entries: ExplorerEntry[],
    actions: ContextMenuActions,
    includeReview: boolean,
): IMenu[] {
    const items: IMenu[] = [];
    if (includeReview && entries.length === 1) {
        items.push({
            label: actions.t("flashcardReview"),
            click: () => actions.onStartFlashcard(entries[0]),
        });
    }
    if (actions.onAddFlashcard) {
        items.push({
            label: actions.t("flashcardAdd"),
            click: () => actions.onAddFlashcard?.(entries),
        });
    }
    if (actions.onRemoveFlashcard) {
        items.push({
            label: actions.t("flashcardRemove"),
            click: () => actions.onRemoveFlashcard?.(entries),
        });
    }
    return items;
}

/** 构建排序子菜单项列表（供命令栏与空白右键菜单复用）。 */
export function buildSortSubmenu(
    sortField: SortField,
    sortOrder: SortOrder,
    groupBy: GroupBy,
    actions: ContextMenuActions,
): IMenu[] {
    const fields: Array<{field: SortField; labelKey: string}> = [
        {field: "sort", labelKey: "sortFieldSort"},
        {field: "name", labelKey: "sortFieldName"},
        {field: "mtime", labelKey: "sortFieldMtime"},
        {field: "ctime", labelKey: "sortFieldCtime"},
        {field: "size", labelKey: "sortFieldSize"},
        {field: "subFileCount", labelKey: "sortFieldSubFileCount"},
    ];
    const items: IMenu[] = fields.map((item) => ({
        label: actions.t(item.labelKey),
        checked: sortField === item.field,
        click: () => actions.onSetSort(item.field, sortOrder),
    }));

    items.push({type: "separator"});
    items.push({
        label: actions.t("sortAsc"),
        checked: sortOrder === "asc",
        click: () => actions.onSetSort(sortField, "asc"),
    });
    items.push({
        label: actions.t("sortDesc"),
        checked: sortOrder === "desc",
        click: () => actions.onSetSort(sortField, "desc"),
    });
    items.push({type: "separator"});
    items.push({
        label: actions.t("groupBy"),
        submenu: [
            {
                label: actions.t("groupNone"),
                checked: groupBy === "none",
                click: () => actions.onSetGroupBy("none"),
            },
            {
                label: actions.t("groupKind"),
                checked: groupBy === "kind",
                click: () => actions.onSetGroupBy("kind"),
            },
            {
                label: actions.t("groupMtime"),
                checked: groupBy === "mtime",
                click: () => actions.onSetGroupBy("mtime"),
            },
        ],
    });
    return items;
}

/** 构建查看子菜单项列表（8 种 Win11 视图 + 紧凑视图）。 */
export function buildViewSubmenu(
    viewMode: ViewMode,
    compactMode: boolean,
    actions: ContextMenuActions,
): IMenu[] {
    const views: Array<{mode: ViewMode; labelKey: string}> = [
        {mode: "extra-large-icons", labelKey: "viewExtraLargeIcons"},
        {mode: "large-icons", labelKey: "viewLargeIcons"},
        {mode: "medium-icons", labelKey: "viewMediumIcons"},
        {mode: "small-icons", labelKey: "viewSmallIcons"},
        {mode: "list", labelKey: "viewList"},
        {mode: "details", labelKey: "viewDetails"},
        {mode: "tiles", labelKey: "viewTiles"},
        {mode: "content", labelKey: "viewContent"},
    ];
    const items: IMenu[] = views.map((v) => ({
        label: actions.t(v.labelKey),
        checked: viewMode === v.mode,
        click: () => actions.onSetViewMode(v.mode),
    }));
    items.push({type: "separator"});
    items.push({
        label: actions.t("compactView"),
        checked: compactMode,
        click: () => actions.onToggleCompact(),
    });
    return items;
}
