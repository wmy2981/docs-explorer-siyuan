// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {Plugin, confirm} from "siyuan";
import en from "../src/i18n/en.json";
import zhCN from "../src/i18n/zh-CN.json";
import {
    DEFAULT_DOC_OPEN_MODES,
    SETTINGS_STORAGE_KEY,
    SettingsStore,
    type SettingsHost,
} from "../src/state/settings";
import {
    createExplorerSettingsPanel,
    formatI18n,
    type SettingsPanelHandle,
} from "../src/ui/settingsDialog";
import {mockDialogs, mockSettings, resetAllSiyuanMocks} from "./mocks/siyuan";

async function flushMicrotasks(ms = 20): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, ms));
}

function createMemorySettingsStore(options?: {
    failSave?: boolean;
    onSaveFailed?: (err: Error) => void;
}): {store: SettingsStore; disk: Map<string, unknown>} {
    const disk = new Map<string, unknown>();
    const host: SettingsHost = {
        data: {},
        async loadData(key) {
            return disk.get(key) ?? null;
        },
        async saveData(key, content) {
            if (options?.failSave) {
                throw new Error("disk write denied");
            }
            disk.set(key, content);
            return {code: 0};
        },
        async removeData(key) {
            disk.delete(key);
            return {code: 0};
        },
        onSaveFailed: options?.onSaveFailed,
    };
    return {store: new SettingsStore(host), disk};
}

function createTestPlugin(locale: Record<string, string> = en): Plugin {
    const plugin = new (class extends Plugin {})({} as never);
    const auxDisk = new Map<string, unknown>();
    plugin.i18n = {...locale};
    plugin.loadData = vi.fn(async (key: string) => auxDisk.get(key) ?? null);
    plugin.saveData = vi.fn(async (key: string, value: unknown) => {
        auxDisk.set(key, value);
        return {code: 0, msg: "", data: null};
    });
    plugin.removeData = vi.fn(async (key: string) => {
        auxDisk.delete(key);
        return {code: 0, msg: "", data: null};
    });
    return plugin;
}

describe("settingsDialog (SettingsPanel integration)", () => {
    const handles: SettingsPanelHandle[] = [];

    beforeEach(() => {
        document.body.innerHTML = "";
        resetAllSiyuanMocks();
    });

    afterEach(() => {
        while (handles.length > 0) {
            handles.pop()?.dispose();
        }
    });

    it("formats i18n templates with variable substitution and safe empty fallbacks", () => {
        expect(formatI18n("Hello ${name}", {name: "Alice"})).toBe("Hello Alice");
        expect(formatI18n("Items: ${count}, extra=${missing}", {count: 0})).toBe("Items: 0, extra=");
        expect(formatI18n("Plain template")).toBe("Plain template");
    });

    it("renders 5 categorized tabs, persists select/switch/number updates, and runs reset session action", async () => {
        const {store} = createMemorySettingsStore();
        await store.load();
        const onChanged = vi.fn();

        let resolveReset!: () => void;
        const onResetSession = vi.fn(
            () =>
                new Promise<void>((resolve) => {
                    resolveReset = resolve;
                }),
        );

        const plugin = createTestPlugin(en);
        const handle = createExplorerSettingsPanel({
            plugin,
            store,
            i18n: en,
            onChanged,
            onResetSession,
            nativeWindowSupported: true,
            openWindowSupported: true,
        });
        handles.push(handle);
        handle.open();

        expect(mockSettings).toHaveLength(1);
        const dialogEl = mockSettings[0].dialog!.element;
        const panelRoot = dialogEl.querySelector(".siyuan-settings-panel");
        expect(panelRoot?.classList.contains("siyuan-settings-panel--no-select")).toBe(true);
        const tabButtons = dialogEl.querySelectorAll<HTMLElement>("[data-psp-tab]");
        expect(tabButtons).toHaveLength(5);

        // Select update in general tab
        const containerSelect = dialogEl.querySelector<HTMLSelectElement>(
            '[data-psp-row="entry::defaultContainer"] select',
        )!;
        expect(containerSelect).toBeInstanceOf(HTMLSelectElement);
        containerSelect.value = "dialog";
        containerSelect.dispatchEvent(new Event("change", {bubbles: true}));
        await flushMicrotasks();
        expect(store.get().defaultContainer).toBe("dialog");
        expect(onChanged).toHaveBeenLastCalledWith(expect.objectContaining({defaultContainer: "dialog"}));

        // Switch update in view tab
        const compactToggle = dialogEl.querySelector<HTMLInputElement>(
            'input[data-psp-switch="view-appearance::compactMode"]',
        )!;
        expect(compactToggle).toBeInstanceOf(HTMLInputElement);
        compactToggle.checked = true;
        compactToggle.dispatchEvent(new Event("change", {bubbles: true}));
        await flushMicrotasks();
        expect(store.get().compactMode).toBe(true);

        // Number update (clamped to [8, 100])
        const recentInput = dialogEl.querySelector<HTMLInputElement>(
            'input[data-psp-number="view-appearance::recentLimit"]',
        )!;
        expect(recentInput).toBeInstanceOf(HTMLInputElement);
        recentInput.value = "500";
        recentInput.dispatchEvent(new Event("change", {bubbles: true}));
        await flushMicrotasks();
        expect(store.get().recentLimit).toBe(100);

        recentInput.value = "2";
        recentInput.dispatchEvent(new Event("change", {bubbles: true}));
        await flushMicrotasks();
        expect(store.get().recentLimit).toBe(8);

        // Reset session button guards concurrent clicks
        const resetBtn = dialogEl.querySelector<HTMLButtonElement>(
            'button[data-psp-button="session::resetSession"]',
        )!;
        expect(resetBtn).toBeInstanceOf(HTMLButtonElement);
        resetBtn.click();
        expect(resetBtn.disabled).toBe(true);
        resetBtn.click();
        expect(onResetSession).toHaveBeenCalledTimes(1);

        resolveReset();
        await flushMicrotasks();
        expect(resetBtn.disabled).toBe(false);
    });

    it("rolls back controls and store state when persistence fails", async () => {
        const {store} = createMemorySettingsStore({failSave: true});
        const onChanged = vi.fn();

        const handle = createExplorerSettingsPanel({
            plugin: createTestPlugin(en),
            store,
            i18n: en,
            onChanged,
        });
        handles.push(handle);
        handle.open();

        const dialogEl = mockSettings[0].dialog!.element;
        const containerSelect = dialogEl.querySelector<HTMLSelectElement>(
            '[data-psp-row="entry::defaultContainer"] select',
        )!;
        const previousContainer = store.get().defaultContainer;
        containerSelect.value = "dialog";
        containerSelect.dispatchEvent(new Event("change", {bubbles: true}));
        await flushMicrotasks();

        expect(store.get().defaultContainer).toBe(previousContainer);
        expect(containerSelect.value).toBe(previousContainer);
        expect(onChanged).not.toHaveBeenCalled();

        const showHiddenToggle = dialogEl.querySelector<HTMLInputElement>(
            'input[data-psp-switch="view-appearance::showHiddenDocs"]',
        )!;
        const previousHidden = store.get().showHiddenDocs;
        showHiddenToggle.checked = !previousHidden;
        showHiddenToggle.dispatchEvent(new Event("change", {bubbles: true}));
        await flushMicrotasks();

        expect(store.get().showHiddenDocs).toBe(previousHidden);
        expect(showHiddenToggle.checked).toBe(previousHidden);
    });

    it("shows the independent window option only when supported or already selected", async () => {
        const {store} = createMemorySettingsStore();
        await store.load();

        const browserHandle = createExplorerSettingsPanel({
            plugin: createTestPlugin(en),
            store,
            i18n: en,
            nativeWindowSupported: false,
        });
        handles.push(browserHandle);
        browserHandle.open();
        const hiddenSelect = mockSettings[0].dialog!.element.querySelector<HTMLSelectElement>(
            '[data-psp-row="entry::defaultContainer"] select',
        )!;
        expect(Array.from(hiddenSelect.options).map((o) => o.value)).toEqual(["tab", "dialog"]);
        browserHandle.close();

        const desktopHandle = createExplorerSettingsPanel({
            plugin: createTestPlugin(en),
            store,
            i18n: en,
            nativeWindowSupported: true,
        });
        handles.push(desktopHandle);
        desktopHandle.open();
        const fullSelect = mockSettings[1].dialog!.element.querySelector<HTMLSelectElement>(
            '[data-psp-row="entry::defaultContainer"] select',
        )!;
        expect(Array.from(fullSelect.options).map((o) => o.value)).toEqual(["tab", "dialog", "window"]);
        fullSelect.value = "window";
        fullSelect.dispatchEvent(new Event("change", {bubbles: true}));
        await flushMicrotasks();
        expect(store.get().defaultContainer).toBe("window");
    });

    it("renders custom document open modes cards matching legacy layout, supports reset, and preserves desktop new-window in browser", async () => {
        const {store} = createMemorySettingsStore();
        await store.load();
        const onChanged = vi.fn();

        const desktopHandle = createExplorerSettingsPanel({
            plugin: createTestPlugin(en),
            store,
            i18n: en,
            onChanged,
            openWindowSupported: true,
        });
        handles.push(desktopHandle);
        desktopHandle.open();

        const dialogEl = mockSettings[0].dialog!.element;
        expect(dialogEl.querySelectorAll(".de-open-modes-group")).toHaveLength(3);
        const tabPrimary = dialogEl.querySelector<HTMLSelectElement>(
            'select[data-container="tab"][data-slot="primary"]',
        )!;
        const tabSecondary = dialogEl.querySelector<HTMLSelectElement>(
            'select[data-container="tab"][data-slot="secondary"]',
        )!;
        expect(tabPrimary.value).toBe(DEFAULT_DOC_OPEN_MODES.tab.primary);
        expect(tabSecondary.value).toBe(DEFAULT_DOC_OPEN_MODES.tab.secondary);

        tabPrimary.value = "current-tab";
        tabPrimary.dispatchEvent(new Event("change", {bubbles: true}));
        await flushMicrotasks();
        expect(store.get().docOpenModes.tab.primary).toBe("current-tab");

        // Inline reset restores defaults
        const resetModesBtn = dialogEl.querySelector<HTMLButtonElement>(
            '.de-open-modes-panel button[data-action="reset"]',
        )!;
        resetModesBtn.click();
        await flushMicrotasks();
        expect(store.get().docOpenModes).toEqual(DEFAULT_DOC_OPEN_MODES);
        expect(tabPrimary.value).toBe(DEFAULT_DOC_OPEN_MODES.tab.primary);
        desktopHandle.close();

        // Browser mode shows fallback note & option label while preserving saved new-window value
        const browserHandle = createExplorerSettingsPanel({
            plugin: createTestPlugin(en),
            store,
            i18n: en,
            openWindowSupported: false,
        });
        handles.push(browserHandle);
        browserHandle.open();

        const browserEl = mockSettings[1].dialog!.element;
        expect(browserEl.querySelector(".de-open-modes-panel__hint")?.textContent).toBe(
            en.settingOpenWindowUnsupportedHint,
        );
        const winPrimary = browserEl.querySelector<HTMLSelectElement>(
            'select[data-container="window"][data-slot="primary"]',
        )!;
        expect(winPrimary.value).toBe("new-window");
        const newWinOpt = Array.from(winPrimary.options).find((o) => o.value === "new-window")!;
        expect(newWinOpt.textContent).toContain(en.openInNewWindow);
        expect(store.get().docOpenModes.window.primary).toBe("new-window");
    });

    it("supports cross-language search, JSON import (including legacy flat format), and reset all settings while keeping pinned items", async () => {
        const {store, disk} = createMemorySettingsStore();
        await store.load();
        await store.update({
            pinnedItems: [
                {kind: "doc", id: "pin-1", notebookId: "nb1", notebookName: "NB", name: "Pin", path: "/pin-1.sy", hPath: "/Pin", icon: ""},
            ],
        });

        const handle = createExplorerSettingsPanel({
            plugin: createTestPlugin(en),
            store,
            i18n: en,
        });
        handles.push(handle);
        handle.open();

        const dialogEl = mockSettings[0].dialog!.element;

        // Cross-language search: type Chinese keyword under English UI
        const searchInput = dialogEl.querySelector<HTMLInputElement>("[data-psp-search]")!;
        expect(searchInput).toBeInstanceOf(HTMLInputElement);
        searchInput.value = zhCN.settingCompactModeTitle;
        searchInput.dispatchEvent(new Event("input", {bubbles: true}));
        await flushMicrotasks();
        expect(dialogEl.querySelector(".siyuan-settings-panel")?.classList.contains("siyuan-settings-panel--search")).toBe(true);
        searchInput.value = "";
        searchInput.dispatchEvent(new Event("input", {bubbles: true}));

        // Import legacy flat JSON via import dialog
        const importBtn = dialogEl.querySelector<HTMLButtonElement>(
            'button[data-psp-button="config-management::importSettings"]',
        )!;
        importBtn.click();
        const importDialog = mockDialogs[mockDialogs.length - 1];
        const textarea = importDialog.element.querySelector<HTMLTextAreaElement>(".de-settings-import__textarea")!;
        textarea.value = JSON.stringify({
            defaultContainer: "dialog",
            compactMode: true,
            recentLimit: 40,
        });
        importDialog.element.querySelector<HTMLButtonElement>('[data-action="confirm"]')!.click();
        await flushMicrotasks();

        expect(store.get().defaultContainer).toBe("dialog");
        expect(store.get().compactMode).toBe(true);
        expect(store.get().recentLimit).toBe(40);
        expect(disk.has(SETTINGS_STORAGE_KEY)).toBe(true);

        // Reset all settings via confirm dialog: clears user settings, keeps pinnedItems
        vi.mocked(confirm).mockImplementation((_title, _text, cb) => {
            cb?.({} as never);
        });
        const resetAllBtn = dialogEl.querySelector<HTMLButtonElement>(
            'button[data-psp-button="config-management::resetAllSettings"]',
        )!;
        resetAllBtn.click();
        await flushMicrotasks();

        expect(store.get().defaultContainer).toBe("tab");
        expect(store.get().compactMode).toBe(false);
        expect(store.get().pinnedItems.map((p) => p.id)).toEqual(["pin-1"]);
    });
});
