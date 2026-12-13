import {beforeEach, describe, expect, it, vi} from "vitest";
import type {ExplorerEntry} from "../src/types";

type RecordedEntry = {
    type: "separator" | "item";
    label?: string;
    icon?: string;
    title?: string;
    isQuickBar?: boolean;
    click?: () => void;
    submenu?: Array<{type?: string; label?: string}>;
};

const menuInstances: Array<{id?: string; entries: RecordedEntry[]}> = [];

vi.mock("siyuan", () => {
    class MockMenu {
        public readonly entries: RecordedEntry[] = [];
        public constructor(id?: string) {
            menuInstances.push({id, entries: this.entries});
        }
        public addItem(option: {
            type?: string;
            label?: string;
            icon?: string;
            element?: unknown;
            click?: () => void;
            bind?: (el: HTMLElement) => void;
            submenu?: Array<{type?: string; label?: string}>;
        }): void {
            if (option.type === "separator") {
                this.entries.push({type: "separator"});
                return;
            }
            const fakeBtn = {
                title: "",
                setAttribute: () => {},
                classList: {add: () => {}, remove: () => {}},
            } as unknown as HTMLElement;
            option.bind?.(fakeBtn);
            this.entries.push({
                type: "item",
                label: option.label,
                icon: option.icon,
                title: fakeBtn.title || undefined,
                isQuickBar: Boolean(option.element),
                click: option.click,
                submenu: option.submenu,
            });
        }
        public addSeparator(): void {
            this.entries.push({type: "separator"});
        }
        public open = vi.fn();
        public close = vi.fn();
    }
    return {Menu: MockMenu};
});

import {
    bindMenuHoverCleanup,
    showBlankContextMenu,
    showEntryContextMenu,
    type ContextMenuActions,
} from "../src/ui/contextMenu";
import type {Menu} from "siyuan";

function createFakeDocument(): Document {
    const makeEl = () => ({
        className: "",
        type: "",
        title: "",
        disabled: false,
        setAttribute: vi.fn(),
        setAttributeNS: vi.fn(),
        appendChild: vi.fn(),
        addEventListener: vi.fn(),
    });
    return {
        createElement: vi.fn(() => makeEl()),
        createElementNS: vi.fn(() => makeEl()),
    } as unknown as Document;
}

function makeDoc(overrides: Partial<ExplorerEntry> = {}): ExplorerEntry {
    return {
        id: "doc-1",
        kind: "doc",
        notebookId: "nb-1",
        notebookName: "Notes",
        name: "Doc 1",
        path: "/doc-1.sy",
        hPath: "/Doc 1",
        icon: "",
        subFileCount: 0,
        size: 120,
        hSize: "120 B",
        mtime: 1_700_000_000_000,
        ctime: 1_700_000_000_000,
        hMtime: "2026-01-01 10:00",
        hCtime: "2026-01-01 10:00",
        sort: 0,
        alias: "",
        memo: "",
        bookmark: "",
        tags: [],
        ...overrides,
    };
}

function makeNotebook(closed: boolean, overrides: Partial<ExplorerEntry> = {}): ExplorerEntry {
    return makeDoc({
        id: "nb-1",
        kind: "notebook",
        name: "Notes",
        path: "/",
        hPath: "/Notes",
        closed,
        ...overrides,
    });
}

function makeActions(overrides: Partial<ContextMenuActions> = {}): ContextMenuActions {
    return {
        t: (key) => key,
        canCreateDoc: () => true,
        canPaste: () => false,
        canUndo: () => false,
        canOpenWindow: () => true,
        canChangeIcon: () => true,
        getSecondaryOpenMode: () => "split-right",
        isHelpNotebook: () => false,
        getNotebookSortMode: () => 0,
        getUndoLabel: () => "undo",
        isPinned: () => false,
        onOpenDoc: vi.fn(),
        onEnterFolder: vi.fn(),
        onCreateDoc: vi.fn(),
        onCreateSiblingDoc: vi.fn(),
        onCreateDailyNote: vi.fn(),
        onCreateNotebook: vi.fn(),
        onCut: vi.fn(),
        onCopy: vi.fn(),
        onPaste: vi.fn(),
        onRename: vi.fn(),
        onDelete: vi.fn(),
        onDeleteNotebooks: vi.fn(),
        onDuplicate: vi.fn(),
        onMoveTo: vi.fn(),
        onChangeIcon: vi.fn(),
        onCopyAs: vi.fn(),
        onStartFlashcard: vi.fn(),
        onSearchInScope: vi.fn(),
        onTogglePin: vi.fn(),
        onRevealInTree: vi.fn(),
        onOpenNotebook: vi.fn(),
        onCloseNotebook: vi.fn(),
        onOpenNotebookConfig: vi.fn(),
        onSetNotebookSortMode: vi.fn(),
        onImportZip: vi.fn(),
        onExportEntries: vi.fn(),
        onRefresh: vi.fn(),
        onUndo: vi.fn(),
        onSelectAll: vi.fn(),
        onInvertSelection: vi.fn(),
        onSetViewMode: vi.fn(),
        onToggleCompact: vi.fn(),
        onSetSort: vi.fn(),
        onSetGroupBy: vi.fn(),
        onShowProperties: vi.fn(),
        onOpenSettings: vi.fn(),
        ...overrides,
    };
}

function assertCleanSeparators(entries: RecordedEntry[]): void {
    expect(entries.length).toBeGreaterThan(0);
    expect(entries[0].type).not.toBe("separator");
    expect(entries[entries.length - 1].type).not.toBe("separator");
    for (let i = 1; i < entries.length; i++) {
        expect(entries[i].type === "separator" && entries[i - 1].type === "separator").toBe(false);
    }
}

describe("contextMenu builders", () => {
    beforeEach(() => {
        menuInstances.length = 0;
    });

    it("omits leading separator on closed notebook blank menu and appends properties", () => {
        showBlankContextMenu(
            {x: 10, y: 20},
            {
                location: {kind: "notebook", notebookId: "nb-1", notebookName: "Closed NB"},
                viewMode: "details",
                compactMode: false,
                sortField: "sort",
                sortOrder: "asc",
                groupBy: "none",
            },
            makeActions({canCreateDoc: () => false, canPaste: () => false}),
        );

        expect(menuInstances).toHaveLength(1);
        const entries = menuInstances[0].entries;
        assertCleanSeparators(entries);
        expect(entries[0].label).toBe("viewMenu");
        expect(entries[entries.length - 1].label).toBe("properties");
    });

    it("keeps open notebook blank menu structured with top creation actions and properties", () => {
        showBlankContextMenu(
            {x: 10, y: 20},
            {
                location: {kind: "notebook", notebookId: "nb-1", notebookName: "Open NB"},
                viewMode: "details",
                compactMode: false,
                sortField: "sort",
                sortOrder: "asc",
                groupBy: "none",
            },
            makeActions({canCreateDoc: () => true, canPaste: () => false}),
        );

        const entries = menuInstances[0].entries;
        assertCleanSeparators(entries);
        expect(entries[0].label).toBe("newDoc");
        expect(entries[entries.length - 1].label).toBe("properties");
    });

    it("includes full native doc actions without duplicating quickbar and places properties at bottom", () => {
        const fakeDoc = createFakeDocument();
        showEntryContextMenu(fakeDoc, {x: 10, y: 20}, [makeDoc({subFileCount: 2})], makeActions());

        const entries = menuInstances[0].entries;
        assertCleanSeparators(entries);
        expect(entries[0].isQuickBar).toBe(true);

        const items = entries.filter((e) => e.type === "item");
        const labels = items.map((e) => e.label);
        expect(labels).not.toContain("copyLink");
        expect(labels).not.toContain("rename");
        expect(labels).not.toContain("delete");
        expect(labels).toEqual(
            expect.arrayContaining([
                "enterFolder",
                "openDoc",
                "openByMenu",
                "newSiblingDoc",
                "newSubDoc",
                "copyAsMenu",
                "moveTo",
                "changeIcon",
                "flashcardReview",
                "searchInScope",
                "replaceInScope",
                "locateInFileTree",
                "pinToQuickAccess",
                "importMenu",
                "exportMenu",
                "properties",
            ]),
        );
        expect(labels[labels.length - 1]).toBe("properties");

        const copyAsItem = items.find((i) => i.label === "copyAsMenu");
        const copySubLabels = copyAsItem?.submenu?.map((s) => s.label) ?? [];
        expect(copySubLabels).not.toContain("copyLink");
        expect(copySubLabels).toContain("duplicateDocTree");

        const exportItem = items.find((i) => i.label === "exportMenu");
        const exportSubLabels = exportItem?.submenu?.map((s) => s.label) ?? [];
        expect(exportSubLabels).toContain("exportSaveAsTemplate");
        expect(exportSubLabels).toContain("moreMenu");
    });

    it("shows batch open/copy/move/export submenus on multi-doc selection", () => {
        const fakeDoc = createFakeDocument();
        showEntryContextMenu(
            fakeDoc,
            {x: 10, y: 20},
            [makeDoc({id: "d1"}), makeDoc({id: "d2"})],
            makeActions({canOpenWindow: () => false}),
        );

        const entries = menuInstances[0].entries;
        assertCleanSeparators(entries);
        expect(entries[0].isQuickBar).toBe(true);

        const items = entries.filter((e) => e.type === "item");
        const labels = items.map((e) => e.label);
        expect(labels).toEqual(
            expect.arrayContaining(["openByMenu", "copyAsMenu", "moveTo", "exportMenu"]),
        );

        const openSubLabels = items.find((i) => i.label === "openByMenu")?.submenu?.map((s) => s.label) ?? [];
        expect(openSubLabels).not.toContain("openInNewWindow");
        const copySubLabels = items.find((i) => i.label === "copyAsMenu")?.submenu?.map((s) => s.label) ?? [];
        expect(copySubLabels).toContain("copyLink");
    });

    it("includes full notebook actions and hides deleteNotebook for help notebooks", () => {
        const fakeDoc = createFakeDocument();
        showEntryContextMenu(fakeDoc, {x: 0, y: 0}, [makeNotebook(false)], makeActions());
        showEntryContextMenu(fakeDoc, {x: 0, y: 0}, [makeNotebook(true)], makeActions());
        showEntryContextMenu(
            fakeDoc,
            {x: 0, y: 0},
            [makeNotebook(false, {id: "help", notebookId: "help"})],
            makeActions({isHelpNotebook: (id) => id === "help"}),
        );

        expect(menuInstances).toHaveLength(3);
        for (const inst of menuInstances) {
            assertCleanSeparators(inst.entries);
            expect(inst.entries[inst.entries.length - 1].label).toBe("properties");
        }

        const openNbLabels = menuInstances[0].entries.filter((e) => e.type === "item").map((e) => e.label);
        expect(openNbLabels).toEqual(
            expect.arrayContaining([
                "createDailyNote",
                "changeIcon",
                "notebookConfig",
                "notebookSortMode",
                "flashcardReview",
                "searchInScope",
                "replaceInScope",
                "deleteNotebook",
                "importMenu",
                "exportMenu",
            ]),
        );

        const closedNbLabels = menuInstances[1].entries.filter((e) => e.type === "item").map((e) => e.label);
        expect(closedNbLabels).toEqual(["openNotebook", "deleteNotebook", "properties"]);

        const helpNbLabels = menuInstances[2].entries.filter((e) => e.type === "item").map((e) => e.label);
        expect(helpNbLabels).not.toContain("deleteNotebook");
    });

    it("supports multi-notebook and mixed doc+notebook selections with clean separators", () => {
        const fakeDoc = createFakeDocument();
        showEntryContextMenu(
            fakeDoc,
            {x: 0, y: 0},
            [
                makeNotebook(false, {id: "nb-1", notebookId: "nb-1"}),
                makeNotebook(true, {id: "nb-2", notebookId: "nb-2"}),
            ],
            makeActions(),
        );
        showEntryContextMenu(
            fakeDoc,
            {x: 0, y: 0},
            [makeNotebook(false), makeDoc({id: "d-1"})],
            makeActions(),
        );

        expect(menuInstances).toHaveLength(2);
        for (const inst of menuInstances) {
            assertCleanSeparators(inst.entries);
        }
        const mixedLabels = menuInstances[1].entries.filter((e) => e.type === "item").map((e) => e.label);
        expect(mixedLabels).toEqual(["delete"]);
    });

    it("includes undo item in blank context menu with dynamic label and separator hygiene", () => {
        showBlankContextMenu(
            {x: 10, y: 20},
            {
                location: {kind: "home"},
                viewMode: "details",
                compactMode: false,
                sortField: "sort",
                sortOrder: "asc",
                groupBy: "none",
            },
            makeActions({
                canCreateDoc: () => false,
                canUndo: () => true,
                getUndoLabel: () => "Undo: Rename Doc",
            }),
        );

        const entries = menuInstances[0].entries;
        assertCleanSeparators(entries);
        const labels = entries.filter((e) => e.type === "item").map((e) => e.label);
        expect(labels).toContain("Undo: Rename Doc");
        expect(labels.indexOf("Undo: Rename Doc")).toBeLessThan(labels.indexOf("refresh"));

        // 撤销标签含 HTML 特殊字符时必须转义，防止菜单项 XSS
        menuInstances.length = 0;
        showBlankContextMenu(
            {x: 10, y: 20},
            {
                location: {kind: "home"},
                viewMode: "details",
                compactMode: false,
                sortField: "sort",
                sortOrder: "asc",
                groupBy: "none",
            },
            makeActions({
                canCreateDoc: () => false,
                canUndo: () => true,
                getUndoLabel: () => 'Undo: Rename "<img src=x onerror=alert(1)>"',
            }),
        );
        const escapedLabels = menuInstances[0].entries.filter((e) => e.type === "item").map((e) => e.label);
        expect(escapedLabels).toContain("Undo: Rename &quot;&lt;img src=x onerror=alert(1)&gt;&quot;");
    });

    it("adapts secondary open mode between tab (split-right) and dialog (new-window) without duplication", () => {
        const fakeDoc = createFakeDocument();
        showEntryContextMenu(
            fakeDoc,
            {x: 0, y: 0},
            [makeDoc()],
            makeActions({getSecondaryOpenMode: () => "split-right"}),
        );
        showEntryContextMenu(
            fakeDoc,
            {x: 0, y: 0},
            [makeDoc()],
            makeActions({getSecondaryOpenMode: () => "new-window", canOpenWindow: () => true}),
        );
        showEntryContextMenu(
            fakeDoc,
            {x: 0, y: 0},
            [makeDoc({id: "d1"}), makeDoc({id: "d2"})],
            makeActions({getSecondaryOpenMode: () => "new-window", canOpenWindow: () => true}),
        );

        const tabItems = menuInstances[0].entries.filter((e) => e.type === "item");
        const tabLabels = tabItems.map((e) => e.label);
        expect(tabLabels[tabLabels.indexOf("openDoc") + 1]).toBe("openRightSplit");
        const tabOpenSub = tabItems.find((i) => i.label === "openByMenu")?.submenu?.map((s) => s.label) ?? [];
        expect(tabOpenSub).not.toContain("openRightSplit");
        expect(tabOpenSub).toContain("openInNewWindow");

        const dialogItems = menuInstances[1].entries.filter((e) => e.type === "item");
        const dialogLabels = dialogItems.map((e) => e.label);
        expect(dialogLabels[dialogLabels.indexOf("openDoc") + 1]).toBe("openInNewWindow");
        const dialogOpenSub = dialogItems.find((i) => i.label === "openByMenu")?.submenu?.map((s) => s.label) ?? [];
        expect(dialogOpenSub).not.toContain("openInNewWindow");
        expect(dialogOpenSub).toContain("openRightSplit");

        const multiDialogItems = menuInstances[2].entries.filter((e) => e.type === "item");
        const multiOpenSub = multiDialogItems.find((i) => i.label === "openByMenu")?.submenu?.map((s) => s.label) ?? [];
        expect(multiOpenSub[0]).toBe("openInNewWindow");
        expect(multiOpenSub).toContain("openInCurrentTab");
    });

    it("reflects custom primary/secondary open modes, deduplicates submenu, and falls back new-window in browser", () => {
        const fakeDoc = createFakeDocument();
        const onOpenDoc = vi.fn();

        // 单选：第一=current-tab，第二=preview -> 子菜单过滤这两项且无多余尾部分隔线
        showEntryContextMenu(
            fakeDoc,
            {x: 0, y: 0},
            [makeDoc()],
            makeActions({
                getPrimaryOpenMode: () => "current-tab",
                getSecondaryOpenMode: () => "preview",
                canOpenWindow: () => true,
                onOpenDoc,
            }),
        );
        const customItems = menuInstances[0].entries.filter((e) => e.type === "item");
        const openDocItem = customItems.find((i) => i.label === "openDoc")!;
        expect(openDocItem.icon).toBe("iconFile");
        openDocItem.click?.();
        expect(onOpenDoc).toHaveBeenLastCalledWith([expect.objectContaining({id: "doc-1"})], "current-tab");

        const secondaryItem = customItems[customItems.indexOf(openDocItem) + 1];
        expect(secondaryItem.label).toBe("openAsPreview");
        expect(secondaryItem.icon).toBe("iconPreview");

        const customSub = customItems.find((i) => i.label === "openByMenu")?.submenu ?? [];
        const customSubLabels = customSub.filter((s) => s.type !== "separator").map((s) => s.label);
        expect(customSubLabels).toEqual(["openInNewTab", "openRightSplit", "openBottomSplit", "openInNewWindow"]);
        expect(customSub.some((s) => s.type === "separator")).toBe(false);

        // 单选：第一与第二相同（都为 split-bottom）时统一去重，不重复出现在子菜单中
        showEntryContextMenu(
            fakeDoc,
            {x: 0, y: 0},
            [makeDoc()],
            makeActions({
                getPrimaryOpenMode: () => "split-bottom",
                getSecondaryOpenMode: () => "split-bottom",
                canOpenWindow: () => true,
            }),
        );
        const sameSubLabels = menuInstances[1].entries
            .filter((e) => e.type === "item")
            .find((i) => i.label === "openByMenu")
            ?.submenu?.filter((s) => s.type !== "separator")
            .map((s) => s.label) ?? [];
        expect(sameSubLabels).toEqual([
            "openInNewTab",
            "openInCurrentTab",
            "openRightSplit",
            "openInNewWindow",
            "openAsPreview",
        ]);

        // 浏览器端（canOpenWindow=false）：new-window 配置自动回退为 new-tab
        showEntryContextMenu(
            fakeDoc,
            {x: 0, y: 0},
            [makeDoc()],
            makeActions({
                getPrimaryOpenMode: () => "new-window",
                getSecondaryOpenMode: () => "new-window",
                canOpenWindow: () => false,
                onOpenDoc,
            }),
        );
        const browserItems = menuInstances[2].entries.filter((e) => e.type === "item");
        const browserOpenItem = browserItems.find((i) => i.label === "openDoc")!;
        expect(browserOpenItem.icon).toBe("iconTabItem");
        browserOpenItem.click?.();
        expect(onOpenDoc).toHaveBeenLastCalledWith([expect.objectContaining({id: "doc-1"})], "new-tab");
        expect(browserItems[browserItems.indexOf(browserOpenItem) + 1].label).toBe("openInNewTab");
    });

    it("clears stuck b3-menu__item--current on mouseleave or hovering non-actionable targets", () => {
        const createNode = (classes: string[] = [], attrs: Record<string, string> = {}) => {
            const listeners = new Map<string, Array<(ev: unknown) => void>>();
            const classSet = new Set(classes);
            const node = {
                classList: {
                    add: (c: string) => classSet.add(c),
                    remove: (c: string) => classSet.delete(c),
                    contains: (c: string) => classSet.has(c),
                },
                getAttribute: (k: string) => attrs[k] ?? null,
                hasAttribute: (k: string) => Object.prototype.hasOwnProperty.call(attrs, k),
                querySelector: () => null,
                closest: (sel: string) => (sel === ".b3-menu__item" && classSet.has("b3-menu__item") ? node : null),
                addEventListener: (type: string, cb: (ev: unknown) => void) => {
                    const list = listeners.get(type) ?? [];
                    list.push(cb);
                    listeners.set(type, list);
                },
                removeEventListener: (type: string, cb: (ev: unknown) => void) => {
                    const list = (listeners.get(type) ?? []).filter((fn) => fn !== cb);
                    listeners.set(type, list);
                },
                emit: (type: string, ev: unknown) => {
                    for (const cb of listeners.get(type) ?? []) {
                        cb(ev);
                    }
                },
                querySelectorAll: () => [] as unknown[],
            };
            return node;
        };

        const activeItem = createNode(["b3-menu__item", "b3-menu__item--current"]);
        const readonlyQuickBar = createNode(["b3-menu__item", "b3-menu__item--readonly"], {"data-type": "nobg"});
        const separator = createNode(["b3-menu__separator"]);
        const menuEl = createNode(["b3-menu"]);
        menuEl.querySelectorAll = () =>
            activeItem.classList.contains("b3-menu__item--current") ? [activeItem] : [];

        const cleanup = bindMenuHoverCleanup({element: menuEl} as unknown as Menu);

        menuEl.emit("mouseleave", {});
        expect(activeItem.classList.contains("b3-menu__item--current")).toBe(false);

        activeItem.classList.add("b3-menu__item--current");
        menuEl.emit("mouseover", {target: separator});
        expect(activeItem.classList.contains("b3-menu__item--current")).toBe(false);

        activeItem.classList.add("b3-menu__item--current");
        menuEl.emit("mouseover", {target: readonlyQuickBar});
        expect(activeItem.classList.contains("b3-menu__item--current")).toBe(false);

        cleanup();
        activeItem.classList.add("b3-menu__item--current");
        menuEl.emit("mouseleave", {});
        expect(activeItem.classList.contains("b3-menu__item--current")).toBe(true);
    });

    it("鼠标不悬浮在子菜单项上时自动收起 .b3-menu__item--show，短时间跨缝移入子菜单时保持展开", () => {
        vi.useFakeTimers();
        try {
            const createNode = (classes: string[] = [], attrs: Record<string, string> = {}) => {
                const listeners = new Map<string, Array<(ev: unknown) => void>>();
                const classSet = new Set(classes);
                const children = new Set<unknown>();
                const node: Record<string, unknown> = {
                    classList: {
                        add: (c: string) => classSet.add(c),
                        remove: (c: string) => classSet.delete(c),
                        contains: (c: string) => classSet.has(c),
                    },
                    getAttribute: (k: string) => attrs[k] ?? null,
                    hasAttribute: (k: string) => Object.prototype.hasOwnProperty.call(attrs, k),
                    contains: (other: unknown) => other === node || children.has(other),
                    addChild: (child: unknown) => children.add(child),
                    querySelector: () => null,
                    closest: (sel: string) => (sel === ".b3-menu__item" && classSet.has("b3-menu__item") ? node : null),
                    addEventListener: (type: string, cb: (ev: unknown) => void) => {
                        const list = listeners.get(type) ?? [];
                        list.push(cb);
                        listeners.set(type, list);
                    },
                    removeEventListener: (type: string, cb: (ev: unknown) => void) => {
                        const list = (listeners.get(type) ?? []).filter((fn) => fn !== cb);
                        listeners.set(type, list);
                    },
                    emit: (type: string, ev: unknown) => {
                        for (const cb of listeners.get(type) ?? []) {
                            cb(ev);
                        }
                    },
                    querySelectorAll: () => [] as unknown[],
                };
                return node;
            };

            const parentSubItem = createNode(["b3-menu__item", "b3-menu__item--show", "b3-menu__item--current"]);
            const subItem = createNode(["b3-menu__item"]);
            (parentSubItem.addChild as (c: unknown) => void)(subItem);
            const quickBar = createNode(["b3-menu__item", "b3-menu__item--readonly"], {"data-type": "nobg"});
            const separator = createNode(["b3-menu__separator"]);
            const menuEl = createNode(["b3-menu"]);
            menuEl.querySelectorAll = (sel: string) => {
                const cl = parentSubItem.classList as {contains: (c: string) => boolean};
                if (sel === ".b3-menu__item--show") {
                    return cl.contains("b3-menu__item--show") ? [parentSubItem] : [];
                }
                if (sel === ".b3-menu__item--current") {
                    return cl.contains("b3-menu__item--current") ? [parentSubItem] : [];
                }
                return [];
            };

            const cleanup = bindMenuHoverCleanup({element: menuEl} as unknown as Menu);
            const parentClass = parentSubItem.classList as {add: (c: string) => void; contains: (c: string) => boolean};

            // 1) 移出菜单后短时间内跨缝移入子菜单项，不应收起
            (menuEl.emit as (t: string, e: unknown) => void)("mouseleave", {});
            vi.advanceTimersByTime(60);
            (menuEl.emit as (t: string, e: unknown) => void)("mouseover", {target: subItem});
            vi.advanceTimersByTime(200);
            expect(parentClass.contains("b3-menu__item--show")).toBe(true);

            // 2) 真正移出菜单超过延迟后自动收起子菜单
            (menuEl.emit as (t: string, e: unknown) => void)("mouseleave", {});
            vi.advanceTimersByTime(180);
            expect(parentClass.contains("b3-menu__item--show")).toBe(false);

            // 3) 悬停到分隔线超过延迟后自动收起
            parentClass.add("b3-menu__item--show");
            (menuEl.emit as (t: string, e: unknown) => void)("mouseover", {target: separator});
            vi.advanceTimersByTime(180);
            expect(parentClass.contains("b3-menu__item--show")).toBe(false);

            // 4) 悬停到只读快捷栏立即收起子菜单
            parentClass.add("b3-menu__item--show");
            (menuEl.emit as (t: string, e: unknown) => void)("mouseover", {target: quickBar});
            expect(parentClass.contains("b3-menu__item--show")).toBe(false);

            cleanup();
        } finally {
            vi.useRealTimers();
        }
    });

    it("文档与笔记本右键菜单覆盖思源原生选项并在存在扩展时追加插件子菜单", () => {
        const fakeDoc = createFakeDocument();
        const pluginClick = vi.fn();
        const onAddToDatabase = vi.fn();
        const onOpenDocHistory = vi.fn();
        const onSetDocSortMode = vi.fn();
        const onAddFlashcard = vi.fn();
        const onRemoveFlashcard = vi.fn();

        showEntryContextMenu(
            fakeDoc,
            {x: 10, y: 20},
            [makeDoc()],
            makeActions({
                onAddToDatabase,
                onOpenDocHistory,
                onSetDocSortMode,
                onAddFlashcard,
                onRemoveFlashcard,
                collectPluginMenus: () => [
                    {icon: "iconStar", label: "ThirdPartyPluginAction", click: pluginClick},
                ],
            }),
        );

        const entries = menuInstances[0].entries;
        assertCleanSeparators(entries);
        const items = entries.filter((e) => e.type === "item");
        const labels = items.map((i) => i.label);
        expect(labels).toContain("addToDatabase");
        expect(labels).toContain("docSortMode");
        expect(labels).toContain("flashcardMenu");
        expect(labels).toContain("docHistory");
        expect(labels).toContain("pluginMenu");

        const docSortSub = items.find((i) => i.label === "docSortMode")?.submenu ?? [];
        expect(docSortSub.some((s) => s.label === "docSortFollowParent")).toBe(true);

        const flashcardSub = items.find((i) => i.label === "flashcardMenu")?.submenu ?? [];
        expect(flashcardSub.map((s) => s.label)).toEqual(["flashcardReview", "flashcardAdd", "flashcardRemove"]);

        const pluginSub = items.find((i) => i.label === "pluginMenu")?.submenu ?? [];
        expect(pluginSub.map((s) => s.label)).toEqual(["ThirdPartyPluginAction"]);
    });
});
