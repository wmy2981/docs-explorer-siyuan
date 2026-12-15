import {describe, expect, it, vi} from "vitest";
import {
    DEFAULT_DOC_OPEN_MODES,
    DEFAULT_SETTINGS,
    SETTINGS_STORAGE_KEY,
    SettingsStore,
    normalizeDocOpenModes,
    normalizeSettings,
    resolveEffectiveDocOpenMode,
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

    it("rejects non-zero saveData code, stale disk read-back mismatch, and preserves state on empty reload", async () => {
        const disk = new Map<string, unknown>([
            [SETTINGS_STORAGE_KEY, {...DEFAULT_SETTINGS, defaultViewMode: "list"}],
        ]);
        const onSaveFailed = vi.fn();
        const host: SettingsHost = {
            data: {},
            async loadData(key) {
                return disk.get(key) ?? "";
            },
            async saveData() {
                return {code: 403, msg: "readonly"};
            },
            onSaveFailed,
        };
        const store = new SettingsStore(host);
        await store.load();
        expect(store.get().defaultViewMode).toBe("list");

        // saveData 返回非 0 code 时回滚并报错
        await expect(store.update({defaultViewMode: "tiles"})).rejects.toThrow("readonly");
        expect(store.get().defaultViewMode).toBe("list");

        // saveData 静默未写盘导致读回旧对象时，比对失败并回滚
        host.saveData = async () => ({code: 0});
        await expect(store.update({defaultViewMode: "tiles"})).rejects.toThrow(/mismatch/);
        expect(store.get().defaultViewMode).toBe("list");

        // onDataChanged 遇到瞬态空读取时保留内存态，不清空配置
        disk.delete(SETTINGS_STORAGE_KEY);
        const kept = await store.load({preserveOnEmpty: true});
        expect(kept.defaultViewMode).toBe("list");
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

    it("normalizes docOpenModes with defaults, whitelist fallback, and allows equal primary/secondary", async () => {
        // 旧配置缺少 docOpenModes 时回退完整默认值
        expect(normalizeSettings({}).docOpenModes).toEqual(DEFAULT_DOC_OPEN_MODES);

        // 非法结构与未知枚举值逐项回退
        expect(
            normalizeDocOpenModes({
                tab: {primary: "current-tab", secondary: "current-tab"},
                dialog: {primary: "invalid-mode", secondary: "split-bottom"},
                window: {primary: "preview", secondary: 123},
                extraMode: {primary: "new-tab", secondary: "new-tab"},
            }),
        ).toEqual({
            tab: {primary: "current-tab", secondary: "current-tab"},
            dialog: {primary: "new-tab", secondary: "split-bottom"},
            window: {primary: "preview", secondary: "new-tab"},
        });

        // 浏览器端降级辅助函数
        expect(resolveEffectiveDocOpenMode("new-window", false)).toBe("new-tab");
        expect(resolveEffectiveDocOpenMode("new-window", true)).toBe("new-window");
        expect(resolveEffectiveDocOpenMode("current-tab", false)).toBe("current-tab");
        expect(resolveEffectiveDocOpenMode("split-right", false)).toBe("split-right");

        // Store 持久化与 get() 深拷贝隔离
        const disk = new Map<string, unknown>();
        const host: SettingsHost = {
            data: {},
            async loadData(key) {
                return disk.get(key) ?? null;
            },
            async saveData(key, content) {
                disk.set(key, content);
                return {code: 0};
            },
        };
        const store = new SettingsStore(host);
        const updated = await store.update({
            docOpenModes: {
                tab: {primary: "current-tab", secondary: "preview"},
                dialog: {primary: "split-bottom", secondary: "split-bottom"},
                window: {primary: "new-window", secondary: "split-right"},
            },
        });
        expect(updated.docOpenModes.tab).toEqual({primary: "current-tab", secondary: "preview"});
        updated.docOpenModes.tab.primary = "new-tab";
        expect(store.get().docOpenModes.tab.primary).toBe("current-tab");
    });

    it("preserves current settings when preserveOnEmpty reload returns an empty object", async () => {
        let diskValue: unknown = {compactMode: true};
        const store = new SettingsStore({
            data: {},
            async loadData() {
                return diskValue;
            },
            async saveData(_key, content) {
                diskValue = content;
                return {code: 0};
            },
        });
        await store.load();
        expect(store.get().compactMode).toBe(true);

        diskValue = {};
        const reloaded = await store.load({preserveOnEmpty: true});
        expect(reloaded.compactMode).toBe(true);
    });
});
