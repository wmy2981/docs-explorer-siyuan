import {expandDocTree, openTab, type App, type Plugin} from "siyuan";
import type {SessionStore} from "../state/sessionState";
import type {SettingsStore} from "../state/settings";
import type {
    DocOpenMode,
    ExplorerLocation,
    ExplorerSessionState,
    NativeWindowBounds,
    PluginSettings,
} from "../types";
import {ExplorerWindow} from "../ui/explorerWindow";
import type {I18nMap} from "../ui/settingsDialog";
import {
    createStandaloneWindowController,
    type ExplorerBridgeMessage,
    type ExplorerWindowBridge,
    type NativeWindowManager,
    type StandaloneWindowController,
} from "../utils/nativeWindow";
import {ensureHostFileTreeDockOpen, openDocInHost} from "./hostHelpers";

export interface MountedStandaloneExplorer {
    rootEl: HTMLElement;
    explorer: ExplorerWindow;
    controller: StandaloneWindowController;
    beforeUnloadHandler: () => void;
}

export interface MountStandaloneOptions {
    plugin: Plugin;
    store: SettingsStore;
    sessionStore: SessionStore;
    i18n: I18nMap;
    initialLocation?: ExplorerLocation;
    ownerHostId?: string;
    windowBridge: ExplorerWindowBridge | null;
    mergeSessionSnapshot: (snapshot: ExplorerSessionState) => ExplorerSessionState;
    onOpenSettings: () => void;
    onForwardOpenDoc: (docId: string, mode: DocOpenMode) => void;
    onBeforeUnloadCleanup: () => void;
}

/** 在独立 Electron 窗口中挂载全屏资源管理器实例并绑定原生窗口控制器。 */
export function mountStandaloneExplorerWindow(options: MountStandaloneOptions): MountedStandaloneExplorer {
    const {
        plugin,
        store,
        sessionStore,
        i18n,
        initialLocation,
        ownerHostId,
        windowBridge,
        mergeSessionSnapshot,
        onOpenSettings,
        onForwardOpenDoc,
        onBeforeUnloadCleanup,
    } = options;
    const baseTitle = i18n.pluginTitle || "Docs Explorer";

    const rootEl = document.createElement("div");
    rootEl.className = "de-native-window-root";
    document.body.appendChild(rootEl);

    let explorer: ExplorerWindow | null = null;
    const controller = createStandaloneWindowController({
        win: window,
        onChromeStateChange: () => {
            explorer?.syncWindowChromeState(controller.titleBarMode);
        },
    });

    const canRestore = store.get().rememberSession;
    const initialSession = !canRestore || initialLocation ? null : sessionStore.get();

    explorer = new ExplorerWindow({
        container: rootEl,
        plugin,
        store,
        i18n,
        mode: "window",
        nativeTitleBarMode: controller.titleBarMode,
        initialLocation,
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
            onForwardOpenDoc(docId, mode);
        },
        onRevealInDocTree: (id) => {
            windowBridge?.post({type: "reveal-in-tree", id, ...(ownerHostId ? {hostId: ownerHostId} : {})});
        },
        onOpenScopedSearch: (params) => {
            windowBridge?.post({
                type: "open-scoped-search",
                idPath: params.idPath,
                hPath: params.hPath,
                hasReplace: params.hasReplace,
                ...(ownerHostId ? {hostId: ownerHostId} : {}),
            });
        },
        onOpenFlashcardReview: (params) => {
            windowBridge?.post({
                type: "open-flashcard-review",
                targetType: params.type,
                id: params.id,
                title: params.title,
                ...(ownerHostId ? {hostId: ownerHostId} : {}),
            });
        },
        onStateChange: (snapshot) => {
            if (!store.get().rememberSession) {
                return;
            }
            sessionStore.scheduleSave(mergeSessionSnapshot(snapshot));
        },
        onOpenSettings,
    });

    controller.syncOverlay();

    const beforeUnloadHandler = (): void => {
        void sessionStore.flush();
        onBeforeUnloadCleanup();
    };
    window.addEventListener("beforeunload", beforeUnloadHandler);

    return {
        rootEl,
        explorer,
        controller,
        beforeUnloadHandler,
    };
}

/** 构造默认会话快照并写入原生窗口几何边界。 */
export function buildFallbackSessionWithBounds(
    settings: PluginSettings,
    bounds: NativeWindowBounds,
): ExplorerSessionState {
    const startLoc: ExplorerLocation =
        settings.defaultStartLocation === "workspace" ? {kind: "workspace"} : {kind: "home"};
    return {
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
    };
}

/** 处理主窗口侧接收到的跨窗口桥接消息。 */
export function dispatchHostBridgeMessage(
    msg: ExplorerBridgeMessage,
    deps: {
        app: App;
        nativeWindowManager: NativeWindowManager | null;
        openInTab: (location?: ExplorerLocation) => void;
    },
): void {
    switch (msg.type) {
        case "open-doc": {
            const effectiveMode = openDocInHost(deps.app, msg.docId, msg.mode);
            if (effectiveMode === "new-window") {
                return;
            }
            if (msg.focusMain !== false || msg.mode === "new-window") {
                deps.nativeWindowManager?.focusCurrentHostWindow();
            }
            break;
        }
        case "reveal-in-tree": {
            ensureHostFileTreeDockOpen(document);
            if (typeof expandDocTree === "function") {
                void expandDocTree({id: msg.id, isSetCurrent: true});
            }
            deps.nativeWindowManager?.focusCurrentHostWindow();
            break;
        }
        case "open-scoped-search": {
            void openTab({
                app: deps.app,
                search: {
                    k: "",
                    hasReplace: msg.hasReplace,
                    idPath: msg.idPath,
                    hPath: msg.hPath,
                    page: 1,
                },
            });
            deps.nativeWindowManager?.focusCurrentHostWindow();
            break;
        }
        case "open-flashcard-review": {
            void openTab({
                app: deps.app,
                card: {
                    type: msg.targetType,
                    id: msg.id,
                    title: msg.title,
                },
            });
            deps.nativeWindowManager?.focusCurrentHostWindow();
            break;
        }
        case "open-in-workspace-tab": {
            deps.openInTab(msg.location);
            deps.nativeWindowManager?.focusCurrentHostWindow();
            break;
        }
        default:
            break;
    }
}
