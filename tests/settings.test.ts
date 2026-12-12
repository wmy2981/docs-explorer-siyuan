import {describe, expect, it, vi} from "vitest";
import {
    DEFAULT_SETTINGS,
    SETTINGS_STORAGE_KEY,
    SettingsStore,
    normalizeSettings,
    type SettingsHost,
} from "../src/state/settings";

describe("normalizeSettings", () => {
    it("falls back invalid enums and out-of-range numbers and strips deprecated keys", () => {
        const normalized = normalizeSettings({
            defaultContainer: "invalid-container",
            topBarPosition: "bottom",
            defaultStartLocation: "anywhere",
            rememberSession: "yes",
            defaultSearchRecursive: 1,
            showNavPane: "no",
            showStatusBar: null,
            showRowQuickActions: 0,
            defaultViewMode: "unknown-view",
            defaultSortField: "bad-field",
            defaultSortOrder: "sideways",
            defaultGroupBy: "color",
            navPaneWidth: 50,
            detailsPaneWidth: 9999,
            recentLimit: 500,
            legacyFieldShouldBeDropped: true,
            pinnedItems: [
                {kind: "doc", id: "d1", notebookId: "nb1", name: "Doc 1", path: "/d1.sy", hPath: "/Doc 1"},
                {kind: "doc", id: "d1", notebookId: "nb1", name: "Dup Doc 1"},
                {kind: "invalid", id: "x", notebookId: "nb1"},
            ],
        });

        expect(normalized.defaultContainer).toBe(DEFAULT_SETTINGS.defaultContainer);
        expect(normalized.topBarPosition).toBe("left");
        expect(normalized.defaultStartLocation).toBe("home");
        expect(normalized.rememberSession).toBe(true);
        expect(normalized.defaultSearchRecursive).toBe(true);
        expect(normalized.showNavPane).toBe(true);
        expect(normalized.showStatusBar).toBe(true);
        expect(normalized.showRowQuickActions).toBe(true);
        expect(normalized.defaultViewMode).toBe(DEFAULT_SETTINGS.defaultViewMode);
        expect(normalized.defaultSortField).toBe(DEFAULT_SETTINGS.defaultSortField);
        expect(normalized.defaultSortOrder).toBe(DEFAULT_SETTINGS.defaultSortOrder);
        expect(normalized.defaultGroupBy).toBe(DEFAULT_SETTINGS.defaultGroupBy);
        expect(normalized.navPaneWidth).toBe(160);
        expect(normalized.detailsPaneWidth).toBe(560);
        expect(normalized.recentLimit).toBe(100);
        expect((normalized as unknown as Record<string, unknown>).legacyFieldShouldBeDropped).toBeUndefined();
        expect(normalized.pinnedItems).toHaveLength(1);
        expect(normalized.pinnedItems[0].id).toBe("d1");
    });

    it("preserves valid extended settings overrides", () => {
        const normalized = normalizeSettings({
            defaultContainer: "window",
            topBarPosition: "right",
            defaultStartLocation: "workspace",
            rememberSession: false,
            defaultSearchRecursive: false,
            showNavPane: false,
            showStatusBar: false,
            showRowQuickActions: false,
            defaultSortField: "mtime",
            defaultSortOrder: "desc",
            defaultGroupBy: "kind",
        });

        expect(normalized.defaultContainer).toBe("window");
        expect(normalized.topBarPosition).toBe("right");
        expect(normalized.defaultStartLocation).toBe("workspace");
        expect(normalized.rememberSession).toBe(false);
        expect(normalized.defaultSearchRecursive).toBe(false);
        expect(normalized.showNavPane).toBe(false);
        expect(normalized.showStatusBar).toBe(false);
        expect(normalized.showRowQuickActions).toBe(false);
        expect(normalized.defaultSortField).toBe("mtime");
        expect(normalized.defaultSortOrder).toBe("desc");
        expect(normalized.defaultGroupBy).toBe("kind");
    });
});

describe("SettingsStore", () => {
    it("verifies disk write via loadData read-back", async () => {
        const disk = new Map<string, unknown>();
        const host: SettingsHost = {
            data: {},
            async loadData(key) {
                return disk.get(key) ?? "";
            },
            async saveData(key, value) {
                disk.set(key, value);
                host.data[key] = value;
                return {code: 0};
            },
        };

        const store = new SettingsStore(host);
        const updated = await store.update({defaultViewMode: "large-icons", navPaneWidth: 280});
        expect(updated.defaultViewMode).toBe("large-icons");
        expect(updated.navPaneWidth).toBe(280);
        expect(disk.has(SETTINGS_STORAGE_KEY)).toBe(true);
    });

    it("rolls back memory state and notifies when read-back verification fails", async () => {
        const onSaveFailed = vi.fn();
        const host: SettingsHost = {
            data: {},
            async loadData() {
                // 模拟写入并未真正落盘（读回为空字符串）
                return "";
            },
            async saveData() {
                return {code: 0};
            },
            onSaveFailed,
        };

        const store = new SettingsStore(host);
        await expect(store.update({defaultViewMode: "tiles"})).rejects.toThrow(/verification failed/);
        expect(onSaveFailed).toHaveBeenCalledTimes(1);
        expect(store.get().defaultViewMode).toBe(DEFAULT_SETTINGS.defaultViewMode);
    });

    it("preserves valid configuration fields, deduplicates pinned items, and serializes concurrent updates", async () => {
        const normalized = normalizeSettings({
            defaultContainer: "dialog",
            topBarPosition: "right",
            defaultStartLocation: "home",
            rememberSession: false,
            defaultSearchRecursive: true,
            showTabBar: false,
            showNavPane: false,
            showDetailsPane: true,
            showStatusBar: false,
            showRowQuickActions: false,
            doubleClickMode: "open-doc",
            closeDialogOnOpen: false,
            defaultViewMode: "list",
            compactMode: true,
            defaultSortField: "ctime",
            defaultSortOrder: "asc",
            defaultGroupBy: "kind",
            foldersFirst: false,
            showHiddenDocs: true,
            navPaneWidth: 320,
            detailsPaneWidth: 400,
            recentLimit: 50,
            pinnedItems: [
                null,
                {id: "", kind: "doc", notebookId: "nb1", title: "Empty"},
                {id: "d1", kind: "doc", notebookId: "nb1", path: "/d1.sy", hPath: "/D1", title: "D1"},
                {id: "d1", kind: "doc", notebookId: "nb1", path: "/d1.sy", hPath: "/D1", title: "Dup"},
                {id: "nb1", kind: "notebook", notebookId: "nb1", title: "Box"},
            ],
        });
        expect(normalized).toMatchObject({
            defaultContainer: "dialog",
            topBarPosition: "right",
            defaultStartLocation: "home",
            rememberSession: false,
            defaultSearchRecursive: true,
            showTabBar: false,
            showNavPane: false,
            showDetailsPane: true,
            showStatusBar: false,
            showRowQuickActions: false,
            doubleClickMode: "open-doc",
            closeDialogOnOpen: false,
            defaultViewMode: "list",
            compactMode: true,
            defaultSortField: "ctime",
            defaultSortOrder: "asc",
            defaultGroupBy: "kind",
            foldersFirst: false,
            showHiddenDocs: true,
            navPaneWidth: 320,
            detailsPaneWidth: 400,
            recentLimit: 50,
        });
        expect(normalized.pinnedItems.map((i) => i.id)).toEqual(["d1", "nb1"]);

        const disk = new Map<string, unknown>();
        const host: SettingsHost = {
            data: {},
            async loadData(key) {
                return disk.get(key) ?? null;
            },
            async saveData(key, content) {
                await new Promise((resolve) => setTimeout(resolve, 10));
                disk.set(key, content);
                return {code: 0};
            },
        };
        const store = new SettingsStore(host);
        const [first, second] = await Promise.all([
            store.update({compactMode: true}),
            store.update({navPaneWidth: 360}),
        ]);
        expect(first.compactMode).toBe(true);
        expect(second.compactMode).toBe(true);
        expect(second.navPaneWidth).toBe(360);
    });

    it("normalizes and clamps detailColumnWidths and ignores unknown or invalid keys", () => {
        expect(normalizeSettings({detailColumnWidths: null}).detailColumnWidths).toEqual({});
        expect(normalizeSettings({detailColumnWidths: []}).detailColumnWidths).toEqual({});

        const normalized = normalizeSettings({
            detailColumnWidths: {
                name: 40,
                mtime: 999,
                type: 110,
                subFileCount: "bad",
                size: 72.6,
                unknownColumn: 300,
            },
        });
        expect(normalized.detailColumnWidths).toEqual({
            name: 120,
            mtime: 360,
            type: 110,
            size: 73,
        });
    });
});
