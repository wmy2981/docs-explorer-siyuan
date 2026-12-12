// @vitest-environment happy-dom
import {beforeEach, describe, expect, it, vi} from "vitest";
import {Plugin} from "siyuan";
import en from "../src/i18n/en.json";
import {SettingsStore, type SettingsHost} from "../src/state/settings";
import {formatI18n, openExplorerSettingsDialog} from "../src/ui/settingsDialog";
import {mockSettings, resetAllSiyuanMocks} from "./mocks/siyuan";

async function flushMicrotasks(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
}

function createMemorySettingsStore(options?: {
    failSave?: boolean;
    onSaveFailed?: (err: Error) => void;
}): SettingsStore {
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
        onSaveFailed: options?.onSaveFailed,
    };
    return new SettingsStore(host);
}

describe("settingsDialog", () => {
    beforeEach(() => {
        document.body.innerHTML = "";
        resetAllSiyuanMocks();
    });

    it("formats i18n templates with variable substitution and safe empty fallbacks", () => {
        expect(formatI18n("Hello ${name}", {name: "Alice"})).toBe("Hello Alice");
        expect(formatI18n("Items: ${count}, extra=${missing}", {count: 0})).toBe("Items: 0, extra=");
        expect(formatI18n("Plain template")).toBe("Plain template");
    });

    it("persists select, checkbox, and clamped recentLimit updates and guards reset button while pending", async () => {
        const store = createMemorySettingsStore();
        await store.load();
        const onChanged = vi.fn();

        let resolveReset!: () => void;
        const onResetSession = vi.fn(
            () =>
                new Promise<void>((resolve) => {
                    resolveReset = resolve;
                }),
        );

        const plugin = new (class extends Plugin {})({} as never);
        openExplorerSettingsDialog({
            plugin,
            store,
            i18n: en,
            onChanged,
            onResetSession,
        });

        expect(mockSettings).toHaveLength(1);
        const setting = mockSettings[0];
        expect(setting.open).toHaveBeenCalledWith(plugin.displayName);
        expect(setting.items).toHaveLength(21);

        const containerSelect = setting.items.find((i) => i.title === en.settingDefaultContainerTitle)
            ?.actionElement as HTMLSelectElement;
        expect(containerSelect).toBeInstanceOf(HTMLSelectElement);
        containerSelect.value = "dialog";
        containerSelect.dispatchEvent(new Event("change"));
        await flushMicrotasks();
        expect(store.get().defaultContainer).toBe("dialog");
        expect(onChanged).toHaveBeenLastCalledWith(expect.objectContaining({defaultContainer: "dialog"}));

        const compactToggle = setting.items.find((i) => i.title === en.settingCompactModeTitle)
            ?.actionElement as HTMLInputElement;
        expect(compactToggle).toBeInstanceOf(HTMLInputElement);
        compactToggle.checked = true;
        compactToggle.dispatchEvent(new Event("change"));
        await flushMicrotasks();
        expect(store.get().compactMode).toBe(true);

        const recentInput = setting.items.find((i) => i.title === en.settingRecentLimitTitle)
            ?.actionElement as HTMLInputElement;
        expect(recentInput).toBeInstanceOf(HTMLInputElement);
        recentInput.value = "500";
        recentInput.dispatchEvent(new Event("change"));
        await flushMicrotasks();
        expect(store.get().recentLimit).toBe(100);
        expect(recentInput.value).toBe("100");

        recentInput.value = "2";
        recentInput.dispatchEvent(new Event("change"));
        await flushMicrotasks();
        expect(store.get().recentLimit).toBe(8);
        expect(recentInput.value).toBe("8");

        const resetBtn = setting.items.find((i) => i.title === en.settingResetSessionTitle)
            ?.actionElement as HTMLButtonElement;
        expect(resetBtn).toBeInstanceOf(HTMLButtonElement);
        resetBtn.click();
        expect(resetBtn.disabled).toBe(true);
        // Second click while pending must be ignored
        resetBtn.click();
        expect(onResetSession).toHaveBeenCalledTimes(1);

        resolveReset();
        await flushMicrotasks();
        expect(resetBtn.disabled).toBe(false);
        expect(onResetSession).toHaveBeenCalledTimes(1);
    });

    it("rolls back store state and calls onChanged and onSaveFailed when persistence fails", async () => {
        const onSaveFailed = vi.fn();
        const store = createMemorySettingsStore({failSave: true, onSaveFailed});
        const onChanged = vi.fn();

        openExplorerSettingsDialog({
            plugin: new (class extends Plugin {})({} as never),
            store,
            i18n: en,
            onChanged,
        });

        const setting = mockSettings[0];
        expect(setting.items).toHaveLength(20);

        const containerSelect = setting.items.find((i) => i.title === en.settingDefaultContainerTitle)
            ?.actionElement as HTMLSelectElement;
        const previousContainer = store.get().defaultContainer;
        containerSelect.value = "dialog";
        containerSelect.dispatchEvent(new Event("change"));
        await flushMicrotasks();

        expect(store.get().defaultContainer).toBe(previousContainer);
        expect(onSaveFailed).toHaveBeenCalledTimes(1);
        expect(onChanged).toHaveBeenLastCalledWith(expect.objectContaining({defaultContainer: previousContainer}));

        const showHiddenToggle = setting.items.find((i) => i.title === en.settingShowHiddenTitle)
            ?.actionElement as HTMLInputElement;
        const previousHidden = store.get().showHiddenDocs;
        showHiddenToggle.checked = !previousHidden;
        showHiddenToggle.dispatchEvent(new Event("change"));
        await flushMicrotasks();

        expect(store.get().showHiddenDocs).toBe(previousHidden);
    });

    it("shows the independent window option only when supported or already selected", async () => {
        const store = createMemorySettingsStore();
        await store.load();
        const plugin = new (class extends Plugin {})({} as never);

        openExplorerSettingsDialog({
            plugin,
            store,
            i18n: en,
            onChanged: vi.fn(),
            nativeWindowSupported: false,
        });
        const hiddenSelect = mockSettings[0].items.find((i) => i.title === en.settingDefaultContainerTitle)
            ?.actionElement as HTMLSelectElement;
        expect(Array.from(hiddenSelect.options).map((o) => o.value)).toEqual(["tab", "dialog"]);

        openExplorerSettingsDialog({
            plugin,
            store,
            i18n: en,
            onChanged: vi.fn(),
            nativeWindowSupported: true,
        });
        const fullSelect = mockSettings[1].items.find((i) => i.title === en.settingDefaultContainerTitle)
            ?.actionElement as HTMLSelectElement;
        expect(Array.from(fullSelect.options).map((o) => o.value)).toEqual(["tab", "dialog", "window"]);
        fullSelect.value = "window";
        fullSelect.dispatchEvent(new Event("change"));
        await flushMicrotasks();
        expect(store.get().defaultContainer).toBe("window");
    });
});
