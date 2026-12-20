import {showMessage, type Plugin} from "siyuan";
import * as api from "../api/siyuanApi";
import {
    canGoBack,
    canGoForward,
    filterEntriesLocal,
    getEntrySelectionKey,
    getLocationLabel,
    getParentLocation,
    pushTabHistory,
    sortEntries,
    type BreadcrumbSegment,
} from "../state/explorerLogic";
import type {SettingsStore} from "../state/settings";
import {clampPaneWidth, type TapRecord} from "../state/touchLogic";
import {UndoManager} from "../state/undoManager";
import type {
    DetailColumnWidths,
    DocDetailData,
    DocOpenMode,
    ExpandedDocNodeRef,
    ExplorerClipboard,
    ExplorerEntry,
    ExplorerLocation,
    ExplorerSessionState,
    ExplorerTabState,
    HomeData,
    NotebookSummary,
    PluginSettings,
    SavedExplorerTabState,
} from "../types";
import {stripSyExt, type FileTreeDefaultIconKind} from "../utils/format";
import {logger} from "../utils/logger";
import type {NativeTitleBarMode} from "../utils/nativeWindow";
import {
    closeAllTrackedMenus,
    createSimpleMenu,
    type ContextMenuActions,
    type CopyTextFormat,
    type ExportActionKind,
    type ImportZipFormat,
} from "./contextMenu";
import {renderCommandBar as renderCommandBarView} from "./explorer/commandBarRenderer";
import type {ExplorerContext} from "./explorer/context";
import {
    refreshDetailsForSelection as refreshDetailsForSelectionView,
    renderDetailsPane as renderDetailsPaneView,
    renderStatusBar as renderStatusBarView,
} from "./explorer/detailsAndStatusRenderer";
import {
    changeEntryIcon as changeEntryIconOp,
    createDailyNoteForNotebook as createDailyNoteForNotebookOp,
    deleteDocs as deleteDocsOp,
    duplicateEntries as duplicateEntriesOp,
    focusShellSafely as focusShellSafelyOp,
    getUndoMenuLabel as getUndoMenuLabelOp,
    isPinned as isPinnedOp,
    moveDocsToTarget as moveDocsToTargetOp,
    openMoveTargetDialog as openMoveTargetDialogOp,
    pasteItems as pasteItemsOp,
    performRename as performRenameOp,
    performUndo as performUndoOp,
    promptCreateDoc as promptCreateDocOp,
    promptCreateSiblingDoc as promptCreateSiblingDocOp,
    reorderEntries as reorderEntriesOp,
    startRename as startRenameOp,
    togglePin as togglePinOp,
} from "./explorer/docOperations";
import {
    buildContextMenuActions as buildContextMenuActionsHost,
    canOpenWindow as canOpenWindowHost,
    copyEntriesAs as copyEntriesAsHost,
    exportEntries as exportEntriesHost,
    getPrimaryOpenMeta as getPrimaryOpenMetaHost,
    getPrimaryOpenMode as getPrimaryOpenModeHost,
    getSecondaryOpenMeta as getSecondaryOpenMetaHost,
    getSecondaryOpenMode as getSecondaryOpenModeHost,
    openDocById as openDocByIdHost,
    openDocInSiYuan as openDocInSiYuanHost,
    openDocsInSiYuan as openDocsInSiYuanHost,
    openFlashcardReview as openFlashcardReviewHost,
    openProperties as openPropertiesHost,
    openScopedSearch as openScopedSearchHost,
    revealInDocTree as revealInDocTreeHost,
    triggerImportZip as triggerImportZipHost,
} from "./explorer/hostActions";
import {
    bindDropTarget as bindDropTargetCtrl,
    bindEntryInteractions as bindEntryInteractionsCtrl,
    bindGlobalShortcuts as bindGlobalShortcutsCtrl,
    bindMainAreaInteractions as bindMainAreaInteractionsCtrl,
    bindSplitterResize as bindSplitterResizeCtrl,
    clearDropHighlights as clearDropHighlightsCtrl,
    handleEntryClick as handleEntryClickCtrl,
    handleEntryDoubleClick as handleEntryDoubleClickCtrl,
    invertSelection as invertSelectionCtrl,
    moveSelectionByDelta as moveSelectionByDeltaCtrl,
    moveSelectionToEdge as moveSelectionToEdgeCtrl,
    resolveEntriesByIds as resolveEntriesByIdsCtrl,
    scrollEntryIntoView as scrollEntryIntoViewCtrl,
    selectAll as selectAllCtrl,
} from "./explorer/interactions";
import {
    getDefaultIconKind as getDefaultIconKindView,
    getEntryTypeLabel as getEntryTypeLabelView,
    isEntryCut as isEntryCutView,
    renderMainPane as renderMainPaneView,
    syncSelectionClasses as syncSelectionClassesView,
} from "./explorer/mainPaneRenderer";
import {
    buildLocationIconHTML as buildLocationIconHTMLView,
    buildPersistentSearchBox as buildPersistentSearchBoxView,
    clearSearch as clearSearchView,
    formatLocationPathString as formatLocationPathStringView,
    handleSearchInput as handleSearchInputView,
    navigateByPathString as navigateByPathStringView,
    openBreadcrumbChildrenMenu as openBreadcrumbChildrenMenuView,
    openHistoryMenu as openHistoryMenuView,
    renderNavBar as renderNavBarView,
    syncSearchBox as syncSearchBoxView,
    triggerSearchImmediate as triggerSearchImmediateView,
} from "./explorer/navBarRenderer";
import {
    renderNavPane as renderNavPaneView,
    restoreExpandedNavNodes as restoreExpandedNavNodesView,
    toggleDocNavNode as toggleDocNavNodeView,
    toggleNotebookNavNode as toggleNotebookNavNodeView,
} from "./explorer/navPaneRenderer";
import {
    closeNotebooksWithConfirm as closeNotebooksWithConfirmOp,
    deleteNotebooksWithConfirm as deleteNotebooksWithConfirmOp,
    openClosedNotebooks as openClosedNotebooksOp,
    openNotebookConfigDialog as openNotebookConfigDialogOp,
    promptCreateNotebook as promptCreateNotebookOp,
    setNotebookSortMode as setNotebookSortModeOp,
} from "./explorer/notebookOperations";
import {
    activateExplorerTab as activateExplorerTabView,
    closeExplorerTab as closeExplorerTabView,
    getTabTitle as getTabTitleView,
    openNewExplorerTab as openNewExplorerTabView,
    renderTabBar as renderTabBarView,
} from "./explorer/tabBarRenderer";
import {bindTouchGestures as bindTouchGesturesCtrl} from "./explorer/touchGestures";
import type {ExplorerWindowOptions, NavTreeNodeState} from "./explorer/types";
import {formatI18n, type I18nMap} from "./settingsDialog";

export type {ExplorerWindowOptions} from "./explorer/types";

export class ExplorerWindow implements ExplorerContext {
    /** @internal */ public readonly container: HTMLElement;
    /** @internal */ public readonly doc: Document;
    /** @internal */ public readonly plugin: Plugin;
    /** @internal */ public readonly store: SettingsStore;
    /** @internal */ public readonly i18n: I18nMap;
    /** @internal */ public readonly mode: "tab" | "dialog" | "window";
    /** @internal */ public nativeTitleBarMode: NativeTitleBarMode;
    /** @internal */ public readonly onTitleChange?: (title: string) => void;
    /** @internal */ public readonly onRequestClose?: () => void;
    /** @internal */ public readonly onMinimizeWindow?: () => void;
    /** @internal */ public readonly onToggleMaximize?: () => void;
    /** @internal */ public readonly isMaximized?: () => boolean;
    /** @internal */ public readonly onToggleAlwaysOnTop?: () => boolean;
    /** @internal */ public readonly isAlwaysOnTop?: () => boolean;
    /** @internal */ public readonly onOpenDoc?: (docId: string, mode: DocOpenMode) => void;
    /** @internal */ public readonly onRevealInDocTree?: (id: string) => Promise<void> | void;
    /** @internal */ public readonly onOpenScopedSearch?: (params: {
        idPath: string[];
        hPath: string;
        hasReplace: boolean;
    }) => void;
    /** @internal */ public readonly onOpenFlashcardReview?: (params: {
        type: "notebook" | "doc";
        id: string;
        title: string;
    }) => void;
    /** @internal */ public readonly onStateChange?: (state: ExplorerSessionState) => void;
    /** @internal */ public readonly onOpenInNewWorkspaceTab?: (location: ExplorerLocation) => void;
    /** @internal */ public readonly onOpenSettings: () => void;

    /** @internal */ public settings: PluginSettings;
    /** @internal */ public tabs: ExplorerTabState[] = [];
    /** @internal */ public activeTabId = "";
    /** @internal */ public closedTabLocations: ExplorerLocation[] = [];
    private tabCounter = 0;

    /** @internal */ public notebooks: NotebookSummary[] = [];
    /** @internal */ public notebookNames = new Map<string, string>();
    /** @internal */ public docIconCache = new Map<string, string>();
    /** @internal */ public pendingDocIconIds = new Set<string>();
    /** @internal */ public navTreeState = new Map<string, NavTreeNodeState>();
    /** @internal */ public navTreeEpoch = 0;
    /** @internal */ public expandedNotebookIds = new Set<string>();
    private readonly tabLoadSeq = new Map<string, number>();
    /** @internal */ public pendingExpandedDocNodes: ExpandedDocNodeRef[] = [];
    /** @internal */ public workspaceExpanded = true;
    /** @internal */ public clipboard: ExplorerClipboard | null = null;
    /** @internal */ public restoringSession = false;
    /** @internal */ public readonly undoManager = new UndoManager(30);
    /** @internal */ public undoing = false;
    /** @internal */ public touchMultiSelectMode = false;
    /** @internal */ public lastTapRecord: TapRecord | null = null;
    /** @internal */ public suppressNextClickUntil = 0;
    /** @internal */ public suppressNextDblClickUntil = 0;
    /** @internal */ public suppressContextMenuUntil = 0;
    /** @internal */ public activeTouchSessionCleanup: (() => void) | null = null;
    /** @internal */ public activeMenuShieldCleanup: (() => void) | null = null;
    /** @internal */ public readonly navRowEntries = new WeakMap<HTMLElement, ExplorerEntry>();

    /** @internal */ public showDetailsPane: boolean;
    /** @internal */ public editingAddress = false;
    /** @internal */ public editingAddressDraft: string | null = null;
    /** @internal */ public detailColumnWidths: DetailColumnWidths = {};
    /** @internal */ public renamingId: string | null = null;
    /** @internal */ public renamingRendered = false;
    /** @internal */ public tabScrollPositions = new Map<string, {locationKey: string; top: number; left: number}>();
    /** @internal */ public dragSelectionIds: string[] = [];
    /** @internal */ public dragEntryKind: "doc" | "notebook" | null = null;
    /** @internal */ public dragTipEl: HTMLElement | null = null;
    /** @internal */ public searchDebounceTimer: number | null = null;
    /** @internal */ public addressNavSeq = 0;
    /** @internal */ public detailRequestSeq = 0;
    /** @internal */ public currentDetail: DocDetailData | null = null;
    /** @internal */ public currentDetailEntry: ExplorerEntry | null = null;
    /** @internal */ public detailLoading = false;
    /** @internal */ public homeCollapsedSections = new Set<string>();
    /** @internal */ public pendingContentTransition: "forward" | "back" | "tab" | "view" | "none" = "none";
    /** @internal */ public lastAddedTabId: string | null = null;
    /** @internal */ public lastExpandedNavKey: string | null = null;
    /** @internal */ public lastExpandedHomeSectionKey: string | null = null;
    /** @internal */ public lastDetailsSelectionKey = "";
    /** @internal */ public lastParentBarDocId: string | null = null;

    // DOM 引用
    /** @internal */ public shellEl!: HTMLElement;
    /** @internal */ public tabbarEl!: HTMLElement;
    /** @internal */ public navbarEl!: HTMLElement;
    /** @internal */ public navbarMainEl!: HTMLElement;
    /** @internal */ public searchBoxEl!: HTMLElement;
    /** @internal */ public searchInputEl!: HTMLInputElement;
    /** @internal */ public searchClearBtnEl!: HTMLButtonElement;
    /** @internal */ public searchModeBtnEl!: HTMLButtonElement;
    /** @internal */ public searchComposing = false;
    /** @internal */ public cmdbarEl!: HTMLElement;
    /** @internal */ public bodyEl!: HTMLElement;
    /** @internal */ public navPaneEl!: HTMLElement;
    /** @internal */ public leftSplitterEl!: HTMLElement;
    /** @internal */ public mainEl!: HTMLElement;
    /** @internal */ public rightSplitterEl!: HTMLElement;
    /** @internal */ public detailsPaneEl!: HTMLElement;
    /** @internal */ public statusbarEl!: HTMLElement;

    // 清理追踪
    /** @internal */ public globalListeners: Array<() => void> = [];
    /** @internal */ public destroyed = false;

    public constructor(options: ExplorerWindowOptions) {
        this.container = options.container;
        this.doc = options.container.ownerDocument;
        this.plugin = options.plugin;
        this.store = options.store;
        this.i18n = options.i18n;
        this.mode = options.mode;
        this.nativeTitleBarMode = options.nativeTitleBarMode ?? (options.mode === "window" ? "custom" : "none");
        this.onTitleChange = options.onTitleChange;
        this.onRequestClose = options.onRequestClose;
        this.onMinimizeWindow = options.onMinimizeWindow;
        this.onToggleMaximize = options.onToggleMaximize;
        this.isMaximized = options.isMaximized;
        this.onToggleAlwaysOnTop = options.onToggleAlwaysOnTop;
        this.isAlwaysOnTop = options.isAlwaysOnTop;
        this.onOpenDoc = options.onOpenDoc;
        this.onRevealInDocTree = options.onRevealInDocTree;
        this.onOpenScopedSearch = options.onOpenScopedSearch;
        this.onOpenFlashcardReview = options.onOpenFlashcardReview;
        this.onStateChange = options.onStateChange;
        this.onOpenInNewWorkspaceTab = options.onOpenInNewWorkspaceTab;
        this.onOpenSettings = options.onOpenSettings;

        this.settings = this.store.get();
        this.showDetailsPane = this.settings.showDetailsPane;
        this.detailColumnWidths = {...this.settings.detailColumnWidths};

        this.buildSkeleton();
        if (options.initialSession && !options.initialLocation && options.initialSession.tabs.length > 0) {
            const session = options.initialSession;
            this.showDetailsPane = session.showDetailsPane;
            this.workspaceExpanded = session.workspaceExpanded;
            this.expandedNotebookIds = new Set(session.expandedNotebookIds);
            this.homeCollapsedSections = new Set(session.homeCollapsedSections);
            this.pendingExpandedDocNodes = [...session.expandedDocNodes];

            if (this.mode === "tab") {
                const activeSaved = session.tabs[session.activeTabIndex] ?? session.tabs[0];
                const restoredTab = this.createTabStateFromSaved(activeSaved);
                this.tabs.push(restoredTab);
                this.activeTabId = restoredTab.id;
            } else {
                for (const saved of session.tabs) {
                    this.tabs.push(this.createTabStateFromSaved(saved));
                }
                const idx = Math.min(this.tabs.length - 1, Math.max(0, session.activeTabIndex));
                this.activeTabId = this.tabs[idx].id;
            }
            this.applyPaneWidths();
        } else {
            const firstTab = this.createTabState(options.initialLocation ?? this.getDefaultLocation());
            this.tabs.push(firstTab);
            this.activeTabId = firstTab.id;
        }

        bindGlobalShortcutsCtrl(this);
        bindTouchGesturesCtrl(this);
        this.renderAll();
        void this.bootstrapInitialData();
    }

    public t(key: string, vars?: Record<string, string | number>): string {
        return formatI18n(this.i18n[key] || key, vars);
    }

    public applySettings(next: PluginSettings): void {
        if (this.destroyed) {
            return;
        }
        const prevHidden = this.settings.showHiddenDocs;
        const prevFoldersFirst = this.settings.foldersFirst;
        const prevLimit = this.settings.recentLimit;
        const prevStatusBar = this.settings.showStatusBar;
        const prevPinnedKey = JSON.stringify(this.settings.pinnedItems);
        const nextPinnedKey = JSON.stringify(next.pinnedItems);
        this.settings = next;
        this.detailColumnWidths = {...next.detailColumnWidths};
        this.applyPaneWidths();
        this.renderTabBar();
        this.renderCommandBar();
        this.renderNavPane();
        this.renderDetailsPane();
        if (prevStatusBar !== next.showStatusBar && next.showStatusBar) {
            this.renderStatusBar();
        }

        if (prevHidden !== next.showHiddenDocs) {
            this.invalidateNavTree(true);
        }

        const activeOnHome = this.getActiveTab().location.kind === "home";
        if (
            prevHidden !== next.showHiddenDocs
            || prevFoldersFirst !== next.foldersFirst
            || prevLimit !== next.recentLimit
            || (activeOnHome && prevPinnedKey !== nextPinnedKey)
        ) {
            void this.refreshActiveTab();
        } else {
            this.renderMainPane();
        }
    }

    public async refreshAll(): Promise<void> {
        if (this.destroyed) {
            return;
        }
        try {
            await this.reloadNotebooks({render: false});
            this.invalidateNavTree(true);
            await this.loadTabContent(this.getActiveTab(), {silent: true});
        } catch (error) {
            logger.warn("Background refresh failed:", error);
        }
    }

    /** 供独立窗口复用场景从外部导航到指定位置。 */
    public async navigateExternal(location: ExplorerLocation): Promise<void> {
        if (this.destroyed) {
            return;
        }
        await this.navigateTo(location);
    }

    /** 同步独立窗口标题栏控件状态（如系统最大化/还原、覆盖层切换或置顶切换后刷新图标）。 */
    public syncWindowChromeState(nextMode?: NativeTitleBarMode): void {
        if (this.destroyed) {
            return;
        }
        if (nextMode) {
            this.nativeTitleBarMode = nextMode;
        }
        this.renderTabBar();
    }

    public destroy(): void {
        if (this.destroyed) {
            return;
        }
        this.destroyed = true;
        closeAllTrackedMenus();
        this.cancelSearchDebounce();
        this.activeTouchSessionCleanup?.();
        this.activeTouchSessionCleanup = null;
        this.activeMenuShieldCleanup?.();
        this.activeMenuShieldCleanup = null;
        this.clearDropHighlights();
        for (const off of this.globalListeners) {
            off();
        }
        this.globalListeners = [];
        this.container.replaceChildren();
    }

    /** 导出当前资源管理器完整会话状态，用于跨关闭与重启恢复。 */
    public exportSessionState(): ExplorerSessionState {
        const expandedDocNodes: ExpandedDocNodeRef[] = [];
        for (const [key, state] of this.navTreeState.entries()) {
            if (key.startsWith("doc:") && state.expanded && state.meta) {
                expandedDocNodes.push({...state.meta});
            }
        }
        const activeTabIndex = Math.max(
            0,
            this.tabs.findIndex((t) => t.id === this.activeTabId),
        );
        return {
            tabs: this.tabs.map((t) => ({
                location: t.location,
                history: [...t.history],
                historyIndex: t.historyIndex,
                viewMode: t.viewMode,
                compactMode: t.compactMode,
                sortField: t.sortField,
                sortOrder: t.sortOrder,
                groupBy: t.groupBy,
                searchQuery: t.searchQuery,
                searchRecursive: t.searchRecursive,
            })),
            activeTabIndex,
            showDetailsPane: this.showDetailsPane,
            workspaceExpanded: this.workspaceExpanded,
            expandedNotebookIds: [...this.expandedNotebookIds],
            expandedDocNodes,
            homeCollapsedSections: [...this.homeCollapsedSections],
            dialogMaximized: this.isMaximized?.() ?? false,
        };
    }

    /** @internal */
    public getDefaultLocation(): ExplorerLocation {
        return this.settings.defaultStartLocation === "workspace" ? {kind: "workspace"} : {kind: "home"};
    }

    /** @internal */
    public getActiveTab(): ExplorerTabState {
        const found = this.tabs.find((t) => t.id === this.activeTabId);
        return found ?? this.tabs[0];
    }

    /** @internal */
    public createTabState(location: ExplorerLocation): ExplorerTabState {
        this.tabCounter += 1;
        return {
            id: `de-tab-${this.tabCounter}`,
            location,
            history: [location],
            historyIndex: 0,
            viewMode: this.settings.defaultViewMode,
            compactMode: this.settings.compactMode,
            sortField: this.settings.defaultSortField,
            sortOrder: this.settings.defaultSortOrder,
            groupBy: this.settings.defaultGroupBy,
            searchQuery: "",
            searchRecursive: this.settings.defaultSearchRecursive,
            selectedIds: [],
            selectionAnchorId: null,
            selectionFocusId: null,
            entries: [],
            homeData: null,
            loading: false,
            loaded: false,
            error: null,
        };
    }

    private createTabStateFromSaved(saved: SavedExplorerTabState): ExplorerTabState {
        this.tabCounter += 1;
        const history = saved.history.length > 0 ? [...saved.history] : [saved.location];
        const historyIndex = Math.min(history.length - 1, Math.max(0, saved.historyIndex));
        return {
            id: `de-tab-${this.tabCounter}`,
            location: history[historyIndex] ?? saved.location,
            history,
            historyIndex,
            viewMode: saved.viewMode,
            compactMode: saved.compactMode,
            sortField: saved.sortField,
            sortOrder: saved.sortOrder,
            groupBy: saved.groupBy,
            searchQuery: saved.searchQuery,
            searchRecursive: saved.searchRecursive,
            selectedIds: [],
            selectionAnchorId: null,
            selectionFocusId: null,
            entries: [],
            homeData: null,
            loading: false,
            loaded: false,
            error: null,
        };
    }

    /** @internal */
    public emitStateChange(): void {
        if (this.destroyed || this.restoringSession) {
            return;
        }
        this.onStateChange?.(this.exportSessionState());
    }

    private buildSkeleton(): void {
        this.container.replaceChildren();
        this.shellEl = this.doc.createElement("div");
        this.shellEl.className = `de-shell de-shell--${this.mode}`;
        this.shellEl.tabIndex = -1;

        this.tabbarEl = this.doc.createElement("div");
        this.tabbarEl.className = "de-tabbar";

        this.navbarEl = this.doc.createElement("div");
        this.navbarEl.className = "de-navbar";

        this.navbarMainEl = this.doc.createElement("div");
        this.navbarMainEl.className = "de-navbar__main";
        buildPersistentSearchBoxView(this);
        this.navbarEl.append(this.navbarMainEl, this.searchBoxEl);

        this.cmdbarEl = this.doc.createElement("div");
        this.cmdbarEl.className = "de-cmdbar";

        const bodyEl = this.doc.createElement("div");
        bodyEl.className = "de-body";
        this.bodyEl = bodyEl;

        this.navPaneEl = this.doc.createElement("aside");
        this.navPaneEl.className = "de-nav";

        this.leftSplitterEl = this.doc.createElement("div");
        this.leftSplitterEl.className = "de-splitter de-splitter--left";
        bindSplitterResizeCtrl(this, this.leftSplitterEl, "left");

        this.mainEl = this.doc.createElement("main");
        this.mainEl.className = "de-main";

        this.rightSplitterEl = this.doc.createElement("div");
        this.rightSplitterEl.className = "de-splitter de-splitter--right";
        bindSplitterResizeCtrl(this, this.rightSplitterEl, "right");

        this.detailsPaneEl = this.doc.createElement("aside");
        this.detailsPaneEl.className = "de-details";

        bodyEl.append(
            this.navPaneEl,
            this.leftSplitterEl,
            this.mainEl,
            this.rightSplitterEl,
            this.detailsPaneEl,
        );

        this.statusbarEl = this.doc.createElement("footer");
        this.statusbarEl.className = "de-statusbar";

        this.shellEl.append(
            this.tabbarEl,
            this.navbarEl,
            this.cmdbarEl,
            bodyEl,
            this.statusbarEl,
        );
        this.container.appendChild(this.shellEl);
        this.applyPaneWidths();

        const win = this.doc.defaultView;
        if (win) {
            const onWindowResize = (): void => {
                this.applyPaneWidths();
            };
            win.addEventListener("resize", onWindowResize);
            this.globalListeners.push(() => win.removeEventListener("resize", onWindowResize));
            if (typeof win.ResizeObserver === "function") {
                const ro = new win.ResizeObserver(() => {
                    this.applyPaneWidths();
                });
                ro.observe(bodyEl);
                this.globalListeners.push(() => ro.disconnect());
            }
        }
    }

    /** @internal */
    public applyPaneWidths(): void {
        if (!this.navPaneEl || !this.detailsPaneEl) {
            return;
        }
        const bodyWidth = this.bodyEl?.clientWidth || this.shellEl?.clientWidth || 0;
        const navVisible = this.settings.showNavPane;
        const detailsVisible = this.showDetailsPane;
        const clampedNav = clampPaneWidth(
            "left",
            this.settings.navPaneWidth,
            bodyWidth,
            detailsVisible,
            this.settings.detailsPaneWidth,
        );
        const clampedDetails = clampPaneWidth(
            "right",
            this.settings.detailsPaneWidth,
            bodyWidth,
            navVisible,
            clampedNav,
        );
        this.navPaneEl.style.width = `${clampedNav}px`;
        this.detailsPaneEl.style.width = `${clampedDetails}px`;
        this.navPaneEl.classList.toggle("is-collapsed", !navVisible);
        this.navPaneEl.setAttribute("aria-hidden", String(!navVisible));
        this.leftSplitterEl.classList.toggle("is-collapsed", !navVisible);
        this.detailsPaneEl.classList.toggle("is-collapsed", !detailsVisible);
        this.detailsPaneEl.setAttribute("aria-hidden", String(!detailsVisible));
        this.rightSplitterEl.classList.toggle("is-collapsed", !detailsVisible);
        if (this.statusbarEl) {
            this.statusbarEl.classList.toggle("fn__none", !this.settings.showStatusBar);
        }
    }

    private async bootstrapInitialData(): Promise<void> {
        this.restoringSession = true;
        try {
            const loadedNotebooks = await this.reloadNotebooks();
            if (this.destroyed) {
                return;
            }
            if (loadedNotebooks) {
                const validNotebookIds = new Set(this.notebooks.map((n) => n.id));
                for (const id of [...this.expandedNotebookIds]) {
                    if (!validNotebookIds.has(id)) {
                        this.expandedNotebookIds.delete(id);
                    }
                }
                for (const tab of this.tabs) {
                    const prevIndex = tab.historyIndex;
                    const keptHistory: ExplorerLocation[] = [];
                    let adjustedIndex = -1;
                    tab.history.forEach((loc, idx) => {
                        if (this.isLocationValidForWorkspace(loc, validNotebookIds)) {
                            keptHistory.push(loc);
                            if (idx <= prevIndex) {
                                adjustedIndex = keptHistory.length - 1;
                            }
                        }
                    });
                    tab.history = keptHistory;
                    if (tab.history.length === 0 || !this.isLocationValidForWorkspace(tab.location, validNotebookIds)) {
                        tab.location = {kind: "home"};
                        tab.history = [{kind: "home"}];
                        tab.historyIndex = 0;
                    } else {
                        tab.historyIndex = Math.min(tab.history.length - 1, Math.max(0, adjustedIndex));
                        tab.location = tab.history[tab.historyIndex];
                    }
                }
                await this.restoreExpandedNavNodes();
            }
            if (this.destroyed) {
                return;
            }
            this.renderNavPane();
            await this.loadTabContent(this.getActiveTab());
        } finally {
            this.restoringSession = false;
        }
    }

    private isLocationValidForWorkspace(loc: ExplorerLocation, validNotebookIds: Set<string>): boolean {
        if (loc.kind === "notebook" || loc.kind === "doc") {
            return validNotebookIds.has(loc.notebookId);
        }
        if (loc.kind === "search") {
            return this.isLocationValidForWorkspace(loc.scope, validNotebookIds);
        }
        return true;
    }

    /** @internal */
    public async reloadNotebooks(options?: {render?: boolean}): Promise<boolean> {
        try {
            const list = await api.listNotebooks();
            if (this.destroyed) {
                return false;
            }
            this.notebooks = list.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
            this.notebookNames = new Map(this.notebooks.map((nb) => [nb.id, nb.name]));
            if (options?.render !== false) {
                this.renderNavPane();
            }
            return true;
        } catch (error) {
            logger.error("Failed to load notebooks:", error);
            showMessage(this.t("msgOperationFailed", {error: String(error)}), 5000, "error");
            return false;
        }
    }

    /** @internal */
    public invalidateNavTree(reloadExpanded = true): void {
        const expandedDocs: ExpandedDocNodeRef[] = [];
        const seenDocIds = new Set<string>();
        for (const [key, state] of this.navTreeState.entries()) {
            if (key.startsWith("doc:") && state.expanded && state.meta && !seenDocIds.has(state.meta.id)) {
                seenDocIds.add(state.meta.id);
                expandedDocs.push({...state.meta});
            }
        }
        for (const pending of this.pendingExpandedDocNodes) {
            if (!seenDocIds.has(pending.id)) {
                seenDocIds.add(pending.id);
                expandedDocs.push({...pending});
            }
        }
        this.navTreeEpoch += 1;
        if (reloadExpanded && (this.expandedNotebookIds.size > 0 || expandedDocs.length > 0)) {
            // 保留已展开子树缓存直至后台刷新完成后原子替换，避免写入操作时左侧树瞬间折叠再展开导致闪烁
            this.pendingExpandedDocNodes = expandedDocs;
            void this.restoreExpandedNavNodes().then(() => {
                if (!this.destroyed) {
                    this.renderNavPane();
                }
            });
        } else {
            this.navTreeState.clear();
            this.pendingExpandedDocNodes = [];
        }
    }

    /** @internal */
    public cancelSearchDebounce(): void {
        if (this.searchDebounceTimer !== null) {
            const view = this.doc.defaultView ?? window;
            view.clearTimeout(this.searchDebounceTimer);
            this.searchDebounceTimer = null;
        }
    }

    /** @internal */
    public async loadTabContent(tab: ExplorerTabState, options?: {silent?: boolean}): Promise<void> {
        if (this.destroyed) {
            return;
        }
        const seq = (this.tabLoadSeq.get(tab.id) ?? 0) + 1;
        this.tabLoadSeq.set(tab.id, seq);
        const isCurrentRequest = (): boolean =>
            !this.destroyed && this.tabLoadSeq.get(tab.id) === seq && this.tabs.includes(tab);

        const currentLocationKey = JSON.stringify(tab.location);
        const contentEl = tab.id === this.activeTabId
            ? this.mainEl?.querySelector<HTMLElement>(".de-content")
            : null;
        const isSameLocationReload = Boolean(
            tab.loaded
            && contentEl
            && !contentEl.querySelector(".de-empty--loading")
            && contentEl.dataset.locationKey === currentLocationKey,
        );

        // 刷新前先保存当前滚动位置，避免加载中占位清空导致刷新后跳回顶部
        if (tab.id === this.activeTabId && !tab.loading && contentEl) {
            this.tabScrollPositions.set(tab.id, {
                locationKey: currentLocationKey,
                top: contentEl.scrollTop,
                left: contentEl.scrollLeft,
            });
        }

        const silent = Boolean((options?.silent && tab.loaded) || isSameLocationReload);
        if (!silent) {
            tab.loading = true;
            tab.error = null;
            if (tab.id === this.activeTabId) {
                this.renderAll();
            }
        } else {
            tab.error = null;
        }

        try {
            const loc = tab.location;
            if (loc.kind === "home") {
                tab.effectiveSortMode = undefined;
                const homeData = await this.fetchHomeData();
                if (!isCurrentRequest()) {
                    return;
                }
                tab.homeData = homeData;
                tab.entries = [];
            } else if (loc.kind === "workspace") {
                tab.effectiveSortMode = undefined;
                tab.homeData = null;
                tab.entries = this.notebooks.map(api.notebookToEntry);
            } else if (loc.kind === "notebook") {
                tab.homeData = null;
                const nb = this.notebooks.find((n) => n.id === loc.notebookId);
                if (nb?.closed) {
                    tab.entries = [];
                    tab.effectiveSortMode = undefined;
                    tab.error = this.t("notebookClosedTip");
                } else {
                    const res = await api.listDocsByPath(
                        loc.notebookId,
                        nb?.name || loc.notebookName,
                        "/",
                        this.settings.showHiddenDocs,
                    );
                    if (!isCurrentRequest()) {
                        return;
                    }
                    tab.entries = res.entries;
                    tab.effectiveSortMode = res.effectiveSortMode;
                    for (const item of res.entries) {
                        if (item.kind === "doc") {
                            this.docIconCache.set(item.id, item.icon || "");
                        }
                    }
                }
            } else if (loc.kind === "doc") {
                tab.homeData = null;
                const res = await api.listDocsByPath(
                    loc.notebookId,
                    loc.notebookName,
                    loc.docPath,
                    this.settings.showHiddenDocs,
                );
                if (!isCurrentRequest()) {
                    return;
                }
                tab.entries = res.entries;
                tab.effectiveSortMode = res.effectiveSortMode;
                for (const item of res.entries) {
                    if (item.kind === "doc") {
                        this.docIconCache.set(item.id, item.icon || "");
                    }
                }
            } else if (loc.kind === "search") {
                tab.effectiveSortMode = undefined;
                tab.homeData = null;
                if (loc.recursive) {
                    const entries = await api.searchDocsRecursive(loc.query, loc.scope, this.notebookNames);
                    if (!isCurrentRequest()) {
                        return;
                    }
                    tab.entries = entries;
                } else {
                    const baseEntries = await this.fetchEntriesForScope(loc.scope);
                    if (!isCurrentRequest()) {
                        return;
                    }
                    tab.entries = filterEntriesLocal(baseEntries, loc.query);
                }
            }
            tab.loaded = true;
        } catch (error) {
            if (!isCurrentRequest()) {
                return;
            }
            const msg = error instanceof Error ? error.message : String(error);
            logger.error("Failed to load tab content:", error);
            tab.error = msg;
            tab.entries = [];
            tab.loaded = true;
        } finally {
            if (isCurrentRequest()) {
                tab.loading = false;
                const validIds = new Set(this.getAllVisibleEntries(tab).map(getEntrySelectionKey));
                tab.selectedIds = tab.selectedIds.filter((id) => validIds.has(id));
                if (tab.selectionAnchorId && !validIds.has(tab.selectionAnchorId)) {
                    tab.selectionAnchorId = null;
                }
                if (tab.selectionFocusId && !validIds.has(tab.selectionFocusId)) {
                    tab.selectionFocusId = null;
                }
                if (tab.id === this.activeTabId) {
                    this.syncOuterTabTitle();
                    this.renderAll();
                    void this.refreshDetailsForSelection();
                } else {
                    this.renderTabBar();
                }
            }
        }
    }

    private async fetchEntriesForScope(scope: ExplorerLocation): Promise<ExplorerEntry[]> {
        if (scope.kind === "home") {
            const home = await this.fetchHomeData();
            return [...home.quickAccess, ...home.favorites, ...home.recent];
        }
        if (scope.kind === "workspace") {
            return this.notebooks.map(api.notebookToEntry);
        }
        if (scope.kind === "notebook") {
            const res = await api.listDocsByPath(
                scope.notebookId,
                scope.notebookName,
                "/",
                this.settings.showHiddenDocs,
            );
            return res.entries;
        }
        if (scope.kind === "doc") {
            const res = await api.listDocsByPath(
                scope.notebookId,
                scope.notebookName,
                scope.docPath,
                this.settings.showHiddenDocs,
            );
            return res.entries;
        }
        return [];
    }

    private async fetchHomeData(): Promise<HomeData> {
        const quickAccess: ExplorerEntry[] = this.settings.pinnedItems.map((pin) => {
            const nb = this.notebooks.find((n) => n.id === pin.notebookId);
            return {
                id: pin.id,
                kind: pin.kind,
                notebookId: pin.notebookId,
                notebookName: nb?.name || pin.notebookName,
                name: pin.kind === "notebook" ? nb?.name || pin.name : pin.name,
                path: pin.path,
                hPath: pin.hPath,
                icon: pin.kind === "notebook" ? nb?.icon || pin.icon : pin.icon,
                subFileCount: 0,
                size: 0,
                hSize: "",
                mtime: 0,
                ctime: 0,
                hMtime: "",
                hCtime: "",
                sort: 0,
                alias: "",
                memo: "",
                bookmark: "",
                tags: [],
                closed: pin.kind === "notebook" ? nb?.closed : false,
                encrypted: pin.kind === "notebook" ? nb?.encrypted : false,
                selectionKey: `quickAccess:${pin.id}`,
            };
        });

        const [favoritesRes, recentRes] = await Promise.allSettled([
            api.getBookmarkDocs(this.notebookNames),
            api.getRecentDocs(this.settings.recentLimit, this.notebookNames),
        ]);

        const favorites = favoritesRes.status === "fulfilled"
            ? favoritesRes.value.map((item) => ({...item, selectionKey: `favorites:${item.id}`}))
            : [];
        const recent = recentRes.status === "fulfilled"
            ? recentRes.value.map((item) => ({...item, selectionKey: `recent:${item.id}`}))
            : [];
        for (const item of [...quickAccess, ...favorites, ...recent]) {
            if (item.kind === "doc" && item.icon) {
                this.docIconCache.set(item.id, item.icon);
            }
        }

        return {
            quickAccess,
            favorites,
            recent,
        };
    }

    /** @internal */
    public getAllVisibleEntries(tab: ExplorerTabState): ExplorerEntry[] {
        if (tab.location.kind === "home" && tab.homeData) {
            const q = tab.searchQuery.trim();
            const customSort = tab.sortField !== "sort" || tab.sortOrder !== "asc";
            const prepare = (items: ExplorerEntry[]): ExplorerEntry[] => {
                const filtered = q ? filterEntriesLocal(items, q) : items;
                return customSort
                    ? sortEntries(filtered, tab.sortField, tab.sortOrder, this.settings.foldersFirst)
                    : filtered;
            };
            return [
                ...prepare(tab.homeData.quickAccess),
                ...prepare(tab.homeData.favorites),
                ...prepare(tab.homeData.recent),
            ];
        }
        const filtered =
            tab.location.kind !== "search" && tab.searchQuery.trim()
                ? filterEntriesLocal(tab.entries, tab.searchQuery)
                : tab.entries;
        // 文档树顺序直接沿用思源内核返回的原生文档树/笔记本顺序（升序原序、降序反序），保证与文档树侧一一对应
        if (
            tab.sortField === "sort"
            && (tab.location.kind === "notebook" || tab.location.kind === "doc" || tab.location.kind === "workspace")
        ) {
            return tab.sortOrder === "desc" ? [...filtered].reverse() : [...filtered];
        }
        return sortEntries(filtered, tab.sortField, tab.sortOrder, this.settings.foldersFirst);
    }

    /** @internal */
    public getSelectedEntries(): ExplorerEntry[] {
        const tab = this.getActiveTab();
        const visible = this.getAllVisibleEntries(tab);
        const byKey = new Map(visible.map((e) => [getEntrySelectionKey(e), e]));
        const seenIds = new Set<string>();
        const result: ExplorerEntry[] = [];
        for (const key of tab.selectedIds) {
            const item = byKey.get(key);
            if (item && !seenIds.has(item.id)) {
                seenIds.add(item.id);
                result.push(item);
            }
        }
        return result;
    }

    /** @internal */
    public syncOuterTabTitle(): void {
        if (!this.onTitleChange) {
            return;
        }
        const tab = this.getActiveTab();
        const label = getLocationLabel(tab.location, {
            home: this.t("home"),
            workspace: this.t("workspace"),
            searchPrefix: this.t("searchPrefix"),
        });
        this.onTitleChange(label);
    }

    /** @internal */
    public renderAll(): void {
        if (this.destroyed) {
            return;
        }
        this.renderTabBar();
        this.renderNavBar();
        this.renderCommandBar();
        this.renderNavPane();
        this.renderMainPane();
        this.renderDetailsPane();
        this.renderStatusBar();
    }

    /** @internal */
    public cleanupTabState(tabId: string): void {
        this.tabScrollPositions.delete(tabId);
        this.tabLoadSeq.delete(tabId);
    }

    /** @internal */
    public async navigateTo(
        location: ExplorerLocation,
        transition: "forward" | "back" = "forward",
    ): Promise<void> {
        const tab = this.getActiveTab();
        this.addressNavSeq += 1;
        closeAllTrackedMenus();
        this.cancelSearchDebounce();
        this.editingAddress = false;
        this.editingAddressDraft = null;
        this.renamingId = null;
        if (location.kind !== "search") {
            tab.searchQuery = "";
        }
        const pushed = pushTabHistory(tab.history, tab.historyIndex, location);
        tab.history = pushed.history;
        tab.historyIndex = pushed.historyIndex;
        tab.location = location;
        tab.selectedIds = [];
        tab.selectionAnchorId = null;
        tab.selectionFocusId = null;
        this.pendingContentTransition = transition;
        this.emitStateChange();
        await this.loadTabContent(tab);
    }

    /** @internal */
    public goBack(): void {
        const tab = this.getActiveTab();
        if (!canGoBack(tab.historyIndex)) {
            return;
        }
        this.addressNavSeq += 1;
        this.cancelSearchDebounce();
        this.editingAddress = false;
        this.editingAddressDraft = null;
        this.renamingId = null;
        tab.historyIndex -= 1;
        tab.location = tab.history[tab.historyIndex];
        tab.searchQuery = tab.location.kind === "search" ? tab.location.query : "";
        tab.selectedIds = [];
        tab.selectionAnchorId = null;
        tab.selectionFocusId = null;
        this.pendingContentTransition = "back";
        this.emitStateChange();
        void this.loadTabContent(tab);
    }

    /** @internal */
    public goForward(): void {
        const tab = this.getActiveTab();
        if (!canGoForward(tab.history, tab.historyIndex)) {
            return;
        }
        this.addressNavSeq += 1;
        this.cancelSearchDebounce();
        this.editingAddress = false;
        this.editingAddressDraft = null;
        this.renamingId = null;
        tab.historyIndex += 1;
        tab.location = tab.history[tab.historyIndex];
        tab.searchQuery = tab.location.kind === "search" ? tab.location.query : "";
        tab.selectedIds = [];
        tab.selectionAnchorId = null;
        tab.selectionFocusId = null;
        this.pendingContentTransition = "forward";
        this.emitStateChange();
        void this.loadTabContent(tab);
    }

    /** @internal */
    public goUp(): void {
        const tab = this.getActiveTab();
        const parent = getParentLocation(tab.location);
        if (parent) {
            void this.navigateTo(parent, "back");
        }
    }

    /** @internal */
    public async refreshActiveTab(): Promise<void> {
        this.editingAddress = false;
        this.editingAddressDraft = null;
        await this.reloadNotebooks({render: false});
        this.invalidateNavTree(true);
        await this.loadTabContent(this.getActiveTab(), {silent: true});
    }

    /** @internal */
    public canCreateDocInCurrentLocation(): boolean {
        const loc = this.getActiveTab().location;
        if (loc.kind === "notebook") {
            const nb = this.notebooks.find((n) => n.id === loc.notebookId);
            return Boolean(nb && !nb.closed);
        }
        return loc.kind === "doc";
    }

    /** @internal */
    public canPaste(): boolean {
        return Boolean(this.clipboard && this.clipboard.items.length > 0);
    }

    /** @internal */
    public setClipboard(mode: "copy" | "cut", items: ExplorerEntry[]): void {
        if (items.length === 0) {
            return;
        }
        this.clipboard = {mode, items: [...items]};
        showMessage(
            this.t(mode === "copy" ? "msgCopiedItems" : "msgCutItems", {count: items.length}),
            2500,
        );
        this.renderCommandBar();
        this.renderMainPane();
    }

    // ==================== 子模块委托方法 ====================

    /** @internal */ public renderTabBar(): void { renderTabBarView(this); }
    /** @internal */ public getTabTitle(tab: ExplorerTabState): string { return getTabTitleView(this, tab); }
    /** @internal */ public openNewExplorerTab(location: ExplorerLocation): void { openNewExplorerTabView(this, location); }
    /** @internal */ public activateExplorerTab(tabId: string): void { activateExplorerTabView(this, tabId); }
    /** @internal */ public closeExplorerTab(tabId: string): void { closeExplorerTabView(this, tabId); }

    /** @internal */ public syncSearchBox(): void { syncSearchBoxView(this); }
    /** @internal */ public renderNavBar(): void { renderNavBarView(this); }
    /** @internal */ public formatLocationPathString(location: ExplorerLocation): string { return formatLocationPathStringView(this, location); }
    /** @internal */ public navigateByPathString(rawInput: string): Promise<boolean> { return navigateByPathStringView(this, rawInput); }
    /** @internal */ public openHistoryMenu(anchor: HTMLElement): void { openHistoryMenuView(this, anchor); }
    /** @internal */ public buildLocationIconHTML(location: ExplorerLocation, docIcons: Map<string, string>): string { return buildLocationIconHTMLView(this, location, docIcons); }
    /** @internal */ public openBreadcrumbChildrenMenu(anchor: HTMLElement, seg: BreadcrumbSegment): Promise<void> { return openBreadcrumbChildrenMenuView(this, anchor, seg); }
    /** @internal */ public handleSearchInput(value: string): void { handleSearchInputView(this, value); }
    /** @internal */ public triggerSearchImmediate(rawQuery: string): void { triggerSearchImmediateView(this, rawQuery); }
    /** @internal */ public clearSearch(keepFocus = false): void { clearSearchView(this, keepFocus); }

    /** @internal */ public renderCommandBar(): void { renderCommandBarView(this); }

    /** @internal */ public restoreExpandedNavNodes(): Promise<void> { return restoreExpandedNavNodesView(this); }
    /** @internal */ public renderNavPane(): void { renderNavPaneView(this); }
    /** @internal */ public toggleNotebookNavNode(nb: NotebookSummary): Promise<void> { return toggleNotebookNavNodeView(this, nb); }
    /** @internal */ public toggleDocNavNode(entry: ExplorerEntry): Promise<void> { return toggleDocNavNodeView(this, entry); }

    /** @internal */ public renderMainPane(): void { renderMainPaneView(this); }
    /** @internal */ public getDefaultIconKind(entry: ExplorerEntry): FileTreeDefaultIconKind { return getDefaultIconKindView(this, entry); }
    /** @internal */ public getEntryTypeLabel(entry: ExplorerEntry): string { return getEntryTypeLabelView(this, entry); }
    /** @internal */ public isEntryCut(entry: ExplorerEntry): boolean { return isEntryCutView(this, entry); }
    /** @internal */ public syncSelectionClasses(): void { syncSelectionClassesView(this); }

    /** @internal */ public refreshDetailsForSelection(): Promise<void> { return refreshDetailsForSelectionView(this); }
    /** @internal */ public renderDetailsPane(): void { renderDetailsPaneView(this); }
    /** @internal */ public renderStatusBar(): void { renderStatusBarView(this); }

    /** @internal */ public moveSelectionByDelta(delta: number, extend: boolean): void { moveSelectionByDeltaCtrl(this, delta, extend); }
    /** @internal */ public moveSelectionToEdge(edge: "first" | "last", extend: boolean): void { moveSelectionToEdgeCtrl(this, edge, extend); }
    /** @internal */ public scrollEntryIntoView(entryId: string): void { scrollEntryIntoViewCtrl(this, entryId); }
    /** @internal */ public bindEntryInteractions(el: HTMLElement, entry: ExplorerEntry): void { bindEntryInteractionsCtrl(this, el, entry); }
    /** @internal */ public bindDropTarget(el: HTMLElement, targetNotebookId: string, targetDocPath: string, targetId: string): void { bindDropTargetCtrl(this, el, targetNotebookId, targetDocPath, targetId); }
    /** @internal */ public clearDropHighlights(): void { clearDropHighlightsCtrl(this); }
    /** @internal */ public resolveEntriesByIds(ids: string[]): ExplorerEntry[] { return resolveEntriesByIdsCtrl(this, ids); }
    /** @internal */ public bindMainAreaInteractions(contentArea: HTMLElement, tab: ExplorerTabState): void { bindMainAreaInteractionsCtrl(this, contentArea, tab); }
    /** @internal */ public handleEntryClick(entry: ExplorerEntry, event: MouseEvent): void { handleEntryClickCtrl(this, entry, event); }
    /** @internal */ public handleEntryDoubleClick(entry: ExplorerEntry): void { handleEntryDoubleClickCtrl(this, entry); }
    /** @internal */ public selectAll(): void { selectAllCtrl(this); }
    /** @internal */ public invertSelection(): void { invertSelectionCtrl(this); }

    /** @internal */ public openClosedNotebooks(entries: ExplorerEntry[]): Promise<void> { return openClosedNotebooksOp(this, entries); }
    /** @internal */ public closeNotebooksWithConfirm(entries: ExplorerEntry[]): void { closeNotebooksWithConfirmOp(this, entries); }
    /** @internal */ public deleteNotebooksWithConfirm(entries: ExplorerEntry[]): void { deleteNotebooksWithConfirmOp(this, entries); }
    /** @internal */ public promptCreateNotebook(): void { promptCreateNotebookOp(this); }
    /** @internal */ public openNotebookConfigDialog(entry: ExplorerEntry): Promise<void> { return openNotebookConfigDialogOp(this, entry); }
    /** @internal */ public setNotebookSortMode(entry: ExplorerEntry, sortMode: number): Promise<void> { return setNotebookSortModeOp(this, entry, sortMode); }

    /** @internal */ public promptCreateDoc(asChildOf?: ExplorerEntry): Promise<void> { return promptCreateDocOp(this, asChildOf); }
    /** @internal */ public promptCreateSiblingDoc(entry: ExplorerEntry): void { promptCreateSiblingDocOp(this, entry); }
    /** @internal */ public createDailyNoteForNotebook(entry: ExplorerEntry): Promise<void> { return createDailyNoteForNotebookOp(this, entry); }
    /** @internal */ public startRename(entry: ExplorerEntry): void { startRenameOp(this, entry); }
    /** @internal */ public performRename(entry: ExplorerEntry, nextName: string): Promise<void> { return performRenameOp(this, entry, nextName); }
    /** @internal */ public deleteDocs(entries: ExplorerEntry[]): void { deleteDocsOp(this, entries); }
    /** @internal */ public pasteItems(targetEntry?: ExplorerEntry): Promise<void> { return pasteItemsOp(this, targetEntry); }
    /** @internal */ public moveDocsToTarget(sources: ExplorerEntry[], targetId: string): Promise<void> { return moveDocsToTargetOp(this, sources, targetId); }
    /** @internal */ public reorderEntries(sourceIds: string[], targetId: string, position: "before" | "after"): Promise<void> { return reorderEntriesOp(this, sourceIds, targetId, position); }
    /** @internal */ public duplicateEntries(entries: ExplorerEntry[], withSubTree: boolean): Promise<void> { return duplicateEntriesOp(this, entries, withSubTree); }
    /** @internal */ public openMoveTargetDialog(entries: ExplorerEntry[]): void { openMoveTargetDialogOp(this, entries); }
    /** @internal */ public changeEntryIcon(entry: ExplorerEntry, position: {x: number; y: number}): void { changeEntryIconOp(this, entry, position); }
    /** @internal */ public isPinned(entry: ExplorerEntry): boolean { return isPinnedOp(this, entry); }
    /** @internal */ public togglePin(entry: ExplorerEntry): Promise<void> { return togglePinOp(this, entry); }
    /** @internal */ public focusShellSafely(): void { focusShellSafelyOp(this); }
    /** @internal */ public getUndoMenuLabel(): string { return getUndoMenuLabelOp(this); }
    /** @internal */ public performUndo(): Promise<void> { return performUndoOp(this); }

    /** @internal */ public revealInDocTree(id: string): Promise<void> { return revealInDocTreeHost(this, id); }
    /** @internal */ public canOpenWindow(): boolean { return canOpenWindowHost(this); }
    /** @internal */ public getPrimaryOpenMode(): DocOpenMode { return getPrimaryOpenModeHost(this); }
    /** @internal */ public getPrimaryOpenMeta(): {mode: DocOpenMode; icon: string; label: string} { return getPrimaryOpenMetaHost(this); }
    /** @internal */ public getSecondaryOpenMode(): DocOpenMode { return getSecondaryOpenModeHost(this); }
    /** @internal */ public getSecondaryOpenMeta(): {mode: DocOpenMode; icon: string; label: string} { return getSecondaryOpenMetaHost(this); }
    /** @internal */ public openDocInSiYuan(entry: ExplorerEntry, mode: DocOpenMode): void { openDocInSiYuanHost(this, entry, mode); }
    /** @internal */ public openDocsInSiYuan(entries: ExplorerEntry[], mode: DocOpenMode): void { openDocsInSiYuanHost(this, entries, mode); }
    /** @internal */ public openDocById(docId: string, mode: DocOpenMode): void { openDocByIdHost(this, docId, mode); }
    /** @internal */ public openProperties(target: ExplorerEntry | ExplorerLocation): Promise<void> { return openPropertiesHost(this, target); }
    /** @internal */ public copyEntriesAs(entries: ExplorerEntry[], format: CopyTextFormat): Promise<void> { return copyEntriesAsHost(this, entries, format); }
    /** @internal */ public openScopedSearch(entries: ExplorerEntry[], hasReplace: boolean): void { openScopedSearchHost(this, entries, hasReplace); }
    /** @internal */ public openFlashcardReview(entry: ExplorerEntry): void { openFlashcardReviewHost(this, entry); }
    /** @internal */ public triggerImportZip(target: ExplorerEntry, format: ImportZipFormat): void { triggerImportZipHost(this, target, format); }
    /** @internal */ public exportEntries(entries: ExplorerEntry[], kind: ExportActionKind): Promise<void> { return exportEntriesHost(this, entries, kind); }
    /** @internal */ public buildContextMenuActions(): ContextMenuActions { return buildContextMenuActionsHost(this); }

    /** 辅助：保留对 createSimpleMenu 的引用校验（如有其他菜单场景可扩展）。 */
    public static readonly createMenuHelper = createSimpleMenu;
}

export {stripSyExt};
