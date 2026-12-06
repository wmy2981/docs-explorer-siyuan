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
});
