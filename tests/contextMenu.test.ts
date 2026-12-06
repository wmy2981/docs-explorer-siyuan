import {beforeEach, describe, expect, it, vi} from "vitest";
import type {ExplorerEntry} from "../src/types";

type RecordedEntry = {
    type: "separator" | "item";
    label?: string;
    icon?: string;
    isQuickBar?: boolean;
};

const menuInstances: Array<{id?: string; entries: RecordedEntry[]}> = [];

vi.mock("siyuan", () => {
    class MockMenu {
        public readonly entries: RecordedEntry[] = [];
        public constructor(id?: string) {
            menuInstances.push({id, entries: this.entries});
        }
        public addItem(option: {type?: string; label?: string; icon?: string; element?: unknown}): void {
            if (option.type === "separator") {
                this.entries.push({type: "separator"});
                return;
            }
            this.entries.push({
                type: "item",
                label: option.label,
                icon: option.icon,
                isQuickBar: Boolean(option.element),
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
    showBlankContextMenu,
    showEntryContextMenu,
    type ContextMenuActions,
} from "../src/ui/contextMenu";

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

function makeNotebook(closed: boolean): ExplorerEntry {
    return makeDoc({
        id: "nb-1",
        kind: "notebook",
        name: "Notes",
        path: "/",
        hPath: "/Notes",
        closed,
    });
}

function makeActions(overrides: Partial<ContextMenuActions> = {}): ContextMenuActions {
    return {
        t: (key) => key,
        canCreateDoc: () => true,
        canPaste: () => false,
        canUndo: () => false,
        getUndoLabel: () => "undo",
        isPinned: () => false,
        onOpenDoc: vi.fn(),
        onEnterFolder: vi.fn(),
        onCreateDoc: vi.fn(),
        onCreateNotebook: vi.fn(),
        onCut: vi.fn(),
        onCopy: vi.fn(),
        onPaste: vi.fn(),
        onRename: vi.fn(),
        onDelete: vi.fn(),
        onCopyLink: vi.fn(),
        onCopyBlockRef: vi.fn(),
        onTogglePin: vi.fn(),
        onRevealInTree: vi.fn(),
        onOpenNotebook: vi.fn(),
        onCloseNotebook: vi.fn(),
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

    it("deduplicates single doc items against quick action bar and places properties at bottom", () => {
        const fakeDoc = createFakeDocument();
        showEntryContextMenu(fakeDoc, {x: 10, y: 20}, [makeDoc()], makeActions());

        const entries = menuInstances[0].entries;
        assertCleanSeparators(entries);
        expect(entries[0].isQuickBar).toBe(true);
        const labels = entries.filter((e) => e.type === "item").map((e) => e.label);
        expect(labels).not.toContain("copyLink");
        expect(labels).not.toContain("rename");
        expect(labels).not.toContain("delete");
        expect(labels[labels.length - 1]).toBe("properties");
    });

    it("shows only quickbar without trailing separator on multi-doc selection", () => {
        const fakeDoc = createFakeDocument();
        showEntryContextMenu(
            fakeDoc,
            {x: 10, y: 20},
            [makeDoc({id: "d1"}), makeDoc({id: "d2"})],
            makeActions(),
        );

        const entries = menuInstances[0].entries;
        assertCleanSeparators(entries);
        expect(entries).toHaveLength(1);
        expect(entries[0].isQuickBar).toBe(true);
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
    });

    it("includes properties at bottom for both open and closed notebook entries", () => {
        const fakeDoc = createFakeDocument();
        showEntryContextMenu(fakeDoc, {x: 0, y: 0}, [makeNotebook(false)], makeActions());
        showEntryContextMenu(fakeDoc, {x: 0, y: 0}, [makeNotebook(true)], makeActions());

        expect(menuInstances).toHaveLength(2);
        for (const inst of menuInstances) {
            assertCleanSeparators(inst.entries);
            expect(inst.entries[inst.entries.length - 1].label).toBe("properties");
        }
    });
});
