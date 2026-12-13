import "./index.scss";
import {
    Dialog,
    Plugin,
    expandDocTree,
    getFrontend,
    openTab,
    openWindow,
    showMessage,
    type Custom,
    type IWebSocketData,
} from "siyuan";
import {SessionStore} from "./state/sessionState";
import {SettingsStore, resolveEffectiveDocOpenMode} from "./state/settings";
import {computeDialogMoveResizeRect, type DialogResizeDirection} from "./state/touchLogic";
import type {
    DocOpenMode,
    ExplorerLocation,
    ExplorerSessionState,
    NativeWindowBounds,
    OpenContainerMode,
    PluginSettings,
    TopBarPosition,
} from "./types";
import {ExplorerWindow} from "./ui/explorerWindow";
import {bindMenuHoverCleanup} from "./ui/contextMenu";
import {openExplorerSettingsDialog, type I18nMap} from "./ui/settingsDialog";
import {resolveAvailableIconId} from "./utils/format";
import {logger} from "./utils/logger";
import {
    ExplorerWindowBridge,
    NativeWindowManager,
    createStandaloneWindowController,
    parseStandaloneWindowParams,
    type ExplorerBridgeMessage,
    type StandaloneWindowController,
} from "./utils/nativeWindow";

const EXPLORER_TAB_TYPE = "docs-explorer-tab";

const FILETREE_WS_CMDS = new Set([
    "create",
    "removeDoc",
    "rename",
    "move",
    "reloadFiletree",
    "boxDocFeatureChanged",
    "notebookIconChanged",
    "renamenotebook",
    "reloadNotebookInfo",
    "createnotebook",
    "mount",
    "closeBox",
    "removeBox",
    "createdailynote",
    "li2doc",
]);

function computeMaximizedTopOffset(doc: Document): number {
    let maxBottom = 0;
    for (const selector of ["#toolbar", "#windowControls"]) {
        const el = doc.querySelector<HTMLElement>(selector);
        if (!el) {
            continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.height > 0 && rect.bottom > maxBottom) {
            maxBottom = rect.bottom;
        }
    }
    return Math.min(64, Math.max(0, Math.round(maxBottom)));
}

interface SiyuanDockLike {
    data?: Record<string, unknown>;
    toggleModel?: (type: string, show?: boolean, close?: boolean) => void;
    togglePanel?: (visible?: boolean) => void;
    showDock?: (reset?: boolean) => void;
}

interface SiyuanGlobalWindow {
    siyuan?: {
        isReady?: boolean;
        layout?: {
            leftDock?: SiyuanDockLike;
            rightDock?: SiyuanDockLike;
            bottomDock?: SiyuanDockLike;
        };
    };
}

function ensureHostFileTreeDockOpen(doc: Document): void {
    try {
        const win = doc.defaultView as (Window & SiyuanGlobalWindow) | null;
        const layout = win?.siyuan?.layout;
        const dock = [layout?.leftDock, layout?.rightDock, layout?.bottomDock].find((item) => item?.data?.file);
        if (!dock) {
            return;
        }
        const dockItem = doc.querySelector<HTMLElement>('.dock__item[data-type="file"]');
        if (dockItem && !dockItem.classList.contains("dock__item--active")) {
            dock.toggleModel?.("file", false, false);
        }
        dock.togglePanel?.(true);
        dock.showDock?.(true);
    } catch (error) {
        logger.warn("Failed to open main file tree dock:", error);
    }
}

export default class DocsExplorerPlugin extends Plugin {
    private store!: SettingsStore;
    private sessionStore!: SessionStore;
    private activeWindows = new Set<ExplorerWindow>();
    private tabWindows = new WeakMap<Custom, ExplorerWindow>();
    private activeDialog: Dialog | null = null;
    private currentTopBarPosition: TopBarPosition | null = null;
    private refreshTimer: number | null = null;
    private wsHandler: ((event: CustomEvent<IWebSocketData>) => void) | null = null;
    private nativeWindowManager: NativeWindowManager | null = null;
    private windowBridge: ExplorerWindowBridge | null = null;
    private bridgeUnsubscribe: (() => void) | null = null;
    private lastNativeWindowBounds: NativeWindowBounds | null = null;

    // 独立原生窗口模式运行态
    private isStandaloneHost = false;
    private standaloneInitialLocation?: ExplorerLocation;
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

        const i18n = this.i18n as I18nMap;
        this.store = new SettingsStore({
            data: this.data as Record<string, unknown>,
            loadData: (storageName) => this.loadData(storageName),
            saveData: (storageName, content) => this.saveData(storageName, content),
            onSaveFailed: () => {
                showMessage(i18n.msgSaveSettingsFailed || "Failed to save settings", 4000, "error");
            },
        });
        this.sessionStore = new SessionStore({
            data: this.data as Record<string, unknown>,
            loadData: (storageName) => this.loadData(storageName),
            saveData: (storageName, content) => this.saveData(storageName, content),
        });

        const standaloneParams = parseStandaloneWindowParams(window.location.search);
        this.isStandaloneHost = standaloneParams.isStandalone;
        this.standaloneInitialLocation = standaloneParams.initialLocation;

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
                        if (!plugin.store.get().rememberSession) {
                            return;
                        }
                        const merged = plugin.mergeSessionSnapshot(snapshot);
                        custom.data = {savedState: merged};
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

        if (this.nativeWindowManager.isSupported()) {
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

        await this.loadInitialData();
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
        const i18n = this.i18n as I18nMap;
        const openWindowSupported = this.isStandaloneHost || (
            typeof openWindow === "function"
            && (typeof getFrontend !== "function" || getFrontend() !== "browser-desktop")
        );
        openExplorerSettingsDialog({
            plugin: this,
            store: this.store,
            i18n,
            nativeWindowSupported: this.isStandaloneHost || Boolean(this.nativeWindowManager?.isSupported()),
            openWindowSupported,
            onChanged: (next) => {
                this.applyGlobalSettings(next);
                this.windowBridge?.post({type: "settings-updated"});
            },
            onResetSession: async () => {
                this.lastNativeWindowBounds = null;
                await this.sessionStore.clear();
                showMessage(i18n.msgSessionReset || "Saved explorer state cleared", 2500);
            },
        });
    }

    public async onDataChanged(): Promise<void> {
        try {
            const next = await this.store.load();
            this.applyGlobalSettings(next);
        } catch (error) {
            logger.warn("onDataChanged reload failed:", error);
        }
    }

    public onunload(): void {
        this.unloaded = true;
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
        if (this.activeDialog) {
            this.activeDialog.destroy();
            this.activeDialog = null;
        }
        for (const win of [...this.activeWindows]) {
            win.destroy();
        }
        this.activeWindows.clear();
        void this.sessionStore.flush();
        logger.info("Docs Explorer unloaded");
    }

    public uninstall(): void {
        // 保留 data/storage/petal/docs-explorer-siyuan/ 中的用户配置与固定项
    }

    private async loadInitialData(): Promise<void> {
        const [settingsRes, sessionRes] = await Promise.allSettled([
            this.store.load(),
            this.sessionStore.load(),
        ]);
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

    private mergeSessionSnapshot(snapshot: ExplorerSessionState): ExplorerSessionState {
        const bounds = this.lastNativeWindowBounds ?? this.sessionStore.get()?.nativeWindowBounds;
        if (bounds && !snapshot.nativeWindowBounds) {
            return {
                ...snapshot,
                nativeWindowBounds: bounds,
            };
        }
        return snapshot;
    }

    private persistNativeWindowBounds(bounds: NativeWindowBounds, closing: boolean): void {
        this.lastNativeWindowBounds = bounds;
        if (!this.store.get().rememberSession) {
            return;
        }
        // 运行中将几何交由独立窗口与自身最新标签状态合并落盘，避免主窗旧快照覆盖子窗标签
        if (!closing && this.windowBridge?.post({type: "window-bounds-updated", bounds})) {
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
        const settings = this.store.get();
        const startLoc: ExplorerLocation =
            settings.defaultStartLocation === "workspace" ? {kind: "workspace"} : {kind: "home"};
        this.sessionStore.scheduleSave({
            tabs: [
                {
                    location: startLoc,
                    history: [startLoc],
                    historyIndex: 0,
                    viewMode: settings.defaultViewMode,
                    compactMode: settings.compactMode,
                    sortField: settings.defaultSortField,
                    sortOrder: settings.defaultSortOrder,
                    groupBy: settings.defaultGroupBy,
                    searchQuery: "",
                    searchRecursive: settings.defaultSearchRecursive,
                },
            ],
            activeTabIndex: 0,
            showDetailsPane: settings.showDetailsPane,
            workspaceExpanded: true,
            expandedNotebookIds: [],
            expandedDocNodes: [],
            homeCollapsedSections: [],
            dialogMaximized: false,
            nativeWindowBounds: bounds,
        });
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
            initialLocation,
            savedBounds,
            onBoundsChange: (bounds, closing) => {
                this.persistNativeWindowBounds(bounds, closing);
            },
            onFocusNavigate: (location) => {
                this.windowBridge?.post({type: "navigate", location});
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
        const i18n = this.i18n as I18nMap;
        const baseTitle = i18n.pluginTitle || "Docs Explorer";

        const root = document.createElement("div");
        root.className = "de-native-window-root";
        document.body.appendChild(root);
        this.standaloneRootEl = root;

        let explorer: ExplorerWindow | null = null;
        const controller = createStandaloneWindowController({
            win: window,
            onChromeStateChange: () => {
                explorer?.syncWindowChromeState();
            },
        });
        this.standaloneController = controller;

        const canRestore = this.store.get().rememberSession;
        const initialSession = !canRestore || this.standaloneInitialLocation ? null : this.sessionStore.get();

        explorer = new ExplorerWindow({
            container: root,
            plugin: this,
            store: this.store,
            i18n,
            mode: "window",
            nativeTitleBarMode: controller.titleBarMode,
            initialLocation: this.standaloneInitialLocation,
            initialSession,
            onTitleChange: (title) => {
                document.title = title && title !== baseTitle ? `${title} - ${baseTitle}` : baseTitle;
            },
            onRequestClose: () => {
                controller.close();
            },
            onMinimizeWindow: () => {
                controller.minimize();
            },
            onToggleMaximize: () => {
                controller.toggleMaximize();
            },
            isMaximized: () => controller.isMaximized(),
            onToggleAlwaysOnTop: () => controller.toggleAlwaysOnTop(),
            isAlwaysOnTop: () => controller.isAlwaysOnTop(),
            onOpenDoc: (docId, mode) => {
                this.forwardOpenDocFromStandalone(docId, mode);
            },
            onRevealInDocTree: (id) => {
                this.windowBridge?.post({type: "reveal-in-tree", id});
            },
            onOpenScopedSearch: (params) => {
                this.windowBridge?.post({
                    type: "open-scoped-search",
                    idPath: params.idPath,
                    hPath: params.hPath,
                    hasReplace: params.hasReplace,
                });
            },
            onOpenFlashcardReview: (params) => {
                this.windowBridge?.post({
                    type: "open-flashcard-review",
                    targetType: params.type,
                    id: params.id,
                    title: params.title,
                });
            },
            onStateChange: (snapshot) => {
                if (!this.store.get().rememberSession) {
                    return;
                }
                this.sessionStore.scheduleSave(this.mergeSessionSnapshot(snapshot));
            },
            onOpenSettings: () => this.openSetting(),
        });

        this.standaloneExplorer = explorer;
        this.activeWindows.add(explorer);
        controller.syncOverlay();

        this.standaloneBeforeUnloadHandler = () => {
            void this.sessionStore.flush();
            if (this.standaloneExplorer) {
                this.activeWindows.delete(this.standaloneExplorer);
                this.standaloneExplorer.destroy();
                this.standaloneExplorer = null;
            }
            this.standaloneController?.dispose();
            this.standaloneController = null;
        };
        window.addEventListener("beforeunload", this.standaloneBeforeUnloadHandler);
    }

    private openDocInHost(docId: string, mode: DocOpenMode): DocOpenMode {
        const canOpenWin = typeof openWindow === "function"
            && (typeof getFrontend !== "function" || getFrontend() !== "browser-desktop");
        const effectiveMode = resolveEffectiveDocOpenMode(mode, canOpenWin);
        if (effectiveMode === "new-window") {
            openWindow({doc: {id: docId}});
        } else if (effectiveMode === "current-tab") {
            void openTab({app: this.app, doc: {id: docId}, removeCurrentTab: true});
        } else if (effectiveMode === "preview") {
            void openTab({app: this.app, doc: {id: docId, mode: "preview"}, removeCurrentTab: false});
        } else if (effectiveMode === "split-right") {
            void openTab({app: this.app, doc: {id: docId}, position: "right"});
        } else if (effectiveMode === "split-bottom") {
            void openTab({app: this.app, doc: {id: docId}, position: "bottom"});
        } else {
            void openTab({app: this.app, doc: {id: docId}, removeCurrentTab: false});
        }
        return effectiveMode;
    }

    private forwardOpenDocFromStandalone(docId: string, mode: DocOpenMode): void {
        const sent = this.windowBridge?.post({
            type: "open-doc",
            docId,
            mode,
            focusMain: mode !== "new-window",
        });
        if (!sent) {
            this.openDocInHost(docId, mode);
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
        if (this.isStandaloneHost) {
            if (msg.type === "navigate" && this.standaloneExplorer) {
                void this.standaloneExplorer.navigateExternal(msg.location);
            } else if (msg.type === "window-bounds-updated") {
                this.lastNativeWindowBounds = msg.bounds;
                if (this.store.get().rememberSession && this.standaloneExplorer) {
                    const snapshot = this.standaloneExplorer.exportSessionState();
                    snapshot.nativeWindowBounds = msg.bounds;
                    this.sessionStore.scheduleSave(snapshot);
                }
            }
            return;
        }

        switch (msg.type) {
            case "open-doc": {
                const effectiveMode = this.openDocInHost(msg.docId, msg.mode);
                if (effectiveMode === "new-window") {
                    return;
                }
                if (msg.focusMain !== false || msg.mode === "new-window") {
                    this.nativeWindowManager?.focusCurrentHostWindow();
                }
                break;
            }
            case "reveal-in-tree": {
                ensureHostFileTreeDockOpen(document);
                void expandDocTree({id: msg.id, isSetCurrent: true});
                this.nativeWindowManager?.focusCurrentHostWindow();
                break;
            }
            case "open-scoped-search": {
                void openTab({
                    app: this.app,
                    search: {
                        k: "",
                        hasReplace: msg.hasReplace,
                        idPath: msg.idPath,
                        hPath: msg.hPath,
                        page: 1,
                    },
                });
                this.nativeWindowManager?.focusCurrentHostWindow();
                break;
            }
            case "open-flashcard-review": {
                void openTab({
                    app: this.app,
                    card: {
                        type: msg.targetType,
                        id: msg.id,
                        title: msg.title,
                    },
                });
                this.nativeWindowManager?.focusCurrentHostWindow();
                break;
            }
            case "open-in-workspace-tab": {
                this.openInTab(msg.location);
                this.nativeWindowManager?.focusCurrentHostWindow();
                break;
            }
            default:
                break;
        }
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

        const i18n = this.i18n as I18nMap;
        const canRestore = this.store.get().rememberSession;
        const initialSession = !canRestore || initialLocation ? null : this.sessionStore.get();
        let explorer: ExplorerWindow | null = null;
        let maximized = Boolean(initialSession?.dialogMaximized);
        let resizeBound = false;

        let containerEl: HTMLElement | null = null;
        let dialogWrapperEl: HTMLElement | null = null;
        let maximizeAnimTimer: number | null = null;
        let savedRect: {
            wrapperDisplay: string;
            left: string;
            top: string;
            width: string;
            height: string;
            maxWidth: string;
            maxHeight: string;
        } | null = null;

        const syncMaximizedOffset = (): void => {
            if (!containerEl || !maximized) {
                return;
            }
            const topOffset = computeMaximizedTopOffset(containerEl.ownerDocument);
            containerEl.style.setProperty("--de-maximized-top", `${topOffset}px`);
        };

        const unbindResize = (): void => {
            if (resizeBound) {
                window.removeEventListener("resize", syncMaximizedOffset);
                resizeBound = false;
            }
        };

        const applyMaximized = (nextMaximized: boolean, animate = true): void => {
            if (!containerEl) {
                return;
            }
            if (maximizeAnimTimer !== null) {
                window.clearTimeout(maximizeAnimTimer);
                maximizeAnimTimer = null;
            }
            if (animate) {
                containerEl.classList.add("de-dialog--animating");
                maximizeAnimTimer = window.setTimeout(() => {
                    maximizeAnimTimer = null;
                    containerEl?.classList.remove("de-dialog--animating");
                }, 260);
            } else {
                containerEl.classList.remove("de-dialog--animating");
            }
            maximized = nextMaximized;
            if (nextMaximized) {
                if (!savedRect) {
                    savedRect = {
                        wrapperDisplay: dialogWrapperEl?.style.display || "",
                        left: containerEl.style.left,
                        top: containerEl.style.top,
                        width: containerEl.style.width,
                        height: containerEl.style.height,
                        maxWidth: containerEl.style.maxWidth,
                        maxHeight: containerEl.style.maxHeight,
                    };
                }
                syncMaximizedOffset();
                containerEl.classList.add("de-dialog--maximized");
                if (!resizeBound) {
                    window.addEventListener("resize", syncMaximizedOffset);
                    resizeBound = true;
                }
            } else {
                unbindResize();
                containerEl.classList.remove("de-dialog--maximized");
                containerEl.style.removeProperty("--de-maximized-top");
                if (savedRect) {
                    if (dialogWrapperEl) {
                        dialogWrapperEl.style.display = savedRect.wrapperDisplay;
                    }
                    containerEl.style.left = savedRect.left;
                    containerEl.style.top = savedRect.top;
                    containerEl.style.width = savedRect.width;
                    containerEl.style.height = savedRect.height;
                    containerEl.style.maxWidth = savedRect.maxWidth;
                    containerEl.style.maxHeight = savedRect.maxHeight;
                }
            }
        };

        const bindDialogTouchMoveResize = (): (() => void) | null => {
            if (!containerEl) {
                return null;
            }
            const container = containerEl;
            const onTouchStart = (ev: TouchEvent): void => {
                const target = ev.target as HTMLElement | null;
                if (!target) {
                    return;
                }
                const resizeHandle = target.closest<HTMLElement>(
                    ".de-tabbar__drag.resize__move, .b3-dialog__container > [class^='resize__']",
                );
                if (resizeHandle && container.contains(resizeHandle)) {
                    ev.stopPropagation();
                }
            };

            const onPointerDown = (ev: PointerEvent): void => {
                if ((ev.pointerType !== "touch" && ev.pointerType !== "pen") || !ev.isPrimary || maximized) {
                    return;
                }
                const target = ev.target as HTMLElement | null;
                if (!target) {
                    return;
                }
                if (target.closest("button, input, textarea, select, .de-tabbar__tab")) {
                    return;
                }
                const moveEl = target.closest<HTMLElement>(".de-tabbar__drag.resize__move");
                const resizeEl = !moveEl
                    ? target.closest<HTMLElement>(".b3-dialog__container > [class^='resize__']")
                    : null;
                const handleEl = moveEl || resizeEl;
                if (!handleEl || !container.contains(handleEl)) {
                    return;
                }

                const dirClass = Array.from(handleEl.classList).find((cls) => cls.startsWith("resize__"));
                const rawDir = dirClass?.slice("resize__".length) as DialogResizeDirection | undefined;
                if (!rawDir) {
                    return;
                }

                ev.preventDefault();
                ev.stopPropagation();
                const pointerId = ev.pointerId;
                const doc = container.ownerDocument;
                const win = doc.defaultView;
                const rect = container.getBoundingClientRect();
                const startRect = {
                    left: rect.left,
                    top: rect.top,
                    width: rect.width,
                    height: rect.height,
                };
                if (dialogWrapperEl && dialogWrapperEl.style.display !== "block") {
                    dialogWrapperEl.style.display = "block";
                    container.style.left = `${rect.left}px`;
                    container.style.top = `${rect.top}px`;
                    container.style.width = `${rect.width}px`;
                    container.style.height = `${rect.height}px`;
                    container.style.transform = "none";
                }
                container.style.maxWidth = "none";
                container.style.maxHeight = "";
                container.classList.add("de-resize-active");

                try {
                    handleEl.setPointerCapture(pointerId);
                } catch {
                    // 忽略不支持指针捕获的宿主环境
                }

                const startPoint = {x: ev.clientX, y: ev.clientY};
                const topOffset = computeMaximizedTopOffset(doc);

                const onPointerMove = (moveEv: PointerEvent): void => {
                    if (moveEv.pointerId !== pointerId) {
                        return;
                    }
                    moveEv.preventDefault();
                    const nextRect = computeDialogMoveResizeRect(
                        rawDir,
                        startRect,
                        startPoint,
                        {x: moveEv.clientX, y: moveEv.clientY},
                        {
                            width: win?.innerWidth || window.innerWidth,
                            height: win?.innerHeight || window.innerHeight,
                            topOffset,
                        },
                    );
                    container.style.left = `${nextRect.left}px`;
                    container.style.top = `${nextRect.top}px`;
                    container.style.width = `${nextRect.width}px`;
                    container.style.height = `${nextRect.height}px`;
                };

                let done = false;
                const finish = (endEv?: PointerEvent): void => {
                    if (endEv && endEv.pointerId !== pointerId) {
                        return;
                    }
                    if (done) {
                        return;
                    }
                    done = true;
                    container.classList.remove("de-resize-active");
                    try {
                        if (handleEl.hasPointerCapture(pointerId)) {
                            handleEl.releasePointerCapture(pointerId);
                        }
                    } catch {
                        // 忽略释放失败
                    }
                    doc.removeEventListener("pointermove", onPointerMove);
                    doc.removeEventListener("pointerup", finish);
                    doc.removeEventListener("pointercancel", finish);
                    handleEl.removeEventListener("lostpointercapture", finish);
                };

                doc.addEventListener("pointermove", onPointerMove, {passive: false});
                doc.addEventListener("pointerup", finish);
                doc.addEventListener("pointercancel", finish);
                handleEl.addEventListener("lostpointercapture", finish);
            };

            container.addEventListener("touchstart", onTouchStart, {passive: true});
            container.addEventListener("pointerdown", onPointerDown);
            return () => {
                container.removeEventListener("touchstart", onTouchStart);
                container.removeEventListener("pointerdown", onPointerDown);
            };
        };

        let unbindTouchDialogResize: (() => void) | null = null;

        const dialog = new Dialog({
            positionId: "docs-explorer-dialog",
            width: "84vw",
            height: "82vh",
            hideCloseIcon: true,
            containerClassName: "de-dialog-container",
            content: '<div class="de-tab-root"></div>',
            destroyCallback: () => {
                if (maximizeAnimTimer !== null) {
                    window.clearTimeout(maximizeAnimTimer);
                    maximizeAnimTimer = null;
                }
                unbindResize();
                unbindTouchDialogResize?.();
                unbindTouchDialogResize = null;
                if (explorer) {
                    this.activeWindows.delete(explorer);
                    explorer.destroy();
                    explorer = null;
                }
                void this.sessionStore.flush();
                if (this.activeDialog === dialog) {
                    this.activeDialog = null;
                }
            },
        });

        dialogWrapperEl = dialog.element.querySelector<HTMLElement>(".b3-dialog");
        containerEl = dialog.element.querySelector<HTMLElement>(".b3-dialog__container");
        containerEl?.classList.add("de-dialog--enter");
        unbindTouchDialogResize = bindDialogTouchMoveResize();
        const mountEl = dialog.element.querySelector<HTMLElement>(".de-tab-root");
        if (!mountEl) {
            dialog.destroy();
            return;
        }

        if (maximized) {
            applyMaximized(true, false);
        }

        explorer = new ExplorerWindow({
            container: mountEl,
            plugin: this,
            store: this.store,
            i18n,
            mode: "dialog",
            initialLocation,
            initialSession,
            onRequestClose: () => {
                dialog.destroy();
            },
            onToggleMaximize: () => {
                applyMaximized(!maximized);
                if (explorer && this.store.get().rememberSession) {
                    const snapshot = this.mergeSessionSnapshot(explorer.exportSessionState());
                    snapshot.dialogMaximized = maximized;
                    this.sessionStore.scheduleSave(snapshot);
                }
            },
            isMaximized: () => maximized,
            onStateChange: (snapshot) => {
                if (!this.store.get().rememberSession) {
                    return;
                }
                const merged = this.mergeSessionSnapshot(snapshot);
                merged.dialogMaximized = maximized;
                this.sessionStore.scheduleSave(merged);
            },
            onOpenSettings: () => this.openSetting(),
        });

        this.activeWindows.add(explorer);
        this.activeDialog = dialog;
    }

    private registerTopBar(position: TopBarPosition): void {
        if (this.currentTopBarPosition === position) {
            return;
        }
        const i18n = this.i18n as I18nMap;
        this.currentTopBarPosition = position;
        this.addTopBar({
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
        });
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
