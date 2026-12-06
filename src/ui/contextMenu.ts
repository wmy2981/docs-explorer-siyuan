import {Menu, type IMenu} from "siyuan";
import type {
    ExplorerEntry,
    ExplorerLocation,
    GroupBy,
    SortField,
    SortOrder,
    ViewMode,
} from "../types";
import {createSvgIcon} from "../utils/format";
import type {I18nMap} from "./settingsDialog";

export interface ContextMenuActions {
    t(key: string): string;
    canCreateDoc(): boolean;
    canPaste(): boolean;
    canUndo(): boolean;
    getUndoLabel(): string;
    isPinned(entry: ExplorerEntry): boolean;
    onOpenDoc(entry: ExplorerEntry, mode: "default" | "new-tab" | "split-right"): void;
    onEnterFolder(entry: ExplorerEntry): void;
    onCreateDoc(asChildOf?: ExplorerEntry): void;
    onCreateNotebook(): void;
    onCut(entries: ExplorerEntry[]): void;
    onCopy(entries: ExplorerEntry[]): void;
    onPaste(target?: ExplorerEntry): void;
    onRename(entry: ExplorerEntry): void;
    onDelete(entries: ExplorerEntry[]): void;
    onCopyLink(entry: ExplorerEntry): void;
    onCopyBlockRef(entry: ExplorerEntry): void;
    onTogglePin(entry: ExplorerEntry): void;
    onRevealInTree(entry: ExplorerEntry): void;
    onOpenNotebook(entry: ExplorerEntry): void;
    onCloseNotebook(entry: ExplorerEntry): void;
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

/** 打开条目的 Win11 风格右键菜单（顶部快捷图标栏 + 思源原生菜单项）。 */
export function showEntryContextMenu(
    doc: Document,
    position: {x: number; y: number},
    selectedEntries: ExplorerEntry[],
    actions: ContextMenuActions,
): void {
    const menu = new Menu("docs-explorer-entry-menu");
    const single = selectedEntries.length === 1 ? selectedEntries[0] : null;
    const allDocs = selectedEntries.length > 0 && selectedEntries.every((e) => e.kind === "doc");

    if (single && single.kind === "notebook") {
        if (single.closed) {
            menu.addItem({
                icon: "iconFolder",
                label: actions.t("openNotebook"),
                click: () => actions.onOpenNotebook(single),
            });
            menu.addSeparator();
            menu.addItem({
                icon: "iconAttr",
                label: actions.t("properties"),
                accelerator: "Alt+Enter",
                click: () => actions.onShowProperties(single),
            });
        } else {
            menu.addItem({
                icon: "iconFolder",
                label: actions.t("enterFolder"),
                click: () => actions.onEnterFolder(single),
            });
            menu.addItem({
                icon: "iconAddDoc",
                label: actions.t("newDoc"),
                click: () => actions.onCreateDoc(single),
            });
            menu.addItem({
                icon: "iconEdit",
                label: actions.t("rename"),
                accelerator: "F2",
                click: () => actions.onRename(single),
            });
            menu.addItem({
                icon: actions.isPinned(single) ? "iconUnpin" : "iconPin",
                label: actions.t(actions.isPinned(single) ? "unpinFromQuickAccess" : "pinToQuickAccess"),
                click: () => actions.onTogglePin(single),
            });
            menu.addSeparator();
            menu.addItem({
                icon: "iconClose",
                label: actions.t("closeNotebook"),
                click: () => actions.onCloseNotebook(single),
            });
            menu.addSeparator();
            menu.addItem({
                icon: "iconAttr",
                label: actions.t("properties"),
                accelerator: "Alt+Enter",
                click: () => actions.onShowProperties(single),
            });
        }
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
                        actions.onCopyLink(single);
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

        menu.addItem({
            type: "readonly",
            element: buildQuickActionBar(doc, menu, quickActions),
            bind: (itemEl) => {
                itemEl.setAttribute("data-type", "nobg");
                itemEl.classList.add("de-menu-quickbar-item");
            },
        });
        if (single) {
            menu.addSeparator();
        }
    }

    if (single && single.kind === "doc") {
        if (single.subFileCount > 0) {
            menu.addItem({
                icon: "iconFolder",
                label: actions.t("enterFolder"),
                click: () => actions.onEnterFolder(single),
            });
        }
        menu.addItem({
            icon: "iconFile",
            label: actions.t("openDoc"),
            accelerator: "Enter",
            click: () => actions.onOpenDoc(single, "default"),
        });
        menu.addItem({
            icon: "iconTabItem",
            label: actions.t("openInNewTab"),
            click: () => actions.onOpenDoc(single, "new-tab"),
        });
        menu.addItem({
            icon: "iconSplitLR",
            label: actions.t("openRightSplit"),
            click: () => actions.onOpenDoc(single, "split-right"),
        });
        menu.addSeparator();
        menu.addItem({
            icon: "iconAddDoc",
            label: actions.t("newSubDoc"),
            click: () => actions.onCreateDoc(single),
        });
        if (actions.canPaste()) {
            menu.addItem({
                icon: "iconPaste",
                label: actions.t("paste"),
                accelerator: "Ctrl+V",
                click: () => actions.onPaste(single),
            });
        }
        menu.addSeparator();
        menu.addItem({
            icon: "iconRef",
            label: actions.t("copyBlockRef"),
            click: () => actions.onCopyBlockRef(single),
        });
        menu.addItem({
            icon: "iconFocus",
            label: actions.t("locateInFileTree"),
            click: () => actions.onRevealInTree(single),
        });
        menu.addItem({
            icon: actions.isPinned(single) ? "iconUnpin" : "iconPin",
            label: actions.t(actions.isPinned(single) ? "unpinFromQuickAccess" : "pinToQuickAccess"),
            click: () => actions.onTogglePin(single),
        });
        menu.addSeparator();
        menu.addItem({
            icon: "iconAttr",
            label: actions.t("properties"),
            accelerator: "Alt+Enter",
            click: () => actions.onShowProperties(single),
        });
    }

    menu.open(position);
}

/** 打开空白区域的右键菜单（新建、粘贴、查看、排序、刷新）。 */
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
    const menu = new Menu("docs-explorer-blank-menu");

    let hasPrimaryActions = false;
    if (actions.canCreateDoc()) {
        menu.addItem({
            icon: "iconAddDoc",
            label: actions.t("newDoc"),
            click: () => actions.onCreateDoc(),
        });
        hasPrimaryActions = true;
    }
    if (state.location.kind === "workspace" || state.location.kind === "home") {
        menu.addItem({
            icon: "iconNewNoteBook",
            label: actions.t("newNotebook"),
            click: () => actions.onCreateNotebook(),
        });
        hasPrimaryActions = true;
    }
    if (actions.canPaste() && actions.canCreateDoc()) {
        menu.addItem({
            icon: "iconPaste",
            label: actions.t("paste"),
            accelerator: "Ctrl+V",
            click: () => actions.onPaste(),
        });
        hasPrimaryActions = true;
    }

    if (hasPrimaryActions) {
        menu.addSeparator();
    }
    menu.addItem({
        icon: "iconLayoutGrid",
        label: actions.t("viewMenu"),
        submenu: buildViewSubmenu(state.viewMode, state.compactMode, actions),
    });
    menu.addItem({
        icon: "iconSort",
        label: actions.t("sortMenu"),
        submenu: buildSortSubmenu(state.sortField, state.sortOrder, state.groupBy, actions),
    });
    menu.addSeparator();
    menu.addItem({
        icon: "iconUndo",
        label: actions.getUndoLabel(),
        accelerator: "Ctrl+Z",
        disabled: !actions.canUndo(),
        click: () => actions.onUndo(),
    });
    menu.addItem({
        icon: "iconRefresh",
        label: actions.t("refresh"),
        accelerator: "F5",
        click: () => actions.onRefresh(),
    });
    if (state.location.kind === "doc" || state.location.kind === "notebook") {
        menu.addSeparator();
        menu.addItem({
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
    const rect = anchor.getBoundingClientRect();
    const menu = new Menu(menuId);
    for (const item of items) {
        if (item.type === "separator") {
            menu.addSeparator();
        } else {
            menu.addItem(item);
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
    const menu = new Menu(menuId);
    for (const item of items) {
        if (item.type === "separator") {
            menu.addSeparator();
        } else {
            menu.addItem(item);
        }
    }
    menu.open(position);
}

export type {I18nMap};
