import {describe, expect, it, vi} from "vitest";
import {
    SESSION_STORAGE_KEY,
    SessionStore,
    normalizeSessionState,
    type SessionHost,
} from "../src/state/sessionState";
import type {ExplorerSessionState} from "../src/types";

describe("normalizeSessionState", () => {
    it("returns null for empty or invalid payloads", () => {
        expect(normalizeSessionState(null)).toBeNull();
        expect(normalizeSessionState("")).toBeNull();
        expect(normalizeSessionState({tabs: []})).toBeNull();
    });

    it("clamps out-of-range indices, strips invalid locations, and preserves expanded nodes", () => {
        const history = Array.from({length: 35}, (_, i) => ({
            kind: "notebook" as const,
            notebookId: `nb-${i}`,
            notebookName: `NB ${i}`,
        }));

        const normalized = normalizeSessionState({
            tabs: [
                {
                    location: {kind: "doc", notebookId: "nb-34", docId: "d1", docPath: "/d1.sy", docName: "Doc 1", hPath: "/Doc 1"},
                    history: [
                        {kind: "broken"},
                        ...history,
                    ],
                    historyIndex: 99,
                    viewMode: "large-icons",
                    compactMode: true,
                    sortField: "mtime",
                    sortOrder: "desc",
                    groupBy: "kind",
                    searchQuery: "abc",
                    searchRecursive: false,
                },
                {
                    location: {kind: "unknown"},
                    history: [],
                    historyIndex: -2,
                    viewMode: "bad-mode",
                },
            ],
            activeTabIndex: 10,
            showDetailsPane: false,
            workspaceExpanded: false,
            expandedNotebookIds: ["nb1", "nb1", "", 123],
            expandedDocNodes: [
                {id: "d1", notebookId: "nb1", notebookName: "NB", path: "/d1.sy"},
                {id: "d1", notebookId: "nb1", notebookName: "NB", path: "/d1.sy"},
                {id: "", notebookId: "nb1", path: "/bad.sy"},
            ],
            homeCollapsedSections: ["recent", "recent"],
            dialogMaximized: true,
            nativeWindowBounds: {x: 120.4, y: 80.6, width: 320, height: 9999, maximized: true},
        });

        expect(normalized).not.toBeNull();
        expect(normalized!.tabs).toHaveLength(2);
        expect(normalized!.activeTabIndex).toBe(1);
        expect(normalized!.tabs[0].history).toHaveLength(30);
        expect(normalized!.tabs[0].historyIndex).toBe(29);
        expect(normalized!.tabs[0].viewMode).toBe("large-icons");
        expect(normalized!.tabs[0].compactMode).toBe(true);
        expect(normalized!.tabs[1].location).toEqual({kind: "home"});
        expect(normalized!.tabs[1].viewMode).toBe("details");
        expect(normalized!.showDetailsPane).toBe(false);
        expect(normalized!.workspaceExpanded).toBe(false);
        expect(normalized!.expandedNotebookIds).toEqual(["nb1"]);
        expect(normalized!.expandedDocNodes).toEqual([
            {id: "d1", notebookId: "nb1", notebookName: "NB", path: "/d1.sy"},
        ]);
        expect(normalized!.homeCollapsedSections).toEqual(["recent"]);
        expect(normalized!.dialogMaximized).toBe(true);
        expect(normalized!.nativeWindowBounds).toEqual({
            x: 120,
            y: 81,
            width: 680,
            height: 4320,
            maximized: true,
        });
    });
});

describe("SessionStore", () => {
    it("loads, schedules debounced saves, and flushes cleanly", async () => {
        const disk = new Map<string, unknown>();
        const saveSpy = vi.fn(async (key: string, value: unknown) => {
            disk.set(key, value);
            return {code: 0};
        });
        const host: SessionHost = {
            data: {},
            async loadData(key) {
                return disk.get(key) ?? "";
            },
            saveData: saveSpy,
        };

        const store = new SessionStore(host);
        expect(await store.load()).toBeNull();

        const sampleState: ExplorerSessionState = {
            tabs: [
                {
                    location: {kind: "workspace"},
                    history: [{kind: "home"}, {kind: "workspace"}],
                    historyIndex: 1,
                    viewMode: "tiles",
                    compactMode: false,
                    sortField: "name",
                    sortOrder: "asc",
                    groupBy: "none",
                    searchQuery: "",
                    searchRecursive: true,
                },
            ],
            activeTabIndex: 0,
            showDetailsPane: true,
            workspaceExpanded: true,
            expandedNotebookIds: ["nb1"],
            expandedDocNodes: [],
            homeCollapsedSections: [],
            dialogMaximized: false,
        };

        store.scheduleSave(sampleState);
        expect(store.get()?.tabs[0].viewMode).toBe("tiles");
        await store.flush();

        expect(saveSpy).toHaveBeenCalledTimes(1);
        expect(disk.has(SESSION_STORAGE_KEY)).toBe(true);

        const reloaded = await store.load();
        expect(reloaded?.tabs[0].location).toEqual({kind: "workspace"});
        expect(reloaded?.expandedNotebookIds).toEqual(["nb1"]);

        await store.clear();
        expect(store.get()).toBeNull();
        expect(await store.load()).toBeNull();
    });

    it("normalizes search and incomplete doc locations and cancels pending debounced saves on clear", async () => {
        const normalized = normalizeSessionState({
            tabs: [
                {
                    location: {
                        kind: "search",
                        query: "alpha",
                        scope: {kind: "doc", notebookId: "nb1", docId: "d1", docPath: "/d1.sy"},
                    },
                    searchQuery: "",
                    searchRecursive: true,
                    viewMode: "tiles",
                    sortField: "ctime",
                    sortOrder: "asc",
                    groupBy: "mtime",
                },
                {
                    location: {kind: "search", query: "   ", scope: {kind: "doc", notebookId: "nb1", docId: "missing-path"}},
                },
                {
                    location: {kind: "notebook"},
                },
                null,
            ],
            activeTabIndex: 99,
            expandedDocNodes: [
                {id: "a", notebookId: "nb1", notebookName: "NB", path: "/a.sy"},
                {id: "a", notebookId: "nb1", notebookName: "NB", path: "/a.sy"},
                {id: "", notebookId: "nb1", path: "/bad.sy"},
                {id: "b", notebookId: "nb1", path: "/a/b.sy"},
            ],
            workspaceExpanded: false,
            homeCollapsedSections: ["recent", "recent", 123],
        });

        expect(normalized).not.toBeNull();
        expect(normalized!.tabs).toHaveLength(3);
        expect(normalized!.activeTabIndex).toBe(2);
        expect(normalized!.tabs[1].location).toEqual({
            kind: "search",
            query: "   ",
            recursive: true,
            scope: {kind: "home"},
        });
        expect(normalized!.tabs[2].location).toEqual({kind: "home"});
        expect(normalized!.tabs[0].location).toEqual({
            kind: "search",
            query: "alpha",
            recursive: true,
            scope: {
                kind: "doc",
                notebookId: "nb1",
                notebookName: "",
                docId: "d1",
                docPath: "/d1.sy",
                docName: "d1",
                hPath: "",
            },
        });
        expect(normalized!.expandedDocNodes).toEqual([
            {id: "a", notebookId: "nb1", notebookName: "NB", path: "/a.sy"},
            {id: "b", notebookId: "nb1", notebookName: "", path: "/a/b.sy"},
        ]);
        expect(normalized!.workspaceExpanded).toBe(false);
        expect(normalized!.homeCollapsedSections).toEqual(["recent"]);

        vi.useFakeTimers();
        try {
            const disk = new Map<string, unknown>();
            const saveSpy = vi.fn(async (key: string, content: unknown) => {
                disk.set(key, content);
                return {code: 0};
            });
            const store = new SessionStore({
                data: {},
                async loadData(key) {
                    return disk.get(key) ?? null;
                },
                saveData: saveSpy,
            });
            const sample: ExplorerSessionState = {
                tabs: [{
                    location: {kind: "home"},
                    history: [{kind: "home"}],
                    historyIndex: 0,
                    searchQuery: "",
                    searchRecursive: false,
                    viewMode: "details",
                    compactMode: false,
                    sortField: "sort",
                    sortOrder: "asc",
                    groupBy: "none",
                }],
                activeTabIndex: 0,
                showDetailsPane: false,
                workspaceExpanded: true,
                expandedNotebookIds: [],
                expandedDocNodes: [],
                homeCollapsedSections: [],
                dialogMaximized: false,
            };

            store.scheduleSave(sample);
            store.scheduleSave({...sample, activeTabIndex: 0, showDetailsPane: true});
            await vi.advanceTimersByTimeAsync(150);
            expect(saveSpy).not.toHaveBeenCalled();

            await store.clear();
            await vi.advanceTimersByTimeAsync(500);
            expect(saveSpy).toHaveBeenCalledTimes(1);
            expect(saveSpy).toHaveBeenCalledWith(SESSION_STORAGE_KEY, {});
        } finally {
            vi.useRealTimers();
        }
    });

    it("remaps historyIndex when invalid history entries precede it and normalizes paths/.sy", () => {
        const normalized = normalizeSessionState({
            tabs: [{
                location: {kind: "workspace"},
                history: [
                    {kind: "notebook"}, // invalid -> dropped
                    {kind: "home"},
                    {kind: "doc", notebookId: "nb1", docId: "d1", docPath: "d1.sy", docName: "Note.sy"},
                ],
                historyIndex: 2,
            }],
            activeTabIndex: 0,
        });
        expect(normalized).not.toBeNull();
        expect(normalized!.tabs[0].historyIndex).toBe(1);
        expect(normalized!.tabs[0].location).toMatchObject({
            kind: "doc",
            docPath: "/d1.sy",
            docName: "Note",
        });
    });
});
