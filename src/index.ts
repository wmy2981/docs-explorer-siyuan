import "./index.scss";
import {
    Dialog,
    Plugin,
    openTab,
    showMessage,
    type Custom,
    type IWebSocketData,
} from "siyuan";
import {SettingsStore} from "./state/settings";
import type {ExplorerLocation, OpenContainerMode, PluginSettings} from "./types";
import {ExplorerWindow} from "./ui/explorerWindow";
import {openExplorerSettingsDialog, type I18nMap} from "./ui/settingsDialog";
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

export default class DocsExplorerPlugin extends Plugin {
    private store!: SettingsStore;
    private activeWindows = new Set<ExplorerWindow>();
    private activeDialog: Dialog | null = null;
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

        const plugin = this;

        // 同步阶段必须先注册页签、顶栏、命令与事件监听，再异步读取持久化配置
        this.addTab({
            type: EXPLORER_TAB_TYPE,
            init(custom: Custom) {
                const root = custom.element.ownerDocument.createElement("div");
                root.className = "de-tab-root";
                custom.element.replaceChildren(root);

                const initialLocation = custom.data?.location as ExplorerLocation | undefined;
                const explorer = new ExplorerWindow({
                    container: root,
                    plugin,
                    store: plugin.store,
                    i18n,
                    mode: "tab",
                    initialLocation,
                    onTitleChange: (title) => {
                        custom.tab.updateTitle(title || i18n.pluginTitle || "Docs Explorer");
                    },
                    onOpenSettings: () => plugin.openSetting(),
                });
                custom.data = {...custom.data, explorer};
                plugin.activeWindows.add(explorer);
            },
            destroy() {
                const explorer = this.data?.explorer as ExplorerWindow | undefined;
                if (explorer) {
                    plugin.activeWindows.delete(explorer);
                    explorer.destroy();
                }
            },
        });

        this.addTopBar({
            id: "docs-explorer-topbar",
            icon: "iconFolder",
            title: i18n.openExplorer || "Docs Explorer",
            position: "left",
            callback: () => {
                this.openByMode(this.store.get().defaultContainer);
            },
            contextMenu: (menu) => {
                menu.addItem({
                    icon: "iconTabItem",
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

        this.addCommand({
            langKey: "openExplorer",
            hotkey: "⌥⌘E",
            callback: () => {
                this.openByMode(this.store.get().defaultContainer);
            },
        });

        this.addCommand({
            langKey: "openExplorerDialog",
            hotkey: "⇧⌥E",
            callback: () => {
                this.openInDialog();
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

        try {
            const loaded = await this.store.load();
            this.broadcastSettings(loaded);
        } catch (error) {
            logger.warn("Failed to load initial settings, using defaults:", error);
        }

        logger.info("Docs Explorer loaded");
    }

    public openSetting(): void {
        openExplorerSettingsDialog({
            plugin: this,
            store: this.store,
            i18n: this.i18n as I18nMap,
            onChanged: (next) => this.broadcastSettings(next),
        });
    }

    public async onDataChanged(): Promise<void> {
        try {
            const next = await this.store.load();
            this.broadcastSettings(next);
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
        let explorer: ExplorerWindow | null = null;
        let maximized = false;

        const dialog = new Dialog({
            positionId: "docs-explorer-dialog",
            width: "84vw",
            height: "82vh",
            hideCloseIcon: true,
            containerClassName: "de-dialog-container",
            content: '<div class="de-tab-root"></div>',
            destroyCallback: () => {
                if (explorer) {
                    this.activeWindows.delete(explorer);
                    explorer.destroy();
                    explorer = null;
                }
                if (this.activeDialog === dialog) {
                    this.activeDialog = null;
                }
            },
        });

        const dialogWrapperEl = dialog.element.querySelector<HTMLElement>(".b3-dialog");
        const containerEl = dialog.element.querySelector<HTMLElement>(".b3-dialog__container");
        const mountEl = dialog.element.querySelector<HTMLElement>(".de-tab-root");
        if (!mountEl) {
            dialog.destroy();
            return;
        }

        let savedRect: {
            wrapperDisplay: string;
            left: string;
            top: string;
            width: string;
            height: string;
            maxWidth: string;
            maxHeight: string;
        } | null = null;

        explorer = new ExplorerWindow({
            container: mountEl,
            plugin: this,
            store: this.store,
            i18n,
            mode: "dialog",
            initialLocation,
            onRequestClose: () => {
                dialog.destroy();
            },
            onToggleMaximize: () => {
                if (!containerEl) {
                    return;
                }
                maximized = !maximized;
                if (maximized) {
                    savedRect = {
                        wrapperDisplay: dialogWrapperEl?.style.display || "",
                        left: containerEl.style.left,
                        top: containerEl.style.top,
                        width: containerEl.style.width,
                        height: containerEl.style.height,
                        maxWidth: containerEl.style.maxWidth,
                        maxHeight: containerEl.style.maxHeight,
                    };
                    containerEl.classList.add("de-dialog--maximized");
                } else {
                    containerEl.classList.remove("de-dialog--maximized");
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
            },
            isMaximized: () => maximized,
            onOpenSettings: () => this.openSetting(),
        });

        this.activeWindows.add(explorer);
        this.activeDialog = dialog;
    }

    private broadcastSettings(next: PluginSettings): void {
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
