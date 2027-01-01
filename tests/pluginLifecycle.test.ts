// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {fetchSyncPost, openTab} from "siyuan";
import DocsExplorerPlugin from "../src/index";
import en from "../src/i18n/en.json";
import {SETTINGS_STORAGE_KEY} from "../src/state/settings";
import {mockDialogs, mockSettings, resetAllSiyuanMocks} from "./mocks/siyuan";

async function flushAsync(ms = 20): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, ms));
}

function createLoadedPlugin(): {
    plugin: DocsExplorerPlugin;
    disk: Map<string, unknown>;
} {
    const disk = new Map<string, unknown>();
    const plugin = new DocsExplorerPlugin({} as never);
    plugin.i18n = {...en};
    plugin.data = {};
    plugin.loadData = vi.fn(async (key: string) => disk.get(key) ?? null);
    plugin.saveData = vi.fn(async (key: string, value: unknown) => {
        disk.set(key, value);
        return {code: 0, msg: "", data: null};
    });
    return {plugin, disk};
}

describe("DocsExplorerPlugin lifecycle & host integration", () => {
    beforeEach(() => {
        document.body.innerHTML = "";
        resetAllSiyuanMocks();
        vi.mocked(fetchSyncPost).mockImplementation(async (endpoint: string) => {
            if (endpoint === "/api/notebook/lsNotebooks") {
                return {
                    code: 0,
                    msg: "",
                    data: {
                        notebooks: [
                            {id: "nb-1", name: "Notes", icon: "1f4d6", closed: false, sort: 0, sortMode: 0},
                        ],
                    },
                };
            }
            if (endpoint === "/api/bookmark/getBookmark") {
                return {code: 0, msg: "", data: []};
            }
            if (endpoint === "/api/query/sql") {
                return {code: 0, msg: "", data: []};
            }
            return {code: 0, msg: "", data: null};
        });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("registers tab, topBar, commands, and ws-main synchronously on onload and mounts tab view cleanly", async () => {
        const {plugin} = createLoadedPlugin();
        await plugin.onload();

        expect(plugin.addTab).toHaveBeenCalledTimes(1);
        expect(plugin.addTopBar).toHaveBeenCalledTimes(1);
        expect(plugin.addCommand).toHaveBeenCalledTimes(4);
        expect(plugin.eventBus.on).toHaveBeenCalledWith("ws-main", expect.any(Function));

        const tabConfig = vi.mocked(plugin.addTab).mock.calls[0][0] as unknown as {
            type: string;
            init: (custom: {element: HTMLElement; data?: unknown; tab?: {updateTitle?: (title: string) => void}}) => void;
            destroy?: () => void;
        };
        expect(tabConfig.type).toBe("docs-explorer-tab");

        const hostEl = document.createElement("div");
        document.body.appendChild(hostEl);
        const updateTitle = vi.fn();
        tabConfig.init({
            element: hostEl,
            data: {location: {kind: "workspace"}},
            tab: {updateTitle},
        });

        await flushAsync(40);
        expect(hostEl.querySelector(".de-shell")).not.toBeNull();
        expect(updateTitle).toHaveBeenCalled();

        // Trigger topBar callback in default tab mode
        const topBarCfg = vi.mocked(plugin.addTopBar).mock.calls[0][0] as unknown as {callback: (ev: MouseEvent) => void};
        topBarCfg.callback(new MouseEvent("click"));
        expect(openTab).toHaveBeenCalledWith(
            expect.objectContaining({
                custom: expect.objectContaining({id: "docs-explorer-siyuandocs-explorer-tab"}),
            }),
        );

        await plugin.onunload();
        expect(plugin.eventBus.off).toHaveBeenCalledWith("ws-main", expect.any(Function));
        expect(hostEl.querySelector(".de-shell")).toBeNull();
    });

    it("opens floating dialog with toolbar clearance on maximize, handles ws-main debouncing, and preserves data on uninstall", async () => {
        const {plugin, disk} = createLoadedPlugin();
        disk.set(SETTINGS_STORAGE_KEY, {defaultContainer: "dialog"});

        const toolbar = document.createElement("div");
        toolbar.id = "toolbar";
        toolbar.getBoundingClientRect = () =>
            ({top: 0, left: 0, right: 1280, bottom: 38, width: 1280, height: 38}) as DOMRect;
        document.body.appendChild(toolbar);

        await plugin.onload();

        // TopBar opens dialog when defaultContainer === "dialog"
        const topBarCfg = vi.mocked(plugin.addTopBar).mock.calls[0][0] as unknown as {callback: (ev: MouseEvent) => void};
        topBarCfg.callback(new MouseEvent("click"));
        await flushAsync(40);

        expect(mockDialogs).toHaveLength(1);
        const dialogRoot = mockDialogs[0].element;
        const dialogContainer = dialogRoot.querySelector<HTMLElement>(".de-dialog-container")!;
        expect(dialogContainer).not.toBeNull();
        expect(dialogRoot.querySelector(".de-shell")).not.toBeNull();

        // Toggle maximize via window titlebar control button
        const maxBtn = dialogRoot.querySelectorAll<HTMLButtonElement>(".de-tabbar__win-btn")[0];
        expect(maxBtn).toBeDefined();
        maxBtn.click();
        expect(dialogContainer.classList.contains("de-dialog--maximized")).toBe(true);
        expect(dialogContainer.style.getPropertyValue("--de-maximized-top")).toBe("38px");

        // ws-main listener ignores unrelated cmds and debounces filetree cmds
        const wsHandler = vi.mocked(plugin.eventBus.on).mock.calls[0][1] as (ev: {detail?: {cmd?: string}}) => void;
        vi.mocked(fetchSyncPost).mockClear();
        wsHandler({detail: {cmd: "unrelatedCommand"}});
        await flushAsync(50);
        expect(fetchSyncPost).not.toHaveBeenCalled();

        wsHandler({detail: {cmd: "rename"}});
        wsHandler({detail: {cmd: "removeDoc"}});
        wsHandler({detail: {cmd: "create"}});
        await flushAsync(420);
        const lsCalls = vi.mocked(fetchSyncPost).mock.calls.filter(([ep]) => ep === "/api/notebook/lsNotebooks");
        expect(lsCalls).toHaveLength(1);

        // openSetting mounts SettingsPanel inside Setting dialog
        plugin.openSetting();
        expect(mockSettings).toHaveLength(1);
        expect(mockSettings[0].dialog?.element.querySelector(".siyuan-settings-panel")).not.toBeNull();
        expect(mockSettings[0].dialog?.element.querySelectorAll("[data-psp-tab]").length).toBe(5);

        // uninstall preserves user settings on disk
        await plugin.onunload();
        const saveCallsBeforeUninstall = vi.mocked(plugin.saveData).mock.calls.length;
        await plugin.uninstall();
        expect(vi.mocked(plugin.saveData).mock.calls.length).toBe(saveCallsBeforeUninstall);
        expect(disk.has(SETTINGS_STORAGE_KEY)).toBe(true);
    });
});
