import "./index.scss";
import {
    registerSettingsWindowBridge,
    unregisterSettingsWindowBridge,
} from "@wmy2981/plugin-settings-panel-siyuan";
import {
    Dialog,
    Plugin,
    getFrontend,
    openTab,
    showMessage,
    type Custom,
    type IWebSocketData,
} from "siyuan";
import {createExplorerDialog} from "./plugin/dialogHost";
import {
    EXPLORER_TAB_TYPE,
    FILETREE_WS_CMDS,
    isOpenWindowSupported,
    openDocInHost,
    type SiyuanGlobalWindow,
} from "./plugin/hostHelpers";
import {
    buildFallbackSessionWithBounds,
    dispatchHostBridgeMessage,
    mountStandaloneExplorerWindow,
} from "./plugin/standaloneHost";
import {SessionStore} from "./state/sessionState";
import {SettingsStore} from "./state/settings";
import type {
    DocOpenMode,
    ExplorerLocation,
    ExplorerSessionState,
    NativeWindowBounds,
    OpenContainerMode,
    PluginSettings,
    TopBarPosition,
} from "./types";
import {bindMenuHoverCleanup, cleanupAllMenuHoverListeners} from "./ui/contextMenu";
import {ExplorerWindow} from "./ui/explorerWindow";
import {
    createExplorerSettingsPanel,
    type I18nMap,
    type SettingsPanelHandle,
} from "./ui/settingsDialog";
import {resolveAvailableIconId} from "./utils/format";
import {logger} from "./utils/logger";
import {
    ExplorerWindowBridge,
    NativeWindowManager,
    parseStandaloneWindowParams,
    type ExplorerBridgeMessage,
    type StandaloneWindowController,
} from "./utils/nativeWindow";

export default class DocsExplorerPlugin extends Plugin {
    private store!: SettingsStore;
    private sessionStore!: SessionStore;
    private activeWindows = new Set<ExplorerWindow>();
    private tabWindows = new WeakMap<Custom, ExplorerWindow>();
    private activeDialog: Dialog | null = null;
    private settingsPanelHandle: SettingsPanelHandle | null = null;
    private storeUnsubscribe: (() => void) | null = null;
    private currentTopBarPosition: TopBarPosition | null = null;
    private topBarEl: HTMLElement | null = null;
    private refreshTimer: number | null = null;
    private wsHandler: ((event: CustomEvent<IWebSocketData>) => void) | null = null;
    private nativeWindowManager: NativeWindowManager | null = null;
    private windowBridge: ExplorerWindowBridge | null = null;
    private bridgeUnsubscribe: (() => void) | null = null;
    private lastNativeWindowBounds: NativeWindowBounds | null = null;
    private readonly hostWindowId = `de-host-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

    // 独立原生窗口模式运行态
    private isStandaloneHost = false;
    private standaloneOwnerHostId?: string;
    private standaloneInitialLocation?: ExplorerLocation;
    private pendingExternalNavigate: ExplorerLocation | null = null;
    private standaloneMounted = false;
    private standaloneRootEl: HTMLElement | null = null;
    private standaloneExplorer: ExplorerWindow | null = null;
    private standaloneController: StandaloneWindowController | null = null;
    private standaloneBeforeUnloadHandler: (() => void) | null = null;
    private layoutReady = false;
    private initialDataReady = false;
    private unloaded = false;

    public async onload(): Promise<void> {
        this.unloaded = false;
        this.layoutReady = false;
        this.initialDataReady = false;
        this.standaloneMounted = false;

        registerSettingsWindowBridge();
        const i18n = this.i18n as I18nMap;
        this.store = new SettingsStore({
            name: this.name,
            data: this.data as Record<string, unknown>,
            loadData: (storageName) => this.loadData(storageName),
            saveData: (storageName, content) => this.saveData(storageName, content),
            removeData: (storageName) => this.removeData(storageName),
            onSaveFailed: () => {
                showMessage(i18n.msgSaveSettingsFailed || "Failed to save settings", 4000, "error");
            },
        });
        this.storeUnsubscribe = this.store.subscribe((next) => {
            this.applyGlobalSettings(next);
            this.windowBridge?.post({type: "settings-updated"});
        });
        this.sessionStore = new SessionStore({
            data: this.data as Record<string, unknown>,
            loadData: (storageName) => this.loadData(storageName),
            saveData: (storageName, content) => this.saveData(storageName, content),
        });

        const standaloneParams = parseStandaloneWindowParams(window.location.search);
        this.isStandaloneHost = standaloneParams.isStandalone;
        this.standaloneOwnerHostId = standaloneParams.hostId;
        this.standaloneInitialLocation = standaloneParams.initialLocation;
        this.pendingExternalNavigate = null;

        this.windowBridge = new ExplorerWindowBridge();
        this.bridgeUnsubscribe = this.windowBridge.subscribe((msg) => {
            this.handleBridgeMessage(msg);
        });

        this.wsHandler = (event) => {
            const cmd = event.detail?.cmd;
            if (!cmd || !FILETREE_WS_CMDS.has(cmd)) {
                return;
            }
            this.scheduleRefreshAll();
        };
        this.eventBus.on("ws-main", this.wsHandler);

        if (this.isStandaloneHost) {
            document.body?.classList.add("de-standalone-window");
            await this.loadInitialData();
            if (this.unloaded) {
                return;
            }
            this.initialDataReady = true;
            const hostReady = Boolean((window as Window & SiyuanGlobalWindow).siyuan?.isReady);
            if (this.layoutReady || hostReady) {
                this.mountStandaloneExplorer();
            }
            logger.info("Docs Explorer standalone window loaded");
            return;
        }

        this.nativeWindowManager = new NativeWindowManager(window);
        const plugin = this;

        // 同步阶段必须先注册页签、顶栏、命令与事件监听，再异步读取持久化配置
        this.addTab({
            type: EXPLORER_TAB_TYPE,
            init(custom: Custom) {
                const root = custom.element.ownerDocument.createElement("div");
                root.className = "de-tab-root";
                custom.element.replaceChildren(root);

                const dataObj = (custom.data && typeof custom.data === "object" ? custom.data : {}) as {
                    location?: ExplorerLocation;
                    savedState?: ExplorerSessionState;
                };
                const canRestore = plugin.store.get().rememberSession;
                const initialSession = !canRestore
                    ? null
                    : (dataObj.savedState ?? (dataObj.location ? null : plugin.sessionStore.get()));
                const explorer = new ExplorerWindow({
                    container: root,
                    plugin,
                    store: plugin.store,
                    i18n,
                    mode: "tab",
                    initialLocation: dataObj.location,
                    initialSession,
                    onTitleChange: (title) => {
                        custom.tab.updateTitle(title || i18n.pluginTitle || "Docs Explorer");
                    },
                    onStateChange: (snapshot) => {
                        if (!plugin.store.get().rememberSession || !plugin.initialDataReady) {
                            return;
                        }
                        const merged = plugin.mergeSessionSnapshot(snapshot, "tab");
                        custom.data = {savedState: snapshot};
                        plugin.sessionStore.scheduleSave(merged);
                    },
                    onOpenInNewWorkspaceTab: (loc) => {
                        plugin.openInTab(loc);
                    },
                    onOpenSettings: () => plugin.openSetting(),
                });
                plugin.tabWindows.set(custom, explorer);
                plugin.activeWindows.add(explorer);
            },
            destroy() {
                const explorer = plugin.tabWindows.get(this);
                if (explorer) {
                    plugin.tabWindows.delete(this);
                    plugin.activeWindows.delete(explorer);
                    explorer.destroy();
                }
                void plugin.sessionStore.flush();
            },
        });

        this.registerTopBar(this.store.get().topBarPosition);
        this.registerCommands(i18n);

        await this.loadInitialData();
        if (this.unloaded) {
            return;
        }
        this.initialDataReady = true;

        logger.info("Docs Explorer loaded");
    }

    public onLayoutReady(): void {
        this.layoutReady = true;
        if (this.isStandaloneHost && this.initialDataReady && !this.unloaded) {
            this.mountStandaloneExplorer();
        }
    }

    public openSetting(): void {
        if (!this.settingsPanelHandle) {
            const i18n = this.i18n as I18nMap;
            const openWindowSupported = this.isStandaloneHost || isOpenWindowSupported();
            this.settingsPanelHandle = createExplorerSettingsPanel({
                plugin: this,
                store: this.store,
                i18n,
                nativeWindowSupported: this.isStandaloneHost || Boolean(this.nativeWindowManager?.isSupported()),
                openWindowSupported,
                onResetSession: async () => {
                    this.lastNativeWindowBounds = null;
                    await this.sessionStore.clear();
                    this.windowBridge?.post({type: "session-reset"});
                },
            });
        }
        this.settingsPanelHandle.open();
    }

    public async onDataChanged(): Promise<void> {
        if (this.unloaded) {
            return;
        }
        try {
            const next = await this.store.load({preserveOnEmpty: true});
            if (this.unloaded) {
                return;
            }
            this.applyGlobalSettings(next);
            this.settingsPanelHandle?.sync();
        } catch (error) {
            logger.warn("onDataChanged reload failed:", error);
        }
    }

    public async onunload(): Promise<void> {
        this.unloaded = true;
        unregisterSettingsWindowBridge();
        if (this.storeUnsubscribe) {
            this.storeUnsubscribe();
            this.storeUnsubscribe = null;
        }
        if (this.refreshTimer !== null) {
            window.clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }
        if (this.wsHandler) {
            this.eventBus.off("ws-main", this.wsHandler);
            this.wsHandler = null;
        }
        if (this.bridgeUnsubscribe) {
            this.bridgeUnsubscribe();
            this.bridgeUnsubscribe = null;
        }
        if (this.windowBridge) {
            this.windowBridge.close();
            this.windowBridge = null;
        }
        if (this.standaloneBeforeUnloadHandler) {
            window.removeEventListener("beforeunload", this.standaloneBeforeUnloadHandler);
            this.standaloneBeforeUnloadHandler = null;
        }
        if (this.standaloneController) {
            this.standaloneController.dispose();
            this.standaloneController = null;
        }
        if (this.standaloneExplorer) {
            this.activeWindows.delete(this.standaloneExplorer);
            this.standaloneExplorer.destroy();
            this.standaloneExplorer = null;
        }
        if (this.standaloneRootEl) {
            this.standaloneRootEl.remove();
            this.standaloneRootEl = null;
        }
        if (this.isStandaloneHost) {
            document.body?.classList.remove("de-standalone-window");
        }
        if (this.nativeWindowManager) {
            this.nativeWindowManager.dispose();
            this.nativeWindowManager = null;
        }
        if (this.settingsPanelHandle) {
            this.settingsPanelHandle.dispose();
            this.settingsPanelHandle = null;
        }
        this.store?.dispose();
        if (this.activeDialog) {
            this.activeDialog.destroy();
            this.activeDialog = null;
        }
        for (const win of [...this.activeWindows]) {
            win.destroy();
        }
        this.activeWindows.clear();
        cleanupAllMenuHoverListeners();
        // 在思源销毁实例前限时落盘挂起的会话快照，避免异步 saveData 撞上 410 且不超过 5s 拆除预算
        let flushTimer: ReturnType<typeof setTimeout> | null = null;
        try {
            await Promise.race([
                this.sessionStore.flush(),
                new Promise<void>((resolve) => {
                    flushTimer = setTimeout(resolve, 1500);
                }),
            ]);
        } finally {
            if (flushTimer !== null) {
                clearTimeout(flushTimer);
            }
        }
        logger.info("Docs Explorer unloaded");
    }

    public uninstall(): void {
        // 保留 data/storage/petal/docs-explorer-siyuan/ 中的用户配置与固定项
    }

    private registerCommands(i18n: I18nMap): void {
        this.addCommand({
            langKey: "openExplorer",
            langText: i18n.openExplorer || "Open Docs Explorer",
            hotkey: "⌥⌘E",
            callback: () => {
                this.openByMode(this.store.get().defaultContainer);
            },
        });

        this.addCommand({
            langKey: "openExplorerTab",
            langText: i18n.openExplorerTab || "Open in Workspace Tab",
            hotkey: "",
            callback: () => {
                this.openInTab();
            },
        });

        this.addCommand({
            langKey: "openExplorerDialog",
            langText: i18n.openExplorerDialog || "Open in Floating Window",
            hotkey: "⇧⌥E",
            callback: () => {
                this.openInDialog();
            },
        });

        if (this.nativeWindowManager?.isSupported()) {
            this.addCommand({
                langKey: "openExplorerWindow",
                langText: i18n.openExplorerWindow || "Open in Independent Window",
                hotkey: "",
                callback: () => {
                    this.openInNativeWindow();
                },
            });
        }

        this.addCommand({
            langKey: "openSettings",
            langText: i18n.openSettings || "Explorer Settings",
            hotkey: "",
            callback: () => {
                this.openSetting();
            },
        });
    }

    private async loadInitialData(): Promise<void> {
        const [settingsRes, sessionRes] = await Promise.allSettled([
            this.store.load(),
            this.sessionStore.load(),
        ]);
        if (this.unloaded) {
            return;
        }
        if (settingsRes.status === "fulfilled") {
            this.applyGlobalSettings(settingsRes.value);
        } else {
            logger.warn("Failed to load initial settings, using defaults:", settingsRes.reason);
        }
        if (sessionRes.status === "fulfilled") {
            this.lastNativeWindowBounds = sessionRes.value?.nativeWindowBounds ?? null;
        } else {
            logger.warn("Failed to load initial session state:", sessionRes.reason);
        }
    }

    private mergeSessionSnapshot(
        snapshot: ExplorerSessionState,
        sourceMode: OpenContainerMode,
    ): ExplorerSessionState {
        const existing = this.sessionStore.get();
        const bounds = snapshot.nativeWindowBounds ?? this.lastNativeWindowBounds ?? existing?.nativeWindowBounds;
        const merged: ExplorerSessionState = {
            ...snapshot,
            ...(bounds ? {nativeWindowBounds: bounds} : {}),
        };
        // 非浮动弹窗形态不覆盖浮动弹窗自身的最大化状态
        if (sourceMode !== "dialog") {
            merged.dialogMaximized = existing?.dialogMaximized ?? false;
        }
        // 工作区页签仅持有单标签；合并写回共享会话时保留浮窗/独立窗已有的多标签页列表
        if (sourceMode === "tab" && existing && existing.tabs.length > 1 && snapshot.tabs.length === 1) {
            const nextTabs = existing.tabs.map((tab) => ({...tab, history: [...tab.history]}));
            const targetIdx = Math.min(nextTabs.length - 1, Math.max(0, existing.activeTabIndex));
            nextTabs[targetIdx] = snapshot.tabs[0];
            merged.tabs = nextTabs;
            merged.activeTabIndex = targetIdx;
        }
        return merged;
    }

    private persistNativeWindowBounds(bounds: NativeWindowBounds, closing: boolean): void {
        this.lastNativeWindowBounds = bounds;
        if (!this.store.get().rememberSession) {
            return;
        }
        // 运行中将几何交由独立窗口与自身最新标签状态合并落盘，避免主窗旧快照覆盖子窗标签
        if (!closing && this.windowBridge?.post({type: "window-bounds-updated", bounds, hostId: this.hostWindowId})) {
            return;
        }
        void this.persistNativeWindowBoundsFromDisk(bounds);
    }

    private async persistNativeWindowBoundsFromDisk(bounds: NativeWindowBounds): Promise<void> {
        if (this.unloaded || !this.store.get().rememberSession) {
            return;
        }
        let latest: ExplorerSessionState | null = null;
        try {
            latest = await this.sessionStore.load();
        } catch {
            latest = this.sessionStore.get();
        }
        if (this.unloaded) {
            return;
        }
        if (latest) {
            this.sessionStore.scheduleSave({
                ...latest,
                nativeWindowBounds: bounds,
            });
            await this.sessionStore.flush();
            return;
        }
        this.sessionStore.scheduleSave(buildFallbackSessionWithBounds(this.store.get(), bounds));
        await this.sessionStore.flush();
    }

    private openByMode(mode: OpenContainerMode, initialLocation?: ExplorerLocation): void {
        if (mode === "dialog") {
            this.openInDialog(initialLocation);
        } else if (mode === "window") {
            this.openInNativeWindow(initialLocation);
        } else {
            this.openInTab(initialLocation);
        }
    }

    private openInNativeWindow(initialLocation?: ExplorerLocation): void {
        const i18n = this.i18n as I18nMap;
        const manager = this.nativeWindowManager;
        if (!manager || !manager.isSupported()) {
            showMessage(
                i18n.msgNativeWindowFallback
                    || "Independent native window is unavailable here; opened in a workspace tab instead",
                3500,
            );
            this.openInTab(initialLocation);
            return;
        }

        const savedBounds = this.store.get().rememberSession
            ? (this.lastNativeWindowBounds ?? this.sessionStore.get()?.nativeWindowBounds ?? null)
            : null;
        const opened = manager.openOrFocus({
            title: i18n.pluginTitle || "Docs Explorer",
            hostId: this.hostWindowId,
            initialLocation,
            savedBounds,
            onBoundsChange: (bounds, closing) => {
                this.persistNativeWindowBounds(bounds, closing);
            },
            onFocusNavigate: (location) => {
                this.windowBridge?.post({type: "navigate", location, hostId: this.hostWindowId});
            },
            onLoadFailed: () => {
                if (this.unloaded) {
                    return;
                }
                showMessage(
                    i18n.msgNativeWindowFallback
                        || "Independent native window is unavailable here; opened in a workspace tab instead",
                    3500,
                );
                this.openInTab(initialLocation);
            },
        });
        if (!opened) {
            showMessage(
                i18n.msgNativeWindowFallback
                    || "Independent native window is unavailable here; opened in a workspace tab instead",
                3500,
            );
            this.openInTab(initialLocation);
        }
    }

    private mountStandaloneExplorer(): void {
        if (this.standaloneMounted || this.unloaded) {
            return;
        }
        this.standaloneMounted = true;
        const mounted = mountStandaloneExplorerWindow({
            plugin: this,
            store: this.store,
            sessionStore: this.sessionStore,
            i18n: this.i18n as I18nMap,
            initialLocation: this.pendingExternalNavigate ?? this.standaloneInitialLocation,
            ownerHostId: this.standaloneOwnerHostId,
            windowBridge: this.windowBridge,
            mergeSessionSnapshot: (snapshot) => this.mergeSessionSnapshot(snapshot, "window"),
            onOpenSettings: () => this.openSetting(),
            onForwardOpenDoc: (docId, mode) => this.forwardOpenDocFromStandalone(docId, mode),
            onBeforeUnloadCleanup: () => {
                if (this.standaloneExplorer) {
                    this.activeWindows.delete(this.standaloneExplorer);
                    this.standaloneExplorer.destroy();
                    this.standaloneExplorer = null;
                }
                this.standaloneController?.dispose();
                this.standaloneController = null;
            },
        });
        this.pendingExternalNavigate = null;
        this.standaloneRootEl = mounted.rootEl;
        this.standaloneExplorer = mounted.explorer;
        this.standaloneController = mounted.controller;
        this.standaloneBeforeUnloadHandler = mounted.beforeUnloadHandler;
        this.activeWindows.add(mounted.explorer);
    }

    private forwardOpenDocFromStandalone(docId: string, mode: DocOpenMode): void {
        const sent = this.windowBridge?.post({
            type: "open-doc",
            docId,
            mode,
            focusMain: mode !== "new-window",
            ...(this.standaloneOwnerHostId ? {hostId: this.standaloneOwnerHostId} : {}),
        });
        if (!sent) {
            openDocInHost(this.app, docId, mode);
        }
    }

    private handleBridgeMessage(msg: ExplorerBridgeMessage): void {
        if (this.unloaded) {
            return;
        }
        if (msg.type === "settings-updated") {
            void this.onDataChanged();
            return;
        }
        if (msg.type === "session-reset") {
            this.lastNativeWindowBounds = null;
            void this.sessionStore.load().catch(() => {});
            return;
        }
        if (this.isStandaloneHost) {
            if (msg.hostId && this.standaloneOwnerHostId && msg.hostId !== this.standaloneOwnerHostId) {
                return;
            }
            if (msg.type === "navigate") {
                if (this.standaloneExplorer) {
                    void this.standaloneExplorer.navigateExternal(msg.location);
                } else {
                    this.pendingExternalNavigate = msg.location;
                }
            } else if (msg.type === "window-bounds-updated") {
                this.lastNativeWindowBounds = msg.bounds;
                if (this.store.get().rememberSession && this.standaloneExplorer) {
                    const snapshot = this.mergeSessionSnapshot(this.standaloneExplorer.exportSessionState(), "window");
                    snapshot.nativeWindowBounds = msg.bounds;
                    this.sessionStore.scheduleSave(snapshot);
                }
            }
            return;
        }

        // 仅由创建该独立窗口的宿主窗口（或未显式指定 hostId 时的主窗口）处理主机侧桥接消息，避免分离文档窗口重复触发
        if ("hostId" in msg && msg.hostId) {
            if (msg.hostId !== this.hostWindowId) {
                return;
            }
        } else if (typeof getFrontend === "function" && getFrontend() === "desktop-window") {
            return;
        }

        dispatchHostBridgeMessage(msg, {
            app: this.app,
            nativeWindowManager: this.nativeWindowManager,
            openInTab: (location) => this.openInTab(location),
        });
    }

    private openInTab(initialLocation?: ExplorerLocation): void {
        const i18n = this.i18n as I18nMap;
        void openTab({
            app: this.app,
            custom: {
                id: `${this.name}${EXPLORER_TAB_TYPE}`,
                icon: "iconFolder",
                title: i18n.pluginTitle || "Docs Explorer",
                data: initialLocation ? {location: initialLocation} : {},
            },
            openNewTab: true,
        });
    }

    private openInDialog(initialLocation?: ExplorerLocation): void {
        if (this.activeDialog) {
            this.activeDialog.destroy();
            this.activeDialog = null;
        }

        const dialog = createExplorerDialog({
            plugin: this,
            store: this.store,
            sessionStore: this.sessionStore,
            i18n: this.i18n as I18nMap,
            initialLocation,
            canPersistSession: () => this.initialDataReady && this.store.get().rememberSession,
            mergeSessionSnapshot: (snapshot) => this.mergeSessionSnapshot(snapshot, "dialog"),
            onOpenSettings: () => this.openSetting(),
            onExplorerMounted: (explorer) => {
                this.activeWindows.add(explorer);
            },
            onExplorerDestroyed: (explorer) => {
                this.activeWindows.delete(explorer);
            },
            onDialogClosed: (closedDialog) => {
                if (this.activeDialog === closedDialog) {
                    this.activeDialog = null;
                }
            },
        });
        this.activeDialog = dialog;
    }

    private registerTopBar(position: TopBarPosition): void {
        if (this.currentTopBarPosition === position) {
            return;
        }
        const i18n = this.i18n as I18nMap;
        if (this.currentTopBarPosition !== null) {
            let removed = false;
            if (typeof this.removeTopBar === "function") {
                try {
                    this.removeTopBar("docs-explorer-topbar");
                    removed = true;
                } catch {
                    // 忽略旧版宿主不支持移除顶栏条目的情况
                }
            }
            if (!removed && this.topBarEl?.isConnected) {
                this.topBarEl.remove();
            }
            this.topBarEl = null;
        }
        this.currentTopBarPosition = position;
        this.topBarEl = this.addTopBar({
            id: "docs-explorer-topbar",
            icon: "iconFolder",
            title: i18n.openExplorer || "Docs Explorer",
            position,
            callback: () => {
                this.openByMode(this.store.get().defaultContainer);
            },
            contextMenu: (menu) => {
                bindMenuHoverCleanup(menu);
                menu.addItem({
                    icon: resolveAvailableIconId(document, "iconTabItem"),
                    label: i18n.openExplorerTab || "Open in Workspace Tab",
                    click: () => this.openInTab(),
                });
                menu.addItem({
                    icon: "iconOpenWindow",
                    label: i18n.openExplorerDialog || "Open in Floating Window",
                    click: () => this.openInDialog(),
                });
                if (this.nativeWindowManager?.isSupported()) {
                    menu.addItem({
                        icon: resolveAvailableIconId(document, "iconOpenWindow"),
                        label: i18n.openExplorerWindow || "Open in Independent Window",
                        click: () => this.openInNativeWindow(),
                    });
                }
                menu.addSeparator();
                menu.addItem({
                    icon: "iconSettings",
                    label: i18n.openSettings || "Explorer Settings",
                    click: () => this.openSetting(),
                });
            },
        }) ?? null;
    }

    private applyGlobalSettings(next: PluginSettings): void {
        if (!this.isStandaloneHost) {
            this.registerTopBar(next.topBarPosition);
        }
        for (const win of this.activeWindows) {
            win.applySettings(next);
        }
    }

    private scheduleRefreshAll(): void {
        if (this.unloaded || this.activeWindows.size === 0) {
            return;
        }
        if (this.refreshTimer !== null) {
            window.clearTimeout(this.refreshTimer);
        }
        this.refreshTimer = window.setTimeout(() => {
            this.refreshTimer = null;
            for (const win of this.activeWindows) {
                void win.refreshAll();
            }
        }, 260);
    }
}
