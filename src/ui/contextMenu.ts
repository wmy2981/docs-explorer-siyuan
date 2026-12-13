import {Menu, type IMenu} from "siyuan";
import {getDocOpenModeMeta, resolveEffectiveDocOpenMode} from "../state/settings";
import type {
    DocOpenMode,
    ExplorerEntry,
    ExplorerLocation,
    GroupBy,
    SortField,
    SortOrder,
    ViewMode,
} from "../types";
import {createSvgIcon, resolveAvailableIconId} from "../utils/format";
import {formatI18n, type I18nMap} from "./settingsDialog";

export type {DocOpenMode} from "../types";

export type CopyTextFormat =
    | "ref"
    | "blockEmbed"
    | "protocol"
    | "protocolMd"
    | "hPath"
    | "id"
    | "markdown";

export type ImportZipFormat = "sy-zip" | "md-zip";

export type ExportActionKind =
    | "template"
    | "sy-zip"
    | "md-zip"
    | "rst"
    | "asciidoc"
    | "textile"
    | "opml"
    | "org"
    | "mediawiki"
    | "odt"
    | "rtf"
    | "epub";

export interface ContextMenuActions {
    t(key: string): string;
    canCreateDoc(): boolean;
    canPaste(): boolean;
    canUndo(): boolean;
    canOpenWindow(): boolean;
    canChangeIcon(): boolean;
    getPrimaryOpenMode?(): DocOpenMode;
    getSecondaryOpenMode(): DocOpenMode;
    isHelpNotebook(notebookId: string): boolean;
    getNotebookSortMode(notebookId: string): number;
    getUndoLabel(): string;
    isPinned(entry: ExplorerEntry): boolean;
    onOpenDoc(entries: ExplorerEntry[], mode: DocOpenMode): void;
    onEnterFolder(entry: ExplorerEntry): void;
    onCreateDoc(asChildOf?: ExplorerEntry): void;
    onCreateSiblingDoc(entry: ExplorerEntry): void;
    onCreateDailyNote(entry: ExplorerEntry): void;
    onCreateNotebook(): void;
    onCut(entries: ExplorerEntry[]): void;
    onCopy(entries: ExplorerEntry[]): void;
    onPaste(target?: ExplorerEntry): void;
    onRename(entry: ExplorerEntry): void;
    onDelete(entries: ExplorerEntry[]): void;
    onDeleteNotebooks(entries: ExplorerEntry[]): void;
    onDuplicate(entries: ExplorerEntry[], withSubTree: boolean): void;
    onMoveTo(entries: ExplorerEntry[]): void;
    onChangeIcon(entry: ExplorerEntry, position: {x: number; y: number}): void;
    onCopyAs(entries: ExplorerEntry[], format: CopyTextFormat): void;
    onStartFlashcard(entry: ExplorerEntry): void;
    onSearchInScope(entries: ExplorerEntry[], hasReplace: boolean): void;
    onTogglePin(entry: ExplorerEntry): void;
    onRevealInTree(entry: ExplorerEntry): void;
    onOpenNotebook(entries: ExplorerEntry[]): void;
    onCloseNotebook(entries: ExplorerEntry[]): void;
    onOpenNotebookConfig(entry: ExplorerEntry): void;
    onSetNotebookSortMode(entry: ExplorerEntry, sortMode: number): void;
    onImportZip(target: ExplorerEntry, format: ImportZipFormat): void;
    onExportEntries(entries: ExplorerEntry[], kind: ExportActionKind): void;
    onRefresh(): void;
    onUndo(): void;
    onSelectAll(): void;
    onInvertSelection(): void;
    onSetViewMode(mode: ViewMode): void;
    onToggleCompact(): void;
    onSetSort(field: SortField, order: SortOrder): void;
    onSetGroupBy(groupBy: GroupBy): void;
    onShowProperties(target: ExplorerEntry | ExplorerLocation): void;
    onOpenSettings(): void;
}

interface QuickActionDef {
    icon: string;
    label: string;
    danger?: boolean;
    disabled?: boolean;
    run: () => void;
}

const activeMenuCleanups = new WeakMap<HTMLElement, () => void>();

/**
 * 修正思源原生菜单在鼠标移出条目、悬停到分隔线/只读快捷栏或离开菜单后
 * `.b3-menu__item--current` 高亮状态残留的问题。
 */
export function bindMenuHoverCleanup(menu: Menu | {element?: HTMLElement} | object): () => void {
    const rawEl = (menu as {element?: HTMLElement} | null | undefined)?.element;
    const menuEl = rawEl ?? (typeof document !== "undefined" ? document.getElementById("commonMenu") : null);
    if (!menuEl || typeof menuEl.addEventListener !== "function") {
        return () => {};
    }
    activeMenuCleanups.get(menuEl)?.();

    const clearCurrentHighlight = (): void => {
        menuEl.querySelectorAll(".b3-menu__item--current").forEach((el) => {
            el.classList.remove("b3-menu__item--current");
        });
    };

    const onMouseLeave = (): void => {
        clearCurrentHighlight();
    };

    const onMouseOver = (ev: Event): void => {
        const target = ev.target as Element | null;
        const item = target?.closest?.(".b3-menu__item") as HTMLElement | null;
        if (!item) {
            clearCurrentHighlight();
            return;
        }
        if (
            item.classList.contains("b3-menu__item--readonly")
            || item.getAttribute("data-type") === "nobg"
            || item.classList.contains("b3-menu__item--disabled")
            || item.hasAttribute("disabled")
        ) {
            clearCurrentHighlight();
            return;
        }
        const subMenuEl = item.querySelector?.(":scope > .b3-menu__submenu");
        if (subMenuEl && target && subMenuEl.contains(target)) {
            subMenuEl.querySelectorAll(".b3-menu__item--current").forEach((el) => {
                el.classList.remove("b3-menu__item--current");
            });
        }
    };

    menuEl.addEventListener("mouseleave", onMouseLeave);
    menuEl.addEventListener("mouseover", onMouseOver);

    const cleanup = (): void => {
        menuEl.removeEventListener("mouseleave", onMouseLeave);
        menuEl.removeEventListener("mouseover", onMouseOver);
        if (activeMenuCleanups.get(menuEl) === cleanup) {
            activeMenuCleanups.delete(menuEl);
        }
    };
    activeMenuCleanups.set(menuEl, cleanup);
    return cleanup;
}

function createTrackedMenu(menuId: string): Menu {
    let cleanupHover: (() => void) | null = null;
    const menu = new Menu(menuId, () => {
        cleanupHover?.();
        cleanupHover = null;
    });
    cleanupHover = bindMenuHoverCleanup(menu);
    return menu;
}

function getSafeDoc(doc?: Document): Document | null {
    if (doc) {
        return doc;
    }
    return typeof document !== "undefined" ? document : null;
}

function resolveMenuIcon(doc: Document | null, icon?: string): string | undefined {
    if (!icon || !doc) {
        return icon;
    }
    return resolveAvailableIconId(doc, icon);
}

function normalizeMenuItemIcons(doc: Document | null, items: IMenu[]): IMenu[] {
    if (!doc) {
        return items;
    }
    return items.map((item) => ({
        ...item,
        icon: resolveMenuIcon(doc, item.icon),
        submenu: item.submenu ? normalizeMenuItemIcons(doc, item.submenu) : undefined,
    }));
}

function addResolvedItem(menu: Menu, doc: Document | null, option: IMenu): void {
    menu.addItem({
        ...option,
        icon: resolveMenuIcon(doc, option.icon),
        submenu: option.submenu ? normalizeMenuItemIcons(doc, option.submenu) : undefined,
    });
}

/** 保证菜单无首部、无连续、无尾部多余分隔线。 */
class SafeMenuBuilder {
    private hasAnyItem = false;
    private pendingSeparator = false;

    public constructor(
        private readonly menu: Menu,
        private readonly doc: Document | null,
    ) {}

    public addSeparator(): void {
        if (this.hasAnyItem) {
            this.pendingSeparator = true;
        }
    }

    public addItem(option: IMenu): void {
        if (this.pendingSeparator && this.hasAnyItem) {
            this.menu.addSeparator();
        }
        this.pendingSeparator = false;
        this.hasAnyItem = true;
        addResolvedItem(this.menu, this.doc, option);
    }

    public addRawItem(option: IMenu): void {
        if (this.pendingSeparator && this.hasAnyItem) {
            this.menu.addSeparator();
        }
        this.pendingSeparator = false;
        this.hasAnyItem = true;
        this.menu.addItem(option);
    }
}

function buildQuickActionBar(doc: Document, menu: Menu, items: QuickActionDef[]): HTMLElement {
    const bar = doc.createElement("div");
    bar.className = "de-menu-quickbar";
    for (const item of items) {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = `de-menu-quickbar__btn${item.danger ? " de-menu-quickbar__btn--danger" : ""}`;
        btn.setAttribute("aria-label", item.label);
        btn.title = item.label;
        btn.disabled = Boolean(item.disabled);
        btn.appendChild(createSvgIcon(doc, item.icon, "de-menu-quickbar__icon"));
        btn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            if (btn.disabled) {
                return;
            }
            menu.close();
            item.run();
        });
        bar.appendChild(btn);
    }
    return bar;
}

function getResolvedPrimaryOpenMode(actions: ContextMenuActions): DocOpenMode {
    const raw = actions.getPrimaryOpenMode ? actions.getPrimaryOpenMode() : "new-tab";
    return resolveEffectiveDocOpenMode(raw, actions.canOpenWindow());
}

function getResolvedSecondaryOpenMode(actions: ContextMenuActions): DocOpenMode {
    return resolveEffectiveDocOpenMode(actions.getSecondaryOpenMode(), actions.canOpenWindow());
}

function buildOpenModeOption(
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

function buildOpenModeSubmenu(entries: ExplorerEntry[], actions: ContextMenuActions): IMenu[] {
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

function buildCopyAsSubmenu(entries: ExplorerEntry[], actions: ContextMenuActions): IMenu[] {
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

function buildImportSubmenu(target: ExplorerEntry, actions: ContextMenuActions): IMenu[] {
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

function buildExportSubmenu(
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

function buildNotebookSortSubmenu(entry: ExplorerEntry, actions: ContextMenuActions): IMenu[] {
    const current = actions.getNotebookSortMode(entry.notebookId);
    const makeMode = (mode: number, labelKey: string): IMenu => ({
        label: actions.t(labelKey),
        checked: current === mode,
        click: () => actions.onSetNotebookSortMode(entry, mode),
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
        makeMode(15, "nbSortFollowFileTree"),
    ];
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
    if (!single.encrypted) {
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
    if (!single.encrypted) {
        builder.addItem({
            icon: "iconDownload",
            label: actions.t("exportMenu"),
            submenu: buildExportSubmenu([single], "notebook", actions),
        });
    }
    builder.addSeparator();
    builder.addItem({
        icon: "iconAttr",
        label: actions.t("properties"),
        accelerator: "Alt+Enter",
        click: () => actions.onShowProperties(single),
    });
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
    if (open.length === notebooks.length && open.every((n) => !n.encrypted)) {
        builder.addSeparator();
        builder.addItem({
            icon: "iconDownload",
            label: actions.t("exportMenu"),
            submenu: buildExportSubmenu(open, "notebooks", actions),
        });
    }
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
    if (actions.canChangeIcon()) {
        builder.addItem({
            icon: "iconEmoji",
            label: actions.t("changeIcon"),
            click: () => actions.onChangeIcon(single, position),
        });
    }
    builder.addSeparator();
    if (!single.encrypted) {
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
        icon: "iconFocus",
        label: actions.t("locateInFileTree"),
        click: () => actions.onRevealInTree(single),
    });
    builder.addItem({
        icon: actions.isPinned(single) ? "iconUnpin" : "iconPin",
        label: actions.t(actions.isPinned(single) ? "unpinFromQuickAccess" : "pinToQuickAccess"),
        click: () => actions.onTogglePin(single),
    });
    builder.addSeparator();
    builder.addItem({
        icon: "iconUpload",
        label: actions.t("importMenu"),
        submenu: buildImportSubmenu(single, actions),
    });
    builder.addItem({
        icon: "iconDownload",
        label: actions.t("exportMenu"),
        submenu: buildExportSubmenu([single], "doc", actions),
    });
    builder.addSeparator();
    builder.addItem({
        icon: "iconAttr",
        label: actions.t("properties"),
        accelerator: "Alt+Enter",
        click: () => actions.onShowProperties(single),
    });
}

function populateMultiDocsMenu(
    builder: SafeMenuBuilder,
    docs: ExplorerEntry[],
    actions: ContextMenuActions,
): void {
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
    builder.addSeparator();
    builder.addItem({
        icon: "iconDownload",
        label: actions.t("exportMenu"),
        submenu: buildExportSubmenu(docs, "docs", actions),
    });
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

    const menu = createTrackedMenu("docs-explorer-entry-menu");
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

    // 混合选中（文档 + 笔记本）：仅提供安全的批量删除选中文档
    const selectedDocs = selectedEntries.filter((e) => e.kind === "doc");
    if (selectedDocs.length > 0) {
        builder.addItem({
            icon: "iconTrashcan",
            label: actions.t("delete"),
            accelerator: "Del",
            click: () => actions.onDelete(selectedDocs),
        });
    }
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
): void {
    const doc = getSafeDoc();
    const menu = createTrackedMenu("docs-explorer-blank-menu");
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
        label: actions.getUndoLabel(),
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

/** 从指定触发按钮下方弹出排序/查看/更多/新建菜单。 */
export function openPopupMenuAtElement(
    anchor: HTMLElement,
    items: IMenu[],
    menuId: string,
): void {
    const doc = getSafeDoc(anchor.ownerDocument);
    const rect = anchor.getBoundingClientRect();
    const menu = createTrackedMenu(menuId);
    for (const item of items) {
        if (item.type === "separator") {
            menu.addSeparator();
        } else {
            addResolvedItem(menu, doc, item);
        }
    }
    menu.open({
        x: rect.left,
        y: rect.bottom + 4,
        w: rect.width,
        h: rect.height,
    });
}

export function createSimpleMenu(menuId: string, items: IMenu[], position: {x: number; y: number}): void {
    const doc = getSafeDoc();
    const menu = createTrackedMenu(menuId);
    for (const item of items) {
        if (item.type === "separator") {
            menu.addSeparator();
        } else {
            addResolvedItem(menu, doc, item);
        }
    }
    menu.open(position);
}

export type {I18nMap};
