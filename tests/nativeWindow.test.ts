// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {expandDocTree, fetchSyncPost, openTab, openWindow, showMessage} from "siyuan";
import DocsExplorerPlugin from "../src/index";
import en from "../src/i18n/en.json";
import {SETTINGS_STORAGE_KEY} from "../src/state/settings";
import {
    BRIDGE_CHANNEL_NAME,
    ExplorerWindowBridge,
    NATIVE_TABBAR_HEIGHT,
    NATIVE_WINDOW_MIN_HEIGHT,
    NATIVE_WINDOW_MIN_WIDTH,
    NativeWindowManager,
    buildStandaloneWindowUrl,
    computeNativeWindowBounds,
    createStandaloneWindowController,
    isNativeElectronWindowSupported,
    normalizeHexColor,
    normalizeOverlaySymbolColor,
    parseStandaloneWindowParams,
    resolveThemeAppearance,
    type RemoteBrowserWindowLike,
} from "../src/utils/nativeWindow";
import {resetAllSiyuanMocks} from "./mocks/siyuan";

async function flushAsync(ms = 20): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, ms));
}

class FakeBrowserWindow implements RemoteBrowserWindowLike {
    public readonly options: Record<string, unknown>;
    public readonly listeners = new Map<string, Set<(...args: unknown[]) => void>>();
    public readonly webContentsListeners = new Map<string, Set<(...args: unknown[]) => void>>();
    public readonly webContents: {
        id: number;
        userAgent: string;
        session: {id: string};
        on: (event: string, fn: (...args: unknown[]) => void) => void;
        removeListener: (event: string, fn: (...args: unknown[]) => void) => void;
    };
    public loadedUrl = "";
    public destroyed = false;
    public minimized = false;
    public maximized = false;
    public alwaysOnTop = false;
    public bounds: {x: number; y: number; width: number; height: number};
    public overlayCalls: Array<{color?: string; symbolColor?: string; height?: number}> = [];

    public show = vi.fn();
    public hide = vi.fn();
    public focus = vi.fn();
    public restore = vi.fn(() => {
        this.minimized = false;
    });
    public minimize = vi.fn(() => {
        this.minimized = true;
    });
    public maximize = vi.fn(() => {
        this.maximized = true;
        this.emit("maximize");
    });
    public unmaximize = vi.fn(() => {
        this.maximized = false;
        this.emit("unmaximize");
    });
    public close = vi.fn(() => {
        this.emit("close");
        this.destroyed = true;
        this.emit("closed");
    });
    public destroy = vi.fn(() => {
        this.destroyed = true;
        this.emit("closed");
    });
    public loadURL = vi.fn((url: string) => {
        this.loadedUrl = url;
        return Promise.resolve();
    });
    public setAlwaysOnTop = vi.fn((flag: boolean) => {
        this.alwaysOnTop = flag;
    });
    public setTitleBarOverlay = vi.fn((opts: {color?: string; symbolColor?: string; height?: number}) => {
        this.overlayCalls.push(opts);
    });

    public constructor(options: Record<string, unknown>) {
        this.options = options;
        this.bounds = {
            x: typeof options.x === "number" ? options.x : 100,
            y: typeof options.y === "number" ? options.y : 100,
            width: typeof options.width === "number" ? options.width : 1120,
            height: typeof options.height === "number" ? options.height : 760,
        };
        this.webContents = {
            id: Math.floor(Math.random() * 10000),
            userAgent: "",
            session: {id: "default-session"},
            on: (event, fn) => {
                let set = this.webContentsListeners.get(event);
                if (!set) {
                    set = new Set();
                    this.webContentsListeners.set(event, set);
                }
                set.add(fn);
            },
            removeListener: (event, fn) => {
                this.webContentsListeners.get(event)?.delete(fn);
            },
        };
    }

    public isDestroyed = (): boolean => this.destroyed;
    public isMinimized = (): boolean => this.minimized;
    public isMaximized = (): boolean => this.maximized;
    public isFullScreen = (): boolean => false;
    public isAlwaysOnTop = (): boolean => this.alwaysOnTop;
    public getBounds = () => ({...this.bounds});

    public on(event: string, fn: (...args: unknown[]) => void): void {
        let set = this.listeners.get(event);
        if (!set) {
            set = new Set();
            this.listeners.set(event, set);
        }
        set.add(fn);
    }

    public once(event: string, fn: (...args: unknown[]) => void): void {
        const wrapped = (...args: unknown[]) => {
            this.removeListener(event, wrapped);
            fn(...args);
        };
        this.on(event, wrapped);
    }

    public removeListener(event: string, fn: (...args: unknown[]) => void): void {
        this.listeners.get(event)?.delete(fn);
    }

    public removeAllListeners(event?: string): void {
        if (event) {
            this.listeners.delete(event);
        } else {
            this.listeners.clear();
        }
    }

    public emit(event: string, ...args: unknown[]): void {
        for (const fn of [...(this.listeners.get(event) ?? [])]) {
            fn(...args);
        }
    }

    public emitWebContents(event: string, ...args: unknown[]): void {
        for (const fn of [...(this.webContentsListeners.get(event) ?? [])]) {
            fn(...args);
        }
    }
}

class MockBroadcastChannel {
    public static channels = new Map<string, Set<MockBroadcastChannel>>();
    public onmessage: ((ev: MessageEvent<unknown>) => void) | null = null;
    private readonly name: string;

    public constructor(name: string) {
        this.name = name;
        let peers = MockBroadcastChannel.channels.get(name);
        if (!peers) {
            peers = new Set();
            MockBroadcastChannel.channels.set(name, peers);
        }
        peers.add(this);
    }

    public postMessage(data: unknown): void {
        const peers = MockBroadcastChannel.channels.get(this.name);
        if (!peers) {
            return;
        }
        for (const peer of [...peers]) {
            if (peer !== this && peer.onmessage) {
                peer.onmessage({data} as MessageEvent<unknown>);
            }
        }
    }

    public close(): void {
        MockBroadcastChannel.channels.get(this.name)?.delete(this);
    }
}

function createElectronHostEnv(options?: {
    platform?: string;
    currentWin?: FakeBrowserWindow;
    displays?: Array<{workArea: {x: number; y: number; width: number; height: number}}>;
}) {
    const createdWindows: FakeBrowserWindow[] = [];
    const enableSpy = vi.fn();
    const openExternalSpy = vi.fn();
    const currentWin = options?.currentWin ?? new FakeBrowserWindow({x: 0, y: 0, width: 1440, height: 900});
    const displays = options?.displays ?? [{workArea: {x: 0, y: 0, width: 1920, height: 1040}}];

    class TrackedBrowserWindow extends FakeBrowserWindow {
        public constructor(opts: Record<string, unknown>) {
            super(opts);
            createdWindows.push(this);
        }
    }

    const remote = {
        BrowserWindow: TrackedBrowserWindow,
        process: {platform: options?.platform ?? "win32"},
        screen: {
            getAllDisplays: () => displays,
            getPrimaryDisplay: () => displays[0],
            getCursorScreenPoint: () => ({x: 200, y: 200}),
            getDisplayNearestPoint: () => displays[0],
        },
        shell: {openExternal: openExternalSpy},
        getCurrentWindow: () => currentWin,
        getCurrentWebContents: () => currentWin.webContents,
        require: (mod: string) => {
            if (mod === "@electron/remote/main") {
                return {enable: enableSpy};
            }
            return null;
        },
    };

    const req = (mod: string) => {
        if (mod === "@electron/remote") {
            return remote;
        }
        if (mod === "electron") {
            return {webFrame: {getZoomFactor: () => 1}};
        }
        throw new Error(`Unexpected module: ${mod}`);
    };

    return {remote, req, createdWindows, currentWin, enableSpy, openExternalSpy};
}

describe("nativeWindow pure helpers", () => {
    it("normalizes CSS colors and resolves theme appearance", () => {
        expect(normalizeHexColor("#abc", "#000000")).toBe("#aabbcc");
        expect(normalizeHexColor("#123456cc", "#000000")).toBe("#123456");
        expect(normalizeHexColor("rgb(15, 160, 255)", "#000000")).toBe("#0fa0ff");
        expect(normalizeHexColor("invalid", "#1e1e1e")).toBe("#1e1e1e");

        expect(normalizeOverlaySymbolColor("rgba(20, 30, 40, 0.5)", "#444444")).toBe("rgba(20, 30, 40, 0.5)");
        expect(normalizeOverlaySymbolColor("#fff", "#444444")).toBe("#ffffff");

        document.documentElement.setAttribute("data-theme-mode", "dark");
        const darkAppearance = resolveThemeAppearance(document);
        expect(darkAppearance.themeMode).toBe("dark");
        expect(darkAppearance.backgroundColor).toBe("#1e1e1e");
        document.documentElement.removeAttribute("data-theme-mode");
    });

    it("builds and parses standalone window URLs safely while preserving remote mode", () => {
        const url = buildStandaloneWindowUrl("http://127.0.0.1:6806/stage/build/desktop/?remote=1", {
            themeMode: "dark",
            backgroundColor: "#1e1e1e",
            foregroundColor: "#d4d4d4",
            initialLocation: {kind: "notebook", notebookId: "nb-1", notebookName: "Notes"},
        });
        const parsedUrl = new URL(url);
        expect(parsedUrl.pathname).toBe("/stage/build/app/window.html");
        expect(parsedUrl.searchParams.get("remote")).toBe("1");
        expect(parsedUrl.searchParams.get("windowThemeMode")).toBe("dark");

        const parsed = parseStandaloneWindowParams(parsedUrl.search);
        expect(parsed.isStandalone).toBe(true);
        expect(parsed.initialLocation).toEqual({kind: "notebook", notebookId: "nb-1", notebookName: "Notes"});

        expect(parseStandaloneWindowParams("?deStandalone=1&deLoc=not-json")).toEqual({isStandalone: true});
        expect(parseStandaloneWindowParams("?other=1")).toEqual({isStandalone: false});
    });

    it("computes display-safe window bounds and re-centers off-screen saved coordinates", () => {
        const display = {x: 0, y: 0, width: 1920, height: 1040};
        const fresh = computeNativeWindowBounds(null, [display], display, display);
        expect(fresh.width).toBe(1280);
        expect(fresh.height).toBe(840);
        expect(fresh.maximized).toBe(false);
        expect(fresh.x).toBe(320);
        expect(fresh.y).toBe(100);

        const restored = computeNativeWindowBounds(
            {x: 120, y: 80, width: 960, height: 640, maximized: true},
            [display],
            display,
            display,
        );
        expect(restored).toEqual({x: 120, y: 80, width: 960, height: 640, maximized: true});

        // Disconnected monitor coordinates get safely re-centered on active display
        const offscreen = computeNativeWindowBounds(
            {x: 3200, y: 200, width: 300, height: 200, maximized: false},
            [display],
            display,
            display,
        );
        expect(offscreen.width).toBe(NATIVE_WINDOW_MIN_WIDTH);
        expect(offscreen.height).toBe(NATIVE_WINDOW_MIN_HEIGHT);
        expect(offscreen.x).toBe(Math.round((1920 - NATIVE_WINDOW_MIN_WIDTH) / 2));
    });

    it("detects Electron @electron/remote support strictly via UA + require", () => {
        expect(isNativeElectronWindowSupported(window)).toBe(false);

        const fakeBrowserWin = {
            navigator: {userAgent: "Mozilla/5.0 Chrome/130"},
            require: () => ({BrowserWindow: FakeBrowserWindow}),
        } as unknown as Window;
        expect(isNativeElectronWindowSupported(fakeBrowserWin)).toBe(false);

        const fakeElectronWin = {
            navigator: {userAgent: "SiYuan/3.2.0 Electron/34.0.0"},
            require: () => ({BrowserWindow: FakeBrowserWindow}),
        } as unknown as Window;
        expect(isNativeElectronWindowSupported(fakeElectronWin)).toBe(true);
    });
});

describe("NativeWindowManager & Plugin integration", () => {
    const originalUA = navigator.userAgent;
    const originalBroadcastChannel = globalThis.BroadcastChannel;
    const originalHref = window.location.href;

    beforeEach(() => {
        document.body.innerHTML = "";
        document.body.className = "";
        resetAllSiyuanMocks();
        MockBroadcastChannel.channels.clear();
        (globalThis as unknown as {BroadcastChannel: unknown}).BroadcastChannel = MockBroadcastChannel;
        window.history.replaceState({}, "", "/stage/build/desktop/");
        delete (window as unknown as {require?: unknown}).require;
        delete (window as unknown as {siyuan?: unknown}).siyuan;
        Object.defineProperty(navigator, "userAgent", {
            value: originalUA,
            configurable: true,
        });
        vi.mocked(fetchSyncPost).mockImplementation(async (endpoint: string) => {
            if (endpoint === "/api/notebook/lsNotebooks") {
                return {
                    code: 0,
                    msg: "",
                    data: {
                        notebooks: [{id: "nb-1", name: "Notes", icon: "1f4d6", closed: false, sort: 0, sortMode: 0}],
                    },
                };
            }
            if (endpoint === "/api/bookmark/getBookmark" || endpoint === "/api/query/sql") {
                return {code: 0, msg: "", data: []};
            }
            return {code: 0, msg: "", data: null};
        });
    });

    afterEach(() => {
        delete (window as unknown as {require?: unknown}).require;
        delete (window as unknown as {siyuan?: unknown}).siyuan;
        delete (navigator as unknown as {windowControlsOverlay?: unknown}).windowControlsOverlay;
        Object.defineProperty(navigator, "userAgent", {
            value: originalUA,
            configurable: true,
        });
        (globalThis as unknown as {BroadcastChannel: unknown}).BroadcastChannel = originalBroadcastChannel;
        window.history.replaceState({}, "", originalHref);
    });

    it("manages single-instance BrowserWindow, titleBarOverlay, DPI bounds calibration, navigation guard, and cleanup", () => {
        const env = createElectronHostEnv({platform: "win32"});
        Object.defineProperty(navigator, "userAgent", {
            value: "SiYuan/3.2.0 Electron/34.0.0",
            configurable: true,
        });
        (window as unknown as {require: unknown}).require = env.req;

        const onBoundsChange = vi.fn();
        const onFocusNavigate = vi.fn();
        const manager = new NativeWindowManager(window);
        expect(manager.isSupported()).toBe(true);

        const opened = manager.openOrFocus({
            title: "Docs Explorer",
            onBoundsChange,
            onFocusNavigate,
        });
        expect(opened).toBe(true);
        expect(env.createdWindows).toHaveLength(1);

        const win = env.createdWindows[0];
        expect(win.options.titleBarStyle).toBe("hidden");
        expect(win.options.titleBarOverlay).toMatchObject({
            color: "#00000000",
            height: NATIVE_TABBAR_HEIGHT,
        });
        expect(env.enableSpy).toHaveBeenCalledWith(win.webContents);
        expect(win.webContents.userAgent).toBe("SiYuan/3.2.0 Electron/34.0.0");
        expect(win.loadedUrl).toContain("/stage/build/app/window.html");
        expect(win.loadedUrl).toContain("deStandalone=1");

        // Simulate Windows DPI border offset on ready-to-show
        win.bounds.width += 16;
        win.bounds.height += 8;
        win.emit("ready-to-show");
        expect(win.show).toHaveBeenCalledTimes(1);
        expect(win.focus).toHaveBeenCalledTimes(1);

        // External navigation is blocked and routed to shell.openExternal
        const preventDefault = vi.fn();
        win.emitWebContents("will-navigate", {preventDefault}, "https://example.com/docs");
        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(env.openExternalSpy).toHaveBeenCalledWith("https://example.com/docs");

        // Same-origin window.html navigation is allowed
        const preventSame = vi.fn();
        win.emitWebContents("will-navigate", {preventDefault: preventSame}, `${window.location.origin}/stage/build/app/window.html?deStandalone=1`);
        expect(preventSame).not.toHaveBeenCalled();

        // Single-instance reuse restores minimized window and triggers onFocusNavigate
        win.minimized = true;
        const reused = manager.openOrFocus({
            title: "Docs Explorer",
            initialLocation: {kind: "workspace"},
            onFocusNavigate,
        });
        expect(reused).toBe(true);
        expect(env.createdWindows).toHaveLength(1);
        expect(win.restore).toHaveBeenCalledTimes(1);
        expect(onFocusNavigate).toHaveBeenCalledWith({kind: "workspace"});

        // Close event persists calibrated bounds without DPI inflation
        win.emit("close");
        expect(onBoundsChange).toHaveBeenCalledWith(
            expect.objectContaining({
                width: 1280,
                height: 840,
                maximized: false,
            }),
            true,
        );

        // Host beforeunload cleans up open windows to prevent orphan windows
        window.dispatchEvent(new Event("beforeunload"));
        expect(win.destroy).toHaveBeenCalledTimes(1);
        expect(manager.hasOpenWindow()).toBe(false);

        manager.dispose();
    });

    it("degrades defaultContainer='window' to workspace tab when Electron remote is unavailable", async () => {
        const disk = new Map<string, unknown>();
        disk.set(SETTINGS_STORAGE_KEY, {defaultContainer: "window"});
        const plugin = new DocsExplorerPlugin({} as never);
        plugin.i18n = {...en};
        plugin.data = {};
        plugin.loadData = vi.fn(async (key: string) => disk.get(key) ?? null);
        plugin.saveData = vi.fn(async (key: string, value: unknown) => {
            disk.set(key, value);
            return {code: 0, msg: "", data: null};
        });

        await plugin.onload();
        // Without Electron, only the 4 standard commands are registered
        expect(plugin.addCommand).toHaveBeenCalledTimes(4);

        const topBarCfg = vi.mocked(plugin.addTopBar).mock.calls[0][0] as unknown as {callback: (ev: MouseEvent) => void};
        topBarCfg.callback(new MouseEvent("click"));

        expect(showMessage).toHaveBeenCalledWith(en.msgNativeWindowFallback, 3500);
        expect(openTab).toHaveBeenCalledWith(
            expect.objectContaining({
                custom: expect.objectContaining({id: "docs-explorer-siyuandocs-explorer-tab"}),
            }),
        );

        await plugin.onunload();
    });

    it("registers independent window command, routes bridge requests in main window, and destroys window on onunload", async () => {
        const env = createElectronHostEnv({platform: "win32"});
        Object.defineProperty(navigator, "userAgent", {
            value: "SiYuan/3.2.0 Electron/34.0.0",
            configurable: true,
        });
        (window as unknown as {require: unknown}).require = env.req;

        const disk = new Map<string, unknown>();
        const plugin = new DocsExplorerPlugin({} as never);
        plugin.i18n = {...en};
        plugin.data = {};
        plugin.loadData = vi.fn(async (key: string) => disk.get(key) ?? null);
        plugin.saveData = vi.fn(async (key: string, value: unknown) => {
            disk.set(key, value);
            return {code: 0, msg: "", data: null};
        });

        await plugin.onload();
        expect(plugin.addCommand).toHaveBeenCalledTimes(5);

        // Invoke openExplorerWindow command
        const openWinCmd = vi
            .mocked(plugin.addCommand)
            .mock.calls.map((c) => c[0] as {langKey: string; callback?: () => void})
            .find((c) => c.langKey === "openExplorerWindow");
        expect(openWinCmd).toBeDefined();
        openWinCmd?.callback?.();
        expect(env.createdWindows).toHaveLength(1);

        // Simulate standalone window posting bridge actions to main window
        const peerBridge = new ExplorerWindowBridge(BRIDGE_CHANNEL_NAME);
        peerBridge.post({type: "open-doc", docId: "doc-123", mode: "split-right", focusMain: true});
        expect(openTab).toHaveBeenCalledWith(
            expect.objectContaining({doc: {id: "doc-123"}, position: "right"}),
        );
        expect(env.currentWin.focus).toHaveBeenCalled();

        peerBridge.post({type: "open-doc", docId: "doc-456", mode: "new-window"});
        expect(openWindow).toHaveBeenCalledWith({doc: {id: "doc-456"}});

        peerBridge.post({type: "reveal-in-tree", id: "doc-789"});
        expect(expandDocTree).toHaveBeenCalledWith({id: "doc-789", isSetCurrent: true});

        peerBridge.close();

        // Plugin unload destroys the native BrowserWindow cleanly
        await plugin.onunload();
        expect(env.createdWindows[0].destroy).toHaveBeenCalledTimes(1);
    });

    it("mounts full-viewport ExplorerWindow in standalone window mode with overlay controls and cleans up on unload", async () => {
        const env = createElectronHostEnv({platform: "win32"});
        Object.defineProperty(navigator, "userAgent", {
            value: "SiYuan/3.2.0 Electron/34.0.0",
            configurable: true,
        });
        (window as unknown as {require: unknown}).require = env.req;
        (navigator as unknown as {windowControlsOverlay: unknown}).windowControlsOverlay = {
            visible: true,
            getTitlebarAreaRect: () => ({x: 0, y: 0, width: 1140, height: 38}),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
        };
        window.history.replaceState(
            {},
            "",
            "/stage/build/app/window.html?deStandalone=1",
        );

        const disk = new Map<string, unknown>();
        const plugin = new DocsExplorerPlugin({} as never);
        plugin.i18n = {...en};
        plugin.data = {};
        plugin.loadData = vi.fn(async (key: string) => disk.get(key) ?? null);
        plugin.saveData = vi.fn(async (key: string, value: unknown) => {
            disk.set(key, value);
            return {code: 0, msg: "", data: null};
        });

        await plugin.onload();
        expect(document.body.classList.contains("de-standalone-window")).toBe(true);
        expect(plugin.addTopBar).not.toHaveBeenCalled();
        expect(document.querySelector(".de-native-window-root")).toBeNull();

        // Mount occurs on onLayoutReady
        plugin.onLayoutReady();
        await flushAsync(40);

        const root = document.querySelector(".de-native-window-root");
        expect(root).not.toBeNull();
        expect(root?.querySelector(".de-tabbar--native-overlay")).not.toBeNull();
        expect(root?.querySelector(".de-tabbar__overlay-spacer")).not.toBeNull();

        // Pin button toggles alwaysOnTop on the current native window
        const pinBtn = root?.querySelector<HTMLButtonElement>(".de-tabbar__win-btn--pin");
        expect(pinBtn).not.toBeNull();
        pinBtn?.click();
        expect(env.currentWin.setAlwaysOnTop).toHaveBeenCalledWith(true, "pop-up-menu");
        expect(root?.querySelector(".de-tabbar__win-btn--pin.de-tabbar__win-btn--active")).not.toBeNull();

        // Standalone controller custom mode on Linux renders custom min/max/close controls
        const linuxEnv = createElectronHostEnv({platform: "linux"});
        (window as unknown as {require: unknown}).require = linuxEnv.req;
        const linuxCtrl = createStandaloneWindowController({win: window});
        expect(linuxCtrl.titleBarMode).toBe("custom");
        linuxCtrl.minimize();
        expect(linuxEnv.currentWin.minimize).toHaveBeenCalledTimes(1);
        linuxCtrl.toggleMaximize();
        expect(linuxEnv.currentWin.maximize).toHaveBeenCalledTimes(1);
        linuxCtrl.dispose();

        // Restore win32 env and unload cleanly
        (window as unknown as {require: unknown}).require = env.req;
        await plugin.onunload();
        expect(document.body.classList.contains("de-standalone-window")).toBe(false);
        expect(document.querySelector(".de-native-window-root")).toBeNull();
    });
});
