import "./index.scss";
import {
    Dialog,
    Plugin,
    openTab,
    showMessage,
    type Custom,
    type IWebSocketData,
} from "siyuan";
import {SessionStore} from "./state/sessionState";
import {SettingsStore} from "./state/settings";
import {computeDialogMoveResizeRect, type DialogResizeDirection} from "./state/touchLogic";
import type {
    ExplorerLocation,
    ExplorerSessionState,
    OpenContainerMode,
    PluginSettings,
    TopBarPosition,
} from "./types";
import {ExplorerWindow} from "./ui/explorerWindow";
import {bindMenuHoverCleanup} from "./ui/contextMenu";
import {openExplorerSettingsDialog, type I18nMap} from "./ui/settingsDialog";
import {resolveAvailableIconId} from "./utils/format";
import {logger} from "./utils/logger";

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

export default class DocsExplorerPlugin extends Plugin {
    private store!: SettingsStore;
    private sessionStore!: SessionStore;
    private activeWindows = new Set<ExplorerWindow>();
    private tabWindows = new WeakMap<Custom, ExplorerWindow>();
    private activeDialog: Dialog | null = null;
    private currentTopBarPosition: TopBarPosition | null = null;
    private refreshTimer: number | null = null;
    private wsHandler: ((event: CustomEvent<IWebSocketData>) => void) | null = null;

    public async onload(): Promise<void> {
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
                        custom.data = {savedState: snapshot};
                        plugin.sessionStore.scheduleSave(snapshot);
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

        this.addCommand({
            langKey: "openSettings",
            langText: i18n.openSettings || "Explorer Settings",
            hotkey: "",
            callback: () => {
                this.openSetting();
            },
        });

        this.wsHandler = (event) => {
            const cmd = event.detail?.cmd;
            if (!cmd || !FILETREE_WS_CMDS.has(cmd)) {
                return;
            }
            this.scheduleRefreshAll();
        };
        this.eventBus.on("ws-main", this.wsHandler);

        const [settingsRes, sessionRes] = await Promise.allSettled([
            this.store.load(),
            this.sessionStore.load(),
        ]);
        if (settingsRes.status === "fulfilled") {
            this.applyGlobalSettings(settingsRes.value);
        } else {
            logger.warn("Failed to load initial settings, using defaults:", settingsRes.reason);
        }
        if (sessionRes.status === "rejected") {
            logger.warn("Failed to load initial session state:", sessionRes.reason);
        }

        logger.info("Docs Explorer loaded");
    }

    public openSetting(): void {
        const i18n = this.i18n as I18nMap;
        openExplorerSettingsDialog({
            plugin: this,
            store: this.store,
            i18n,
            onChanged: (next) => this.applyGlobalSettings(next),
            onResetSession: async () => {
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
        if (this.refreshTimer !== null) {
            window.clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }
        if (this.wsHandler) {
            this.eventBus.off("ws-main", this.wsHandler);
            this.wsHandler = null;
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

    private openByMode(mode: OpenContainerMode, initialLocation?: ExplorerLocation): void {
        if (mode === "dialog") {
            this.openInDialog(initialLocation);
        } else {
            this.openInTab(initialLocation);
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
                    const snapshot = explorer.exportSessionState();
                    snapshot.dialogMaximized = maximized;
                    this.sessionStore.scheduleSave(snapshot);
                }
            },
            isMaximized: () => maximized,
            onStateChange: (snapshot) => {
                if (!this.store.get().rememberSession) {
                    return;
                }
                snapshot.dialogMaximized = maximized;
                this.sessionStore.scheduleSave(snapshot);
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
        this.registerTopBar(next.topBarPosition);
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
