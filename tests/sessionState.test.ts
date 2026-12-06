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
});
