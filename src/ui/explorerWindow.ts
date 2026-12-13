import {
    Dialog,
    expandDocTree,
    getFrontend,
    hideMessage,
    openAttributePanel,
    openEmoji,
    openInputDialog,
    openTab,
    openWindow,
    showMessage,
    type Plugin,
} from "siyuan";
import * as api from "../api/siyuanApi";
import {
    buildBreadcrumbSegments,
    canGoBack,
    canGoForward,
    computeRangeSelection,
    filterEntriesLocal,
    getLocationIcon,
    getLocationLabel,
    getParentLocation,
    groupEntries,
    isInvalidMoveTarget,
    isSameLocation,
    parseAddressInput,
    pushTabHistory,
    sortEntries,
    type BreadcrumbSegment,
} from "../state/explorerLogic";
import {
    DETAIL_COLUMN_LIMITS,
    clampDetailColumnWidth,
    getDocOpenModeMeta,
    resolveEffectiveDocOpenMode,
    type SettingsStore,
} from "../state/settings";
import {
    clampPaneWidth,
    computeAutoScrollDelta,
    isDoubleTapMatch,
    isMoveBeyondThreshold,
    type TapRecord,
} from "../state/touchLogic";
import {UndoManager, extractParentTargetId} from "../state/undoManager";
import type {
    DetailColumnKey,
    DetailColumnWidths,
    DocDetailData,
    ExpandedDocNodeRef,
    ExplorerClipboard,
    ExplorerEntry,
    ExplorerLocation,
    ExplorerSessionState,
    ExplorerTabState,
    GroupBy,
    HomeData,
    NotebookSummary,
    PinnedItem,
    PluginSettings,
    SavedExplorerTabState,
    SortField,
    SortOrder,
    ViewMode,
} from "../types";
import {
    copyPlainText,
    createSvgIcon,
    formatFullHPath,
    normalizeDocPath,
    renderFileTreeIconElement,
    renderMenuIconHTML,
    stripSyExt,
    type FileTreeDefaultIconKind,
} from "../utils/format";
import {logger} from "../utils/logger";
import type {NativeTitleBarMode} from "../utils/nativeWindow";
import {
    buildSortSubmenu,
    buildViewSubmenu,
    createSimpleMenu,
    openPopupMenuAtElement,
    showBlankContextMenu,
    showEntryContextMenu,
    type ContextMenuActions,
    type CopyTextFormat,
    type DocOpenMode,
    type ExportActionKind,
    type ImportZipFormat,
} from "./contextMenu";
import {formatI18n, type I18nMap} from "./settingsDialog";

const HELP_NOTEBOOK_IDS = new Set([
    "20210808180117-6v0mkxr",
    "20240530133126-axarxgx",
    "20261122113000-kt3e4wz",
    "20211226090932-5lcq56f",
    "20210808180117-czj9bvb",
]);

export interface ExplorerWindowOptions {
    container: HTMLElement;
    plugin: Plugin;
    store: SettingsStore;
    i18n: I18nMap;
    mode: "tab" | "dialog" | "window";
    nativeTitleBarMode?: NativeTitleBarMode;
    initialLocation?: ExplorerLocation;
    initialSession?: ExplorerSessionState | null;
    onTitleChange?: (title: string) => void;
    onRequestClose?: () => void;
    onMinimizeWindow?: () => void;
    onToggleMaximize?: () => void;
    isMaximized?: () => boolean;
    onToggleAlwaysOnTop?: () => boolean;
    isAlwaysOnTop?: () => boolean;
    onOpenDoc?: (docId: string, mode: DocOpenMode) => void;
    onRevealInDocTree?: (id: string) => Promise<void> | void;
    onOpenScopedSearch?: (params: {idPath: string[]; hPath: string; hasReplace: boolean}) => void;
    onOpenFlashcardReview?: (params: {type: "notebook" | "doc"; id: string; title: string}) => void;
    onStateChange?: (state: ExplorerSessionState) => void;
    onOpenInNewWorkspaceTab?: (location: ExplorerLocation) => void;
    onOpenSettings: () => void;
}

interface NavTreeNodeState {
    expanded: boolean;
    loading: boolean;
    children: ExplorerEntry[] | null;
    meta?: ExpandedDocNodeRef;
}

const DEFAULT_DETAIL_COL_ORDER: Array<{
    key: "name" | "mtime" | "type" | "size" | "subFileCount" | "path";
    field?: SortField;
    labelKey: string;
}> = [
    {key: "name", field: "name", labelKey: "colName"},
    {key: "mtime", field: "mtime", labelKey: "colMtime"},
    {key: "type", labelKey: "colType"},
    {key: "subFileCount", field: "subFileCount", labelKey: "colSubDocs"},
    {key: "size", field: "size", labelKey: "colSize"},
];

/** 思源停靠栏的最小结构，仅用于按原生逻辑展开文档树。 */
interface SiyuanDockLike {
    data?: Record<string, unknown>;
    toggleModel?: (type: string, show?: boolean, close?: boolean) => void;
    togglePanel?: (visible?: boolean) => void;
    showDock?: (reset?: boolean) => void;
}

interface SiyuanLayoutWindow {
    siyuan?: {
        layout?: {
            leftDock?: SiyuanDockLike;
            rightDock?: SiyuanDockLike;
            bottomDock?: SiyuanDockLike;
        };
    };
}

export class ExplorerWindow {
    private readonly container: HTMLElement;
    private readonly doc: Document;
    private readonly plugin: Plugin;
    private readonly store: SettingsStore;
    private readonly i18n: I18nMap;
    private readonly mode: "tab" | "dialog" | "window";
    private readonly nativeTitleBarMode: NativeTitleBarMode;
    private readonly onTitleChange?: (title: string) => void;
    private readonly onRequestClose?: () => void;
    private readonly onMinimizeWindow?: () => void;
    private readonly onToggleMaximize?: () => void;
    private readonly isMaximized?: () => boolean;
    private readonly onToggleAlwaysOnTop?: () => boolean;
    private readonly isAlwaysOnTop?: () => boolean;
    private readonly onOpenDoc?: (docId: string, mode: DocOpenMode) => void;
    private readonly onRevealInDocTree?: (id: string) => Promise<void> | void;
    private readonly onOpenScopedSearch?: (params: {idPath: string[]; hPath: string; hasReplace: boolean}) => void;
    private readonly onOpenFlashcardReview?: (params: {type: "notebook" | "doc"; id: string; title: string}) => void;
    private readonly onStateChange?: (state: ExplorerSessionState) => void;
    private readonly onOpenInNewWorkspaceTab?: (location: ExplorerLocation) => void;
    private readonly onOpenSettings: () => void;

    private settings: PluginSettings;
    private tabs: ExplorerTabState[] = [];
    private activeTabId = "";
    private tabCounter = 0;

    private notebooks: NotebookSummary[] = [];
    private notebookNames = new Map<string, string>();
    private navTreeState = new Map<string, NavTreeNodeState>();
    private expandedNotebookIds = new Set<string>();
    private pendingExpandedDocNodes: ExpandedDocNodeRef[] = [];
    private workspaceExpanded = true;
    private clipboard: ExplorerClipboard | null = null;
    private restoringSession = false;
    private readonly undoManager = new UndoManager(30);
    private undoing = false;
    private touchMultiSelectMode = false;
    private lastTapRecord: TapRecord | null = null;
    private suppressNextClickUntil = 0;
    private suppressNextDblClickUntil = 0;
    private suppressContextMenuUntil = 0;
    private activeTouchSessionCleanup: (() => void) | null = null;
    private activeMenuShieldCleanup: (() => void) | null = null;
    private readonly navRowEntries = new WeakMap<HTMLElement, ExplorerEntry>();

    private showDetailsPane: boolean;
    private editingAddress = false;
    private editingAddressDraft: string | null = null;
    private detailColumnWidths: DetailColumnWidths = {};
    private renamingId: string | null = null;
    private renamingRendered = false;
    private dragSelectionIds: string[] = [];
    private searchDebounceTimer: number | null = null;
    private detailRequestSeq = 0;
    private currentDetail: DocDetailData | null = null;
    private currentDetailEntry: ExplorerEntry | null = null;
    private detailLoading = false;
    private homeCollapsedSections = new Set<string>();
    private pendingContentTransition: "forward" | "back" | "tab" | "view" | "none" = "none";
    private lastAddedTabId: string | null = null;
    private lastExpandedNavKey: string | null = null;
    private lastExpandedHomeSectionKey: string | null = null;
    private lastDetailsSelectionKey = "";
    private lastParentBarDocId: string | null = null;

    // DOM 引用
    private shellEl!: HTMLElement;
    private tabbarEl!: HTMLElement;
    private navbarEl!: HTMLElement;
    private navbarMainEl!: HTMLElement;
    private searchBoxEl!: HTMLElement;
    private searchInputEl!: HTMLInputElement;
    private searchClearBtnEl!: HTMLButtonElement;
    private searchModeBtnEl!: HTMLButtonElement;
    private searchComposing = false;
    private cmdbarEl!: HTMLElement;
    private bodyEl!: HTMLElement;
    private navPaneEl!: HTMLElement;
    private leftSplitterEl!: HTMLElement;
    private mainEl!: HTMLElement;
    private rightSplitterEl!: HTMLElement;
    private detailsPaneEl!: HTMLElement;
    private statusbarEl!: HTMLElement;

    // 清理追踪
    private globalListeners: Array<() => void> = [];
    private destroyed = false;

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

        this.bindGlobalShortcuts();
        this.bindTouchGestures();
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

        if (
            prevHidden !== next.showHiddenDocs
            || prevFoldersFirst !== next.foldersFirst
            || prevLimit !== next.recentLimit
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
            await this.reloadNotebooks();
            await this.loadTabContent(this.getActiveTab());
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

    /** 同步独立窗口标题栏控件状态（如系统最大化/还原或置顶切换后刷新图标）。 */
    public syncWindowChromeState(): void {
        if (this.destroyed) {
            return;
        }
        this.renderTabBar();
    }

    public destroy(): void {
        if (this.destroyed) {
            return;
        }
        this.destroyed = true;
        if (this.searchDebounceTimer !== null) {
            window.clearTimeout(this.searchDebounceTimer);
            this.searchDebounceTimer = null;
        }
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

    private getDefaultLocation(): ExplorerLocation {
        return this.settings.defaultStartLocation === "workspace" ? {kind: "workspace"} : {kind: "home"};
    }

    private getActiveTab(): ExplorerTabState {
        const found = this.tabs.find((t) => t.id === this.activeTabId);
        return found ?? this.tabs[0];
    }

    private createTabState(location: ExplorerLocation): ExplorerTabState {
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
            entries: [],
            homeData: null,
            loading: false,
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
            entries: [],
            homeData: null,
            loading: false,
            error: null,
        };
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

    private emitStateChange(): void {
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
        this.buildPersistentSearchBox();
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
        this.bindSplitterResize(this.leftSplitterEl, "left");

        this.mainEl = this.doc.createElement("main");
        this.mainEl.className = "de-main";

        this.rightSplitterEl = this.doc.createElement("div");
        this.rightSplitterEl.className = "de-splitter de-splitter--right";
        this.bindSplitterResize(this.rightSplitterEl, "right");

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
        }
    }

    private applyPaneWidths(): void {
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

    private bindSplitterResize(splitter: HTMLElement, side: "left" | "right"): void {
        splitter.addEventListener("touchstart", (ev) => {
            ev.stopPropagation();
        }, {passive: true});

        const onPointerDown = (startEvent: PointerEvent): void => {
            if (startEvent.pointerType === "mouse" && startEvent.button !== 0) {
                return;
            }
            if (!startEvent.isPrimary) {
                return;
            }
            startEvent.preventDefault();
            startEvent.stopPropagation();
            const pointerId = startEvent.pointerId;
            const startX = startEvent.clientX;
            const bodyWidth = this.bodyEl?.clientWidth || this.shellEl?.clientWidth || 0;
            const otherPaneVisible = side === "left" ? this.showDetailsPane : this.settings.showNavPane;
            const otherPaneWidth = side === "left"
                ? (this.detailsPaneEl.offsetWidth || this.settings.detailsPaneWidth)
                : (this.navPaneEl.offsetWidth || this.settings.navPaneWidth);
            const currentPaneWidth = side === "left"
                ? (this.navPaneEl.offsetWidth || this.settings.navPaneWidth)
                : (this.detailsPaneEl.offsetWidth || this.settings.detailsPaneWidth);
            let latestWidth = currentPaneWidth;
            splitter.classList.add("de-splitter--dragging");
            this.bodyEl?.classList.add("de-body--resizing");

            try {
                splitter.setPointerCapture(pointerId);
            } catch {
                // 忽略不支持指针捕获的测试环境
            }

            const onPointerMove = (moveEvent: PointerEvent): void => {
                if (moveEvent.pointerId !== pointerId) {
                    return;
                }
                moveEvent.preventDefault();
                const delta = moveEvent.clientX - startX;
                const desired = side === "left" ? currentPaneWidth + delta : currentPaneWidth - delta;
                latestWidth = clampPaneWidth(side, desired, bodyWidth, otherPaneVisible, otherPaneWidth);
                if (side === "left") {
                    this.navPaneEl.style.width = `${latestWidth}px`;
                } else {
                    this.detailsPaneEl.style.width = `${latestWidth}px`;
                }
            };

            let finished = false;
            const cleanup = (ev?: PointerEvent): void => {
                if (ev && ev.pointerId !== pointerId) {
                    return;
                }
                if (finished) {
                    return;
                }
                finished = true;
                splitter.classList.remove("de-splitter--dragging");
                this.bodyEl?.classList.remove("de-body--resizing");
                try {
                    if (splitter.hasPointerCapture(pointerId)) {
                        splitter.releasePointerCapture(pointerId);
                    }
                } catch {
                    // 忽略释放失败
                }
                this.doc.removeEventListener("pointermove", onPointerMove);
                this.doc.removeEventListener("pointerup", cleanup);
                this.doc.removeEventListener("pointercancel", cleanup);
                splitter.removeEventListener("lostpointercapture", cleanup);

                if (latestWidth !== currentPaneWidth) {
                    const patch =
                        side === "left"
                            ? {navPaneWidth: Math.round(latestWidth)}
                            : {detailsPaneWidth: Math.round(latestWidth)};
                    void this.store.update(patch).then((next) => {
                        this.settings = next;
                    }).catch(() => {
                        this.applyPaneWidths();
                    });
                }
            };

            this.doc.addEventListener("pointermove", onPointerMove, {passive: false});
            this.doc.addEventListener("pointerup", cleanup);
            this.doc.addEventListener("pointercancel", cleanup);
            splitter.addEventListener("lostpointercapture", cleanup);
        };
        splitter.addEventListener("pointerdown", onPointerDown);
    }

    private bindGlobalShortcuts(): void {
        const onKeyDown = (event: KeyboardEvent): void => {
            if (this.destroyed) {
                return;
            }
            const target = event.target as HTMLElement | null;
            const isInput =
                target
                && (target.tagName === "INPUT"
                    || target.tagName === "TEXTAREA"
                    || target.isContentEditable);

            if (isInput) {
                return;
            }

            const ctrl = event.ctrlKey || event.metaKey;

            if (event.key === "F5" || (ctrl && event.key.toLowerCase() === "r")) {
                event.preventDefault();
                void this.refreshActiveTab();
                return;
            }
            if (event.key === "F2") {
                event.preventDefault();
                const selected = this.getSelectedEntries();
                if (selected.length === 1) {
                    this.startRename(selected[0]);
                }
                return;
            }
            if (event.key === "Delete") {
                event.preventDefault();
                const docs = this.getSelectedEntries().filter((e) => e.kind === "doc");
                if (docs.length > 0) {
                    void this.deleteDocs(docs);
                }
                return;
            }
            if (event.altKey && event.key === "Enter") {
                const selected = this.getSelectedEntries();
                if (selected.length === 1) {
                    event.preventDefault();
                    void this.openProperties(selected[0]);
                }
                return;
            }
            if (event.key === "Enter") {
                const selected = this.getSelectedEntries();
                if (selected.length === 1) {
                    event.preventDefault();
                    this.handleEntryDoubleClick(selected[0]);
                }
                return;
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                this.moveSelectionByDelta(event.key === "ArrowDown" ? 1 : -1, event.shiftKey);
                return;
            }
            if (event.key === "Home" || event.key === "End") {
                event.preventDefault();
                this.moveSelectionToEdge(event.key === "Home" ? "first" : "last", event.shiftKey);
                return;
            }
            if (event.key === "Backspace" || (event.altKey && event.key === "ArrowUp")) {
                event.preventDefault();
                this.goUp();
                return;
            }
            if (event.altKey && event.key === "ArrowLeft") {
                event.preventDefault();
                this.goBack();
                return;
            }
            if (event.altKey && event.key === "ArrowRight") {
                event.preventDefault();
                this.goForward();
                return;
            }
            if (ctrl && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "z") {
                event.preventDefault();
                event.stopPropagation();
                void this.performUndo();
                return;
            }
            if (ctrl && event.key.toLowerCase() === "a") {
                event.preventDefault();
                this.selectAll();
                return;
            }
            if (ctrl && event.key.toLowerCase() === "c") {
                const docs = this.getSelectedEntries().filter((e) => e.kind === "doc");
                if (docs.length > 0) {
                    event.preventDefault();
                    this.setClipboard("copy", docs);
                }
                return;
            }
            if (ctrl && event.key.toLowerCase() === "x") {
                const docs = this.getSelectedEntries().filter((e) => e.kind === "doc");
                if (docs.length > 0) {
                    event.preventDefault();
                    this.setClipboard("cut", docs);
                }
                return;
            }
            if (ctrl && event.key.toLowerCase() === "v") {
                if (this.canPaste() && this.canCreateDocInCurrentLocation()) {
                    event.preventDefault();
                    void this.pasteItems();
                }
                return;
            }
            if (ctrl && event.key.toLowerCase() === "l") {
                event.preventDefault();
                this.editingAddress = true;
                this.editingAddressDraft = null;
                this.renderNavBar();
                return;
            }
            if (ctrl && event.key.toLowerCase() === "f") {
                event.preventDefault();
                this.searchInputEl?.focus();
                this.searchInputEl?.select();
                return;
            }
            if (ctrl && event.key.toLowerCase() === "t") {
                event.preventDefault();
                this.openNewExplorerTab(this.getDefaultLocation());
                return;
            }
            if (
                (this.mode === "dialog" || this.mode === "window")
                && ctrl
                && event.key.toLowerCase() === "w"
            ) {
                if (this.settings.showTabBar && this.tabs.length > 1) {
                    event.preventDefault();
                    this.closeExplorerTab(this.activeTabId);
                } else if (this.mode === "window") {
                    event.preventDefault();
                    this.onRequestClose?.();
                }
            }
        };

        this.shellEl.addEventListener("keydown", onKeyDown);
        this.globalListeners.push(() => this.shellEl.removeEventListener("keydown", onKeyDown));
    }

    private async bootstrapInitialData(): Promise<void> {
        this.restoringSession = true;
        try {
            await this.reloadNotebooks();
            if (this.destroyed) {
                return;
            }
            const validNotebookIds = new Set(this.notebooks.map((n) => n.id));
            for (const id of [...this.expandedNotebookIds]) {
                if (!validNotebookIds.has(id)) {
                    this.expandedNotebookIds.delete(id);
                }
            }
            for (const tab of this.tabs) {
                tab.history = tab.history.filter((loc) => this.isLocationValidForWorkspace(loc, validNotebookIds));
                if (tab.history.length === 0 || !this.isLocationValidForWorkspace(tab.location, validNotebookIds)) {
                    tab.location = {kind: "home"};
                    tab.history = [{kind: "home"}];
                    tab.historyIndex = 0;
                } else {
                    tab.historyIndex = Math.min(tab.history.length - 1, Math.max(0, tab.historyIndex));
                    tab.location = tab.history[tab.historyIndex];
                }
            }
            await this.restoreExpandedNavNodes();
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

    private async restoreExpandedNavNodes(): Promise<void> {
        const nbTasks = [...this.expandedNotebookIds].map(async (nbId) => {
            const nb = this.notebooks.find((n) => n.id === nbId);
            if (!nb || nb.closed) {
                this.expandedNotebookIds.delete(nbId);
                return;
            }
            try {
                const res = await api.listDocsByPath(nb.id, nb.name, "/", this.settings.showHiddenDocs);
                this.navTreeState.set(`nb:${nb.id}`, {
                    expanded: true,
                    loading: false,
                    children: res.entries,
                });
            } catch {
                this.expandedNotebookIds.delete(nbId);
            }
        });

        const docNodes = [...this.pendingExpandedDocNodes];
        this.pendingExpandedDocNodes = [];
        const docTasks = docNodes.map(async (node) => {
            const nb = this.notebooks.find((n) => n.id === node.notebookId);
            if (!nb || nb.closed) {
                return;
            }
            try {
                const res = await api.listDocsByPath(
                    nb.id,
                    nb.name,
                    node.path,
                    this.settings.showHiddenDocs,
                );
                this.navTreeState.set(`doc:${node.id}`, {
                    expanded: true,
                    loading: false,
                    children: res.entries,
                    meta: {
                        id: node.id,
                        notebookId: nb.id,
                        notebookName: nb.name,
                        path: node.path,
                    },
                });
            } catch {
                // 已删除或失效节点静默跳过
            }
        });

        await Promise.allSettled([...nbTasks, ...docTasks]);
    }

    private async reloadNotebooks(): Promise<void> {
        try {
            const list = await api.listNotebooks();
            if (this.destroyed) {
                return;
            }
            this.notebooks = list.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
            this.notebookNames = new Map(this.notebooks.map((nb) => [nb.id, nb.name]));
            this.renderNavPane();
        } catch (error) {
            logger.error("Failed to load notebooks:", error);
            showMessage(this.t("msgOperationFailed", {error: String(error)}), 5000, "error");
        }
    }

    private async loadTabContent(tab: ExplorerTabState): Promise<void> {
        if (this.destroyed) {
            return;
        }
        tab.loading = true;
        tab.error = null;
        this.renderAll();

        try {
            const loc = tab.location;
            if (loc.kind === "home") {
                tab.homeData = await this.fetchHomeData();
                tab.entries = [];
            } else if (loc.kind === "workspace") {
                tab.homeData = null;
                tab.entries = this.notebooks.map(api.notebookToEntry);
            } else if (loc.kind === "notebook") {
                tab.homeData = null;
                const nb = this.notebooks.find((n) => n.id === loc.notebookId);
                if (nb?.closed) {
                    tab.entries = [];
                    tab.error = this.t("notebookClosedTip");
                } else {
                    const res = await api.listDocsByPath(
                        loc.notebookId,
                        nb?.name || loc.notebookName,
                        "/",
                        this.settings.showHiddenDocs,
                    );
                    tab.entries = res.entries;
                }
            } else if (loc.kind === "doc") {
                tab.homeData = null;
                const res = await api.listDocsByPath(
                    loc.notebookId,
                    loc.notebookName,
                    loc.docPath,
                    this.settings.showHiddenDocs,
                );
                tab.entries = res.entries;
            } else if (loc.kind === "search") {
                tab.homeData = null;
                if (loc.recursive) {
                    tab.entries = await api.searchDocsRecursive(loc.query, loc.scope, this.notebookNames);
                } else {
                    const baseEntries = await this.fetchEntriesForScope(loc.scope);
                    tab.entries = filterEntriesLocal(baseEntries, loc.query);
                }
            }
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            logger.error("Failed to load tab content:", error);
            tab.error = msg;
            tab.entries = [];
        } finally {
            if (!this.destroyed) {
                tab.loading = false;
                // 若选中项已不存在则清理
                const validIds = new Set(this.getAllVisibleEntries(tab).map((e) => e.id));
                tab.selectedIds = tab.selectedIds.filter((id) => validIds.has(id));
                if (tab.selectionAnchorId && !validIds.has(tab.selectionAnchorId)) {
                    tab.selectionAnchorId = null;
                }
                this.syncOuterTabTitle();
                this.renderAll();
                void this.refreshDetailsForSelection();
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
            };
        });

        const [favoritesRes, recentRes] = await Promise.allSettled([
            api.getBookmarkDocs(this.notebookNames),
            api.getRecentDocs(this.settings.recentLimit, this.notebookNames),
        ]);

        return {
            quickAccess,
            favorites: favoritesRes.status === "fulfilled" ? favoritesRes.value : [],
            recent: recentRes.status === "fulfilled" ? recentRes.value : [],
        };
    }

    private getAllVisibleEntries(tab: ExplorerTabState): ExplorerEntry[] {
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
        return sortEntries(filtered, tab.sortField, tab.sortOrder, this.settings.foldersFirst);
    }

    private getSelectedEntries(): ExplorerEntry[] {
        const tab = this.getActiveTab();
        const visible = this.getAllVisibleEntries(tab);
        const byId = new Map(visible.map((e) => [e.id, e]));
        return tab.selectedIds
            .map((id) => byId.get(id))
            .filter((item): item is ExplorerEntry => Boolean(item));
    }

    private syncOuterTabTitle(): void {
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

    private renderAll(): void {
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

    // ==================== 1. 顶部 Win11 多标签栏 ====================

    private renderTabBar(): void {
        if (this.mode === "tab") {
            this.tabbarEl.classList.add("fn__none");
            this.tabbarEl.classList.remove(
                "de-tabbar--native",
                "de-tabbar--native-overlay",
                "de-tabbar--native-mac",
                "de-tabbar--native-custom",
            );
            this.tabbarEl.replaceChildren();
            return;
        }
        const isNativeWindow = this.mode === "window";
        const nativeMode = isNativeWindow ? this.nativeTitleBarMode : "none";
        const showTabs = this.settings.showTabBar;
        this.tabbarEl.classList.remove(
            "fn__none",
            "de-tabbar--native",
            "de-tabbar--native-overlay",
            "de-tabbar--native-mac",
            "de-tabbar--native-custom",
        );
        if (isNativeWindow) {
            this.tabbarEl.classList.add("de-tabbar--native", `de-tabbar--native-${nativeMode}`);
        }
        this.tabbarEl.replaceChildren();

        const tabsStrip = this.doc.createElement("div");
        tabsStrip.className = "de-tabbar__strip";

        if (showTabs) {
            for (const tab of this.tabs) {
                const isActive = tab.id === this.activeTabId;
                const isEntering = tab.id === this.lastAddedTabId;
                const tabEl = this.doc.createElement("div");
                tabEl.className = `de-tabbar__tab${isActive ? " de-tabbar__tab--active" : ""}${isEntering ? " de-tabbar__tab--enter" : ""}`;
                tabEl.title = this.getTabTitle(tab);

                const iconEl = createSvgIcon(this.doc, getLocationIcon(tab.location), "de-tabbar__icon");
                const titleEl = this.doc.createElement("span");
                titleEl.className = "de-tabbar__title";
                titleEl.textContent = this.getTabTitle(tab);

                tabEl.append(iconEl, titleEl);

                if (this.tabs.length > 1) {
                    const closeBtn = this.doc.createElement("button");
                    closeBtn.type = "button";
                    closeBtn.className = "de-tabbar__close";
                    closeBtn.title = this.t("closeTab");
                    closeBtn.setAttribute("aria-label", this.t("closeTab"));
                    closeBtn.appendChild(createSvgIcon(this.doc, "iconClose", "de-tabbar__close-icon"));
                    closeBtn.addEventListener("click", (ev) => {
                        ev.stopPropagation();
                        this.closeExplorerTab(tab.id);
                    });
                    tabEl.appendChild(closeBtn);
                }

                tabEl.addEventListener("click", () => {
                    this.activateExplorerTab(tab.id);
                });
                tabEl.addEventListener("auxclick", (ev) => {
                    if (ev.button === 1 && this.tabs.length > 1) {
                        ev.preventDefault();
                        this.closeExplorerTab(tab.id);
                    }
                });

                tabsStrip.appendChild(tabEl);
            }
            this.lastAddedTabId = null;

            const addBtn = this.doc.createElement("button");
            addBtn.type = "button";
            addBtn.className = "de-tabbar__add";
            addBtn.title = this.t("newTab");
            addBtn.setAttribute("aria-label", this.t("newTab"));
            addBtn.appendChild(createSvgIcon(this.doc, "iconAdd", "de-tabbar__add-icon"));
            addBtn.addEventListener("click", () => {
                this.openNewExplorerTab(this.getDefaultLocation());
            });
            tabsStrip.appendChild(addBtn);
        } else {
            const titleLabel = this.doc.createElement("div");
            titleLabel.className = "de-tabbar__window-title";
            titleLabel.appendChild(createSvgIcon(this.doc, "iconFolder", "de-tabbar__icon"));
            const text = this.doc.createElement("span");
            text.textContent = this.t("pluginTitle");
            titleLabel.appendChild(text);
            tabsStrip.appendChild(titleLabel);
        }

        this.tabbarEl.appendChild(tabsStrip);

        // 弹性空白拖动手柄：浮窗模式使用思源 resize__move，独立原生窗口使用 -webkit-app-region: drag
        const dragSpacer = this.doc.createElement("div");
        dragSpacer.className = isNativeWindow ? "de-tabbar__drag de-tabbar__drag--native" : "de-tabbar__drag resize__move";
        if (!isNativeWindow) {
            dragSpacer.addEventListener("dblclick", () => {
                this.onToggleMaximize?.();
                this.renderTabBar();
            });
        }
        this.tabbarEl.appendChild(dragSpacer);

        const controls = this.doc.createElement("div");
        controls.className = "de-tabbar__controls";

        if (isNativeWindow && this.onToggleAlwaysOnTop) {
            const pinned = this.isAlwaysOnTop?.() ?? false;
            const pinBtn = this.doc.createElement("button");
            pinBtn.type = "button";
            pinBtn.className = `de-tabbar__win-btn de-tabbar__win-btn--pin${pinned ? " de-tabbar__win-btn--active" : ""}`;
            const pinLabel = this.t(pinned ? "unpinWindow" : "pinWindow");
            pinBtn.title = pinLabel;
            pinBtn.setAttribute("aria-label", pinLabel);
            pinBtn.appendChild(createSvgIcon(this.doc, pinned ? "iconUnpin" : "iconPin", "de-tabbar__win-icon"));
            pinBtn.addEventListener("click", () => {
                this.onToggleAlwaysOnTop?.();
                this.renderTabBar();
            });
            controls.appendChild(pinBtn);
        }

        const renderCustomWindowButtons = !isNativeWindow || nativeMode === "custom";
        if (renderCustomWindowButtons) {
            if (isNativeWindow && this.onMinimizeWindow) {
                const minBtn = this.doc.createElement("button");
                minBtn.type = "button";
                minBtn.className = "de-tabbar__win-btn";
                minBtn.title = this.t("minimizeWindow");
                minBtn.setAttribute("aria-label", this.t("minimizeWindow"));
                minBtn.appendChild(createSvgIcon(this.doc, "iconMin", "de-tabbar__win-icon"));
                minBtn.addEventListener("click", () => {
                    this.onMinimizeWindow?.();
                });
                controls.appendChild(minBtn);
            }

            const maxBtn = this.doc.createElement("button");
            maxBtn.type = "button";
            maxBtn.className = "de-tabbar__win-btn";
            const maximized = this.isMaximized?.() ?? false;
            const maxLabel = this.t(maximized ? "restoreWindow" : "maximize");
            maxBtn.title = maxLabel;
            maxBtn.setAttribute("aria-label", maxLabel);
            maxBtn.appendChild(
                createSvgIcon(
                    this.doc,
                    maximized ? "iconFullscreenExit" : "iconMax",
                    maximized ? "de-tabbar__win-icon" : "de-tabbar__win-icon de-tabbar__win-icon--max",
                ),
            );
            maxBtn.addEventListener("click", () => {
                this.onToggleMaximize?.();
                this.renderTabBar();
            });

            const closeWinBtn = this.doc.createElement("button");
            closeWinBtn.type = "button";
            closeWinBtn.className = "de-tabbar__win-btn de-tabbar__win-btn--close";
            closeWinBtn.title = this.t("closeWindow");
            closeWinBtn.setAttribute("aria-label", this.t("closeWindow"));
            closeWinBtn.appendChild(createSvgIcon(this.doc, "iconClose", "de-tabbar__win-icon"));
            closeWinBtn.addEventListener("click", () => {
                this.onRequestClose?.();
            });

            controls.append(maxBtn, closeWinBtn);
        }

        if (controls.childElementCount > 0) {
            this.tabbarEl.appendChild(controls);
        }

        if (isNativeWindow && nativeMode === "overlay") {
            const overlaySpacer = this.doc.createElement("div");
            overlaySpacer.className = "de-tabbar__overlay-spacer";
            this.tabbarEl.appendChild(overlaySpacer);
        }
    }

    private getTabTitle(tab: ExplorerTabState): string {
        return getLocationLabel(tab.location, {
            home: this.t("home"),
            workspace: this.t("workspace"),
            searchPrefix: this.t("searchPrefix"),
        });
    }

    private openNewExplorerTab(location: ExplorerLocation): void {
        if (this.mode === "tab" && this.onOpenInNewWorkspaceTab) {
            this.onOpenInNewWorkspaceTab(location);
            return;
        }
        const nextTab = this.createTabState(location);
        this.tabs.push(nextTab);
        this.activeTabId = nextTab.id;
        this.lastAddedTabId = nextTab.id;
        this.pendingContentTransition = "tab";
        this.editingAddress = false;
        this.renamingId = null;
        this.renderAll();
        this.emitStateChange();
        void this.loadTabContent(nextTab);
    }

    private activateExplorerTab(tabId: string): void {
        if (this.activeTabId === tabId) {
            return;
        }
        this.activeTabId = tabId;
        this.pendingContentTransition = "tab";
        this.editingAddress = false;
        this.renamingId = null;
        this.syncOuterTabTitle();
        this.renderAll();
        this.emitStateChange();
        void this.refreshDetailsForSelection();
    }

    private closeExplorerTab(tabId: string): void {
        if (this.tabs.length <= 1) {
            return;
        }
        const idx = this.tabs.findIndex((t) => t.id === tabId);
        if (idx < 0) {
            return;
        }
        this.tabs.splice(idx, 1);
        if (this.activeTabId === tabId) {
            const nextIdx = Math.min(idx, this.tabs.length - 1);
            this.activeTabId = this.tabs[nextIdx].id;
            this.pendingContentTransition = "tab";
        }
        this.editingAddress = false;
        this.renamingId = null;
        this.syncOuterTabTitle();
        this.renderAll();
        this.emitStateChange();
        void this.refreshDetailsForSelection();
    }

    // ==================== 2. 导航与地址搜索栏 ====================

    private buildPersistentSearchBox(): void {
        this.searchBoxEl = this.doc.createElement("div");
        this.searchBoxEl.className = "de-search";

        const searchIcon = createSvgIcon(this.doc, "iconSearch", "de-search__icon");

        this.searchInputEl = this.doc.createElement("input");
        this.searchInputEl.type = "text";
        this.searchInputEl.className = "de-search__input";
        this.searchInputEl.addEventListener("compositionstart", () => {
            this.searchComposing = true;
        });
        this.searchInputEl.addEventListener("compositionend", () => {
            this.searchComposing = false;
            this.handleSearchInput(this.searchInputEl.value);
        });
        this.searchInputEl.addEventListener("input", () => {
            this.searchClearBtnEl.classList.toggle("fn__none", !this.searchInputEl.value);
            if (!this.searchComposing) {
                this.handleSearchInput(this.searchInputEl.value);
            }
        });
        this.searchInputEl.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter") {
                ev.preventDefault();
                this.triggerSearchImmediate(this.searchInputEl.value);
            } else if (ev.key === "Escape") {
                ev.preventDefault();
                ev.stopPropagation();
                this.clearSearch(false);
                this.shellEl.focus();
            }
        });

        this.searchClearBtnEl = this.doc.createElement("button");
        this.searchClearBtnEl.type = "button";
        this.searchClearBtnEl.className = "de-search__clear fn__none";
        this.searchClearBtnEl.title = this.t("clearSearch");
        this.searchClearBtnEl.setAttribute("aria-label", this.t("clearSearch"));
        this.searchClearBtnEl.appendChild(createSvgIcon(this.doc, "iconClose", "de-search__clear-icon"));
        this.searchClearBtnEl.addEventListener("mousedown", (ev) => {
            // 阻止 mousedown 夺取输入框焦点
            ev.preventDefault();
        });
        this.searchClearBtnEl.addEventListener("click", () => {
            this.clearSearch(true);
        });

        this.searchModeBtnEl = this.doc.createElement("button");
        this.searchModeBtnEl.type = "button";
        this.searchModeBtnEl.className = "de-search__mode";
        this.searchModeBtnEl.addEventListener("click", () => {
            const tab = this.getActiveTab();
            tab.searchRecursive = !tab.searchRecursive;
            this.emitStateChange();
            if (tab.searchQuery.trim()) {
                this.triggerSearchImmediate(tab.searchQuery);
            } else {
                this.syncSearchBox();
            }
        });

        // 清除按钮放在递归搜索模式切换按钮前面
        this.searchBoxEl.append(
            searchIcon,
            this.searchInputEl,
            this.searchClearBtnEl,
            this.searchModeBtnEl,
        );
    }

    private syncSearchBox(): void {
        if (!this.searchInputEl || !this.searchClearBtnEl || !this.searchModeBtnEl) {
            return;
        }
        const tab = this.getActiveTab();
        const scopeLabel =
            tab.location.kind === "home" || tab.location.kind === "workspace"
                ? this.t("searchScopeAll")
                : getLocationLabel(
                    tab.location.kind === "search" ? tab.location.scope : tab.location,
                    {
                        home: this.t("home"),
                        workspace: this.t("workspace"),
                        searchPrefix: this.t("searchPrefix"),
                    },
                );
        this.searchInputEl.placeholder = this.t("searchPlaceholder", {scope: scopeLabel});
        if (this.doc.activeElement !== this.searchInputEl) {
            this.searchInputEl.value = tab.searchQuery;
        }
        this.searchClearBtnEl.classList.toggle("fn__none", !this.searchInputEl.value && !tab.searchQuery);
        this.searchModeBtnEl.classList.toggle("is-active", tab.searchRecursive);
        this.searchModeBtnEl.title = this.t(tab.searchRecursive ? "searchModeRecursive" : "searchModeLocal");
        this.searchModeBtnEl.setAttribute("aria-label", this.searchModeBtnEl.title);
        this.searchModeBtnEl.replaceChildren(
            createSvgIcon(this.doc, tab.searchRecursive ? "iconListTree" : "iconFilter", "de-search__mode-icon"),
        );
    }

    private renderNavBar(): void {
        const tab = this.getActiveTab();
        this.navbarMainEl.replaceChildren();

        const navBtns = this.doc.createElement("div");
        navBtns.className = "de-navbar__actions";

        const backBtn = this.createNavButton("iconLeft", this.t("back"), !canGoBack(tab.historyIndex), () => {
            this.goBack();
        });
        const forwardBtn = this.createNavButton(
            "iconRight",
            this.t("forward"),
            !canGoForward(tab.history, tab.historyIndex),
            () => {
                this.goForward();
            },
        );
        const historyBtn = this.createNavButton(
            "iconDown",
            this.t("history"),
            tab.history.length <= 1,
            (btn) => {
                void this.openHistoryMenu(btn);
            },
            true,
        );

        const parentLoc = getParentLocation(tab.location);
        const upBtn = this.createNavButton("iconUp", this.t("upLevel"), !parentLoc, () => {
            this.goUp();
        });
        const refreshBtn = this.createNavButton("iconRefresh", this.t("refresh"), false, () => {
            void this.refreshActiveTab();
        });

        navBtns.append(backBtn, forwardBtn, historyBtn, upBtn, refreshBtn);

        // 面包屑 / 地址编辑栏
        const addressEl = this.doc.createElement("div");
        addressEl.className = `de-address${this.editingAddress ? " de-address--editing" : ""}`;

        if (this.editingAddress) {
            const input = this.doc.createElement("input");
            input.type = "text";
            input.className = "de-address__input";
            input.placeholder = this.t("addressPlaceholder");
            input.value = this.editingAddressDraft ?? this.formatLocationPathString(tab.location);

            const submitBtn = this.doc.createElement("button");
            submitBtn.type = "button";
            submitBtn.className = "de-address__submit";
            submitBtn.title = this.t("addressGo");
            submitBtn.setAttribute("aria-label", this.t("addressGo"));
            submitBtn.appendChild(createSvgIcon(this.doc, "iconRight", "de-address__submit-icon"));

            const suggestList = this.doc.createElement("div");
            suggestList.className = "de-address-suggest fn__none";

            interface AddressSuggestion {
                label: string;
                hint: string;
                fillValue: string;
                iconValue?: string;
                defaultIconKind?: FileTreeDefaultIconKind;
                location?: ExplorerLocation;
            }

            let canceled = false;
            let submitted = false;
            let composing = false;
            let suggestSeq = 0;
            let suggestions: AddressSuggestion[] = [];
            let activeSuggestIdx = -1;
            const dirCache = new Map<string, ExplorerEntry[]>();

            const hideSuggestions = (): void => {
                suggestions = [];
                activeSuggestIdx = -1;
                suggestList.replaceChildren();
                suggestList.classList.add("fn__none");
            };

            const applyActiveSuggestClass = (): void => {
                const items = suggestList.querySelectorAll<HTMLElement>(".de-address-suggest__item");
                items.forEach((itemEl, idx) => {
                    itemEl.classList.toggle("is-active", idx === activeSuggestIdx);
                });
            };

            const commitNavigation = (value: string, directLocation?: ExplorerLocation): void => {
                submitted = true;
                hideSuggestions();
                this.editingAddressDraft = value;
                if (directLocation) {
                    this.editingAddress = false;
                    this.editingAddressDraft = null;
                    void this.navigateTo(directLocation);
                    return;
                }
                void this.navigateByPathString(value);
            };

            const renderSuggestions = (items: AddressSuggestion[], seq: number): void => {
                if (seq !== suggestSeq || !input.isConnected) {
                    return;
                }
                suggestions = items.slice(0, 12);
                activeSuggestIdx = -1;
                suggestList.replaceChildren();
                if (suggestions.length === 0) {
                    suggestList.classList.add("fn__none");
                    return;
                }
                suggestions.forEach((item, idx) => {
                    const row = this.doc.createElement("button");
                    row.type = "button";
                    row.className = "de-address-suggest__item";
                    row.appendChild(
                        renderFileTreeIconElement(
                            this.doc,
                            item.iconValue,
                            item.defaultIconKind ?? "file",
                            "de-address-suggest__icon",
                        ),
                    );
                    const labelEl = this.doc.createElement("span");
                    labelEl.className = "de-address-suggest__label";
                    labelEl.textContent = item.label;
                    const hintEl = this.doc.createElement("span");
                    hintEl.className = "de-address-suggest__hint";
                    hintEl.textContent = item.hint;
                    row.append(labelEl, hintEl);

                    row.addEventListener("mousedown", (ev) => {
                        ev.preventDefault();
                    });
                    row.addEventListener("mouseenter", () => {
                        activeSuggestIdx = idx;
                        applyActiveSuggestClass();
                    });
                    row.addEventListener("click", (ev) => {
                        ev.stopPropagation();
                        commitNavigation(item.fillValue, item.location);
                    });
                    suggestList.appendChild(row);
                });
                suggestList.classList.remove("fn__none");
            };

            const listDirCached = async (notebookId: string, notebookName: string, path: string): Promise<ExplorerEntry[]> => {
                const key = `${notebookId}:${path}`;
                const cached = dirCache.get(key);
                if (cached) {
                    return cached;
                }
                const res = await api.listDocsByPath(notebookId, notebookName, path, this.settings.showHiddenDocs);
                dirCache.set(key, res.entries);
                return res.entries;
            };

            const refreshSuggestions = async (rawValue: string): Promise<void> => {
                const seq = ++suggestSeq;
                const clean = rawValue.replaceAll("\\", "/").trimStart();
                const trailingSlash = clean.endsWith("/");
                const parsed = parseAddressInput(clean, {
                    home: this.t("home"),
                    workspace: this.t("workspace"),
                    thisWorkspace: this.t("thisWorkspace"),
                });

                if (parsed.kind === "doc-id") {
                    hideSuggestions();
                    return;
                }

                if (parsed.kind === "home" || parsed.kind === "workspace") {
                    const nbItems: AddressSuggestion[] = this.notebooks.map((nb) => ({
                        label: nb.name,
                        hint: `/${nb.name}`,
                        fillValue: `/${nb.name}/`,
                        iconValue: nb.icon,
                        defaultIconKind: nb.closed ? "lock" : "notebook",
                        location: {kind: "notebook", notebookId: nb.id, notebookName: nb.name},
                    }));
                    renderSuggestions(nbItems, seq);
                    return;
                }

                const segs = parsed.segments;
                if (segs.length === 1 && !trailingSlash) {
                    const q = segs[0].toLowerCase();
                    const candidates: AddressSuggestion[] = [
                        {
                            label: this.t("home"),
                            hint: "/",
                            fillValue: "/",
                            defaultIconKind: "folder",
                            location: {kind: "home"},
                        },
                        {
                            label: this.t("workspace"),
                            hint: `/${this.t("workspace")}`,
                            fillValue: `/${this.t("workspace")}`,
                            defaultIconKind: "notebook",
                            location: {kind: "workspace"},
                        },
                        ...this.notebooks.map((nb) => ({
                            label: nb.name,
                            hint: `/${nb.name}`,
                            fillValue: `/${nb.name}/`,
                            iconValue: nb.icon,
                            defaultIconKind: (nb.closed ? "lock" : "notebook") as FileTreeDefaultIconKind,
                            location: {kind: "notebook", notebookId: nb.id, notebookName: nb.name} as ExplorerLocation,
                        })),
                    ];
                    renderSuggestions(
                        candidates.filter((c) => c.label.toLowerCase().includes(q) || c.hint.toLowerCase().includes(q)),
                        seq,
                    );
                    return;
                }

                const nbSeg = segs[0].toLowerCase();
                const nb = this.notebooks.find(
                    (n) => n.name.toLowerCase() === nbSeg || n.id.toLowerCase() === nbSeg,
                );
                if (!nb || nb.closed) {
                    hideSuggestions();
                    return;
                }

                const parentSegs = trailingSlash ? segs.slice(1) : segs.slice(1, -1);
                const partial = trailingSlash ? "" : (segs[segs.length - 1] ?? "").toLowerCase();
                let currentPath = "/";
                for (const seg of parentSegs) {
                    const children = await listDirCached(nb.id, nb.name, currentPath);
                    const matched = children.find(
                        (e) => e.name.toLowerCase() === seg.toLowerCase() || e.id.toLowerCase() === seg.toLowerCase(),
                    );
                    if (!matched) {
                        hideSuggestions();
                        return;
                    }
                    currentPath = matched.path;
                }

                const entries = await listDirCached(nb.id, nb.name, currentPath);
                const matchedEntries = entries
                    .filter((entry) => !partial || entry.name.toLowerCase().includes(partial))
                    .map<AddressSuggestion>((entry) => {
                        const fullPath = `/${formatFullHPath(nb.name, entry.hPath)}`;
                        return {
                            label: entry.name,
                            hint: fullPath,
                            fillValue: entry.subFileCount > 0 ? `${fullPath}/` : fullPath,
                            iconValue: entry.icon,
                            defaultIconKind: entry.subFileCount > 0 ? "folder" : "file",
                            location: {
                                kind: "doc",
                                notebookId: nb.id,
                                notebookName: nb.name,
                                docId: entry.id,
                                docPath: entry.path,
                                docName: entry.name,
                                hPath: entry.hPath,
                            },
                        };
                    });
                renderSuggestions(matchedEntries, seq);
            };

            input.addEventListener("compositionstart", () => {
                composing = true;
            });
            input.addEventListener("compositionend", () => {
                composing = false;
                void refreshSuggestions(input.value);
            });
            input.addEventListener("input", () => {
                this.editingAddressDraft = input.value;
                if (!composing) {
                    void refreshSuggestions(input.value);
                }
            });
            input.addEventListener("keydown", (ev) => {
                if (ev.key === "Escape") {
                    ev.preventDefault();
                    ev.stopPropagation();
                    canceled = true;
                    hideSuggestions();
                    this.editingAddress = false;
                    this.editingAddressDraft = null;
                    this.renderNavBar();
                    this.shellEl.focus();
                } else if (ev.key === "ArrowDown" && suggestions.length > 0) {
                    ev.preventDefault();
                    activeSuggestIdx = (activeSuggestIdx + 1) % suggestions.length;
                    applyActiveSuggestClass();
                } else if (ev.key === "ArrowUp" && suggestions.length > 0) {
                    ev.preventDefault();
                    activeSuggestIdx = activeSuggestIdx <= 0 ? suggestions.length - 1 : activeSuggestIdx - 1;
                    applyActiveSuggestClass();
                } else if (ev.key === "Tab" && suggestions.length > 0) {
                    ev.preventDefault();
                    const chosen = suggestions[activeSuggestIdx >= 0 ? activeSuggestIdx : 0];
                    if (chosen) {
                        input.value = chosen.fillValue;
                        this.editingAddressDraft = chosen.fillValue;
                        const len = input.value.length;
                        input.setSelectionRange?.(len, len);
                        void refreshSuggestions(input.value);
                    }
                } else if (ev.key === "Enter") {
                    if (composing || ev.isComposing) {
                        return;
                    }
                    ev.preventDefault();
                    const selected = activeSuggestIdx >= 0 ? suggestions[activeSuggestIdx] : undefined;
                    if (selected) {
                        commitNavigation(selected.fillValue, selected.location);
                    } else {
                        commitNavigation(input.value);
                    }
                }
            });
            submitBtn.addEventListener("mousedown", (ev) => {
                ev.preventDefault();
            });
            submitBtn.addEventListener("click", (ev) => {
                ev.stopPropagation();
                commitNavigation(input.value);
            });
            input.addEventListener("blur", () => {
                if (!canceled && !submitted && this.editingAddress) {
                    hideSuggestions();
                    this.editingAddress = false;
                    this.editingAddressDraft = null;
                    this.renderNavBar();
                }
            });

            addressEl.append(input, submitBtn, suggestList);
            queueMicrotask(() => {
                input.focus();
                input.select();
                void refreshSuggestions(input.value);
            });
        } else {
            const leadIcon = createSvgIcon(this.doc, getLocationIcon(tab.location), "de-address__lead-icon");
            leadIcon.addEventListener("click", (ev) => {
                ev.stopPropagation();
                this.editingAddress = true;
                this.editingAddressDraft = null;
                this.renderNavBar();
            });
            addressEl.appendChild(leadIcon);

            const crumbs = this.doc.createElement("div");
            crumbs.className = "de-breadcrumbs";
            const segments = buildBreadcrumbSegments(tab.location, {
                home: this.t("home"),
                workspace: this.t("workspace"),
                searchPrefix: this.t("searchPrefix"),
            });

            segments.forEach((seg, index) => {
                const segBtn = this.doc.createElement("button");
                segBtn.type = "button";
                segBtn.className = `de-breadcrumb__btn${seg.isCurrent ? " de-breadcrumb__btn--current" : ""}`;
                segBtn.textContent = seg.label;
                segBtn.addEventListener("click", (ev) => {
                    ev.stopPropagation();
                    if (!seg.isCurrent) {
                        void this.navigateTo(seg.location);
                    } else {
                        this.editingAddress = true;
                        this.editingAddressDraft = null;
                        this.renderNavBar();
                    }
                });
                crumbs.appendChild(segBtn);

                if (seg.childrenScope) {
                    const sepBtn = this.doc.createElement("button");
                    sepBtn.type = "button";
                    sepBtn.className = "de-breadcrumb__sep";
                    sepBtn.setAttribute("data-menu", "true");
                    sepBtn.appendChild(createSvgIcon(this.doc, "iconRight", "de-breadcrumb__sep-icon"));
                    sepBtn.addEventListener("click", (ev) => {
                        ev.stopPropagation();
                        void this.openBreadcrumbChildrenMenu(sepBtn, seg);
                    });
                    crumbs.appendChild(sepBtn);
                } else if (index < segments.length - 1) {
                    const sep = createSvgIcon(this.doc, "iconRight", "de-breadcrumb__sep-icon");
                    crumbs.appendChild(sep);
                }
            });

            addressEl.appendChild(crumbs);
            addressEl.addEventListener("click", (ev) => {
                if (ev.target === addressEl || ev.target === crumbs) {
                    this.editingAddress = true;
                    this.editingAddressDraft = null;
                    this.renderNavBar();
                }
            });
        }

        this.navbarMainEl.append(navBtns, addressEl);
        this.syncSearchBox();
    }

    private createNavButton(
        iconId: string,
        title: string,
        disabled: boolean,
        onClick: (btn: HTMLButtonElement) => void,
        isMenuTrigger = false,
    ): HTMLButtonElement {
        const btn = this.doc.createElement("button");
        btn.type = "button";
        btn.className = "de-navbar__btn";
        btn.title = title;
        btn.setAttribute("aria-label", title);
        if (isMenuTrigger) {
            btn.setAttribute("data-menu", "true");
        }
        btn.disabled = disabled;
        btn.appendChild(createSvgIcon(this.doc, iconId, "de-navbar__icon"));
        btn.addEventListener("click", (ev) => {
            if (isMenuTrigger) {
                ev.stopPropagation();
            }
            if (!btn.disabled) {
                onClick(btn);
            }
        });
        return btn;
    }

    private formatLocationPathString(location: ExplorerLocation): string {
        if (location.kind === "home") {
            return "/";
        }
        if (location.kind === "workspace") {
            return `/${this.t("workspace")}`;
        }
        if (location.kind === "notebook") {
            return `/${location.notebookName}`;
        }
        if (location.kind === "doc") {
            const full = formatFullHPath(location.notebookName, location.hPath);
            return full.startsWith("/") ? full : `/${full}`;
        }
        return this.formatLocationPathString(location.scope);
    }

    private async navigateByPathString(raw: string): Promise<boolean> {
        const failWithKeepEdit = (): false => {
            showMessage(this.t("msgAddressNotFound", {path: raw}), 4000, "error");
            this.editingAddress = true;
            this.editingAddressDraft = raw;
            this.renderNavBar();
            return false;
        };

        const parsed = parseAddressInput(raw, {
            home: this.t("home"),
            workspace: this.t("workspace"),
            thisWorkspace: this.t("thisWorkspace"),
        });

        if (parsed.kind === "home") {
            this.editingAddress = false;
            this.editingAddressDraft = null;
            await this.navigateTo({kind: "home"});
            return true;
        }
        if (parsed.kind === "workspace") {
            this.editingAddress = false;
            this.editingAddressDraft = null;
            await this.navigateTo({kind: "workspace"});
            return true;
        }
        if (parsed.kind === "doc-id") {
            const foundById = await api.getDocEntryById(parsed.docId, this.notebookNames);
            if (!foundById) {
                return failWithKeepEdit();
            }
            this.editingAddress = false;
            this.editingAddressDraft = null;
            await this.navigateTo({
                kind: "doc",
                notebookId: foundById.notebookId,
                notebookName: foundById.notebookName,
                docId: foundById.id,
                docPath: foundById.path,
                docName: foundById.name,
                hPath: foundById.hPath,
            });
            return true;
        }

        const parts = parsed.segments;
        if (parts.length === 0) {
            this.editingAddress = false;
            this.editingAddressDraft = null;
            await this.navigateTo({kind: "home"});
            return true;
        }

        const nbSeg = parts[0].toLowerCase();
        const nb = this.notebooks.find(
            (n) => n.name.toLowerCase() === nbSeg || n.id.toLowerCase() === nbSeg,
        );
        if (!nb) {
            return failWithKeepEdit();
        }
        if (parts.length === 1 || nb.closed) {
            this.editingAddress = false;
            this.editingAddressDraft = null;
            await this.navigateTo({
                kind: "notebook",
                notebookId: nb.id,
                notebookName: nb.name,
            });
            return true;
        }

        let currentPath = "/";
        let matched: ExplorerEntry | null = null;
        for (let i = 1; i < parts.length; i++) {
            const targetSeg = parts[i].toLowerCase();
            const res = await api.listDocsByPath(nb.id, nb.name, currentPath, this.settings.showHiddenDocs);
            const found = res.entries.find(
                (entry) =>
                    stripSyExt(entry.name).toLowerCase() === targetSeg
                    || entry.id.toLowerCase() === targetSeg,
            );
            if (!found) {
                matched = null;
                break;
            }
            matched = found;
            currentPath = found.path;
        }

        if (!matched) {
            const fallbackHPath = `/${parts.slice(1).join("/")}`;
            matched = await api.findDocEntryByHPath(nb.id, fallbackHPath, this.notebookNames);
        }

        if (!matched) {
            return failWithKeepEdit();
        }

        this.editingAddress = false;
        this.editingAddressDraft = null;
        await this.navigateTo({
            kind: "doc",
            notebookId: nb.id,
            notebookName: nb.name,
            docId: matched.id,
            docPath: matched.path,
            docName: matched.name,
            hPath: matched.hPath,
        });
        return true;
    }

    private async openHistoryMenu(anchor: HTMLElement): Promise<void> {
        const tab = this.getActiveTab();
        const labels = {
            home: this.t("home"),
            workspace: this.t("workspace"),
            searchPrefix: this.t("searchPrefix"),
        };
        const docIcons = await this.loadHistoryDocIcons(tab.history);
        const items = tab.history
            .map((loc, idx) => ({loc, idx}))
            .reverse()
            .map(({loc, idx}) => ({
                iconHTML: this.buildLocationIconHTML(loc, docIcons),
                label: getLocationLabel(loc, labels),
                checked: idx === tab.historyIndex,
                click: () => {
                    tab.historyIndex = idx;
                    tab.location = loc;
                    tab.selectedIds = [];
                    tab.selectionAnchorId = null;
                    this.emitStateChange();
                    void this.loadTabContent(tab);
                },
            }));
        openPopupMenuAtElement(anchor, items, "docs-explorer-history-menu");
    }

    /** 批量读取历史记录中文档的图标，失败时统一回退思源默认图标。 */
    private async loadHistoryDocIcons(history: ExplorerLocation[]): Promise<Map<string, string>> {
        const docIds = history.flatMap((loc) => (loc.kind === "doc" ? [loc.docId] : []));
        if (docIds.length === 0) {
            return new Map();
        }
        try {
            return await api.getDocIcons(docIds);
        } catch (error) {
            logger.warn("History menu icon lookup failed, using default icons:", error);
            return new Map();
        }
    }

    /** 菜单项图标：文档使用自身图标，缺失时按思源设置回退默认图标。 */
    private buildLocationIconHTML(location: ExplorerLocation, docIcons: Map<string, string>): string {
        if (location.kind === "doc") {
            return renderMenuIconHTML(this.doc, docIcons.get(location.docId), "file", location.docId);
        }
        if (location.kind === "notebook") {
            const nb = this.notebooks.find((item) => item.id === location.notebookId);
            return renderMenuIconHTML(
                this.doc,
                nb?.icon,
                nb?.closed && nb?.encrypted ? "lock" : "notebook",
                nb?.id,
            );
        }
        return createSvgIcon(this.doc, getLocationIcon(location), "b3-menu__icon").outerHTML;
    }

    /** 在文档树定位：独立窗口经通信桥交由主窗口执行；主窗内先展开文档树侧边栏，dialog 形态再关闭对话框。 */
    private async revealInDocTree(id: string): Promise<void> {
        if (this.onRevealInDocTree) {
            await this.onRevealInDocTree(id);
            return;
        }
        this.ensureFileTreeDockOpen();
        try {
            await expandDocTree({id, isSetCurrent: true});
        } finally {
            if (this.mode === "dialog") {
                this.onRequestClose?.();
            }
        }
    }

    /** 文档树停靠栏被收起或不是当前停靠页时，按思源原生逻辑展开（不会收起已展开的文档树）。 */
    private ensureFileTreeDockOpen(): void {
        try {
            const win = this.doc.defaultView as (Window & SiyuanLayoutWindow) | null;
            const layout = win?.siyuan?.layout;
            const dock = [layout?.leftDock, layout?.rightDock, layout?.bottomDock].find(
                (item) => item?.data?.file,
            );
            if (!dock) {
                return;
            }
            const dockItem = this.doc.querySelector<HTMLElement>('.dock__item[data-type="file"]');
            if (dockItem && !dockItem.classList.contains("dock__item--active")) {
                // 文档树不是当前停靠页：按原生逻辑激活并展开，避免对已激活项调用 toggle 反而收起
                dock.toggleModel?.("file", false, false);
            }
            // 面板被手动收起或浮窗未浮出时恢复显示
            dock.togglePanel?.(true);
            dock.showDock?.(true);
        } catch (error) {
            logger.warn("File tree dock reveal failed:", error);
        }
    }

    private async openBreadcrumbChildrenMenu(anchor: HTMLElement, seg: BreadcrumbSegment): Promise<void> {
        const scope = seg.childrenScope;
        if (!scope) {
            return;
        }
        try {
            let items: Array<{icon?: string; iconHTML?: string; label: string; click: () => void}> = [];
            if (scope.kind === "workspace") {
                items = this.notebooks.map((nb) => ({
                    iconHTML: renderMenuIconHTML(
                        this.doc,
                        nb.icon,
                        nb.closed && nb.encrypted ? "lock" : "notebook",
                        nb.id,
                    ),
                    label: nb.closed ? `${nb.name} (${this.t("typeNotebookClosed")})` : nb.name,
                    click: () => {
                        void this.navigateTo({
                            kind: "notebook",
                            notebookId: nb.id,
                            notebookName: nb.name,
                        });
                    },
                }));
            } else if (scope.notebookId) {
                const nb = this.notebooks.find((n) => n.id === scope.notebookId);
                if (nb && !nb.closed) {
                    const res = await api.listDocsByPath(
                        nb.id,
                        nb.name,
                        scope.docPath || "/",
                        this.settings.showHiddenDocs,
                    );
                    items = res.entries.map((entry) => ({
                        iconHTML: renderMenuIconHTML(
                            this.doc,
                            entry.icon,
                            entry.subFileCount > 0 ? "folder" : "file",
                            entry.id,
                        ),
                        label: entry.name,
                        click: () => {
                            void this.navigateTo({
                                kind: "doc",
                                notebookId: entry.notebookId,
                                notebookName: entry.notebookName,
                                docId: entry.id,
                                docPath: entry.path,
                                docName: entry.name,
                                hPath: entry.hPath,
                            });
                        },
                    }));
                }
            }
            if (items.length === 0) {
                items = [{label: this.t("emptyFolder"), click: () => {}}];
            }
            openPopupMenuAtElement(anchor, items, "docs-explorer-crumb-menu");
        } catch (error) {
            logger.warn("Breadcrumb children load failed:", error);
        }
    }

    private handleSearchInput(value: string): void {
        const tab = this.getActiveTab();
        tab.searchQuery = value;
        if (this.searchDebounceTimer !== null) {
            window.clearTimeout(this.searchDebounceTimer);
            this.searchDebounceTimer = null;
        }

        if (!value.trim()) {
            this.clearSearch();
            return;
        }

        if (!tab.searchRecursive) {
            // 仅当前层实时过滤：直接本地重渲染，不发起内核请求
            this.renderMainPane();
            this.renderStatusBar();
            this.emitStateChange();
            return;
        }

        this.searchDebounceTimer = window.setTimeout(() => {
            this.searchDebounceTimer = null;
            this.triggerSearchImmediate(value);
        }, 280);
    }

    private triggerSearchImmediate(rawQuery: string): void {
        const tab = this.getActiveTab();
        const query = rawQuery.trim();
        tab.searchQuery = rawQuery;
        if (!query) {
            this.clearSearch();
            return;
        }
        const scope = tab.location.kind === "search" ? tab.location.scope : tab.location;
        if (!tab.searchRecursive) {
            if (tab.location.kind === "search") {
                tab.location = scope;
                this.emitStateChange();
                void this.loadTabContent(tab);
            } else {
                this.emitStateChange();
                this.renderMainPane();
                this.renderStatusBar();
            }
            return;
        }

        const nextLocation: ExplorerLocation = {
            kind: "search",
            query,
            recursive: true,
            scope,
        };
        if (tab.location.kind === "search") {
            tab.location = nextLocation;
            tab.history[tab.historyIndex] = nextLocation;
        } else {
            const pushed = pushTabHistory(tab.history, tab.historyIndex, nextLocation);
            tab.history = pushed.history;
            tab.historyIndex = pushed.historyIndex;
            tab.location = nextLocation;
        }
        this.emitStateChange();
        void this.loadTabContent(tab);
    }

    private clearSearch(keepFocus = false): void {
        const tab = this.getActiveTab();
        if (this.searchDebounceTimer !== null) {
            window.clearTimeout(this.searchDebounceTimer);
            this.searchDebounceTimer = null;
        }
        tab.searchQuery = "";
        if (this.searchInputEl) {
            this.searchInputEl.value = "";
        }
        if (this.searchClearBtnEl) {
            this.searchClearBtnEl.classList.add("fn__none");
        }
        if (keepFocus) {
            this.searchInputEl?.focus();
        }
        if (tab.location.kind === "search") {
            const backScope = tab.location.scope;
            tab.location = backScope;
            this.emitStateChange();
            void this.loadTabContent(tab);
        } else {
            this.emitStateChange();
            this.renderNavBar();
            this.renderMainPane();
            this.renderStatusBar();
        }
    }

    // ==================== 3. Win11 命令栏 ====================

    private renderCommandBar(): void {
        const tab = this.getActiveTab();
        const selected = this.getSelectedEntries();
        const selectedDocs = selected.filter((e) => e.kind === "doc");
        const single = selected.length === 1 ? selected[0] : null;
        const canCreateDoc = this.canCreateDocInCurrentLocation();

        this.cmdbarEl.replaceChildren();

        const leftGroup = this.doc.createElement("div");
        leftGroup.className = "de-cmdbar__group";

        // 新建下拉按钮
        const newBtn = this.doc.createElement("button");
        newBtn.type = "button";
        newBtn.className = "de-cmdbar__btn de-cmdbar__btn--primary";
        newBtn.setAttribute("data-menu", "true");
        newBtn.appendChild(createSvgIcon(this.doc, "iconAdd", "de-cmdbar__icon"));
        const newLabel = this.doc.createElement("span");
        newLabel.textContent = this.t("newItem");
        newBtn.appendChild(newLabel);
        newBtn.appendChild(createSvgIcon(this.doc, "iconDown", "de-cmdbar__caret"));
        newBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            const items = [
                {
                    icon: "iconAddDoc",
                    label: this.t("newDoc"),
                    disabled: !canCreateDoc,
                    click: () => void this.promptCreateDoc(),
                },
                {
                    icon: "iconAddDoc",
                    label: this.t("newSubDoc"),
                    disabled: !(single && single.kind === "doc"),
                    click: () => {
                        if (single && single.kind === "doc") {
                            void this.promptCreateDoc(single);
                        }
                    },
                },
                {type: "separator" as const},
                {
                    icon: "iconNewNoteBook",
                    label: this.t("newNotebook"),
                    click: () => void this.promptCreateNotebook(),
                },
            ];
            openPopupMenuAtElement(newBtn, items, "docs-explorer-new-menu");
        });
        leftGroup.appendChild(newBtn);

        leftGroup.appendChild(this.createCmdSeparator());

        const undoAction = this.undoManager.peek();
        const undoTitle = undoAction
            ? `${this.t("undoWithAction", {action: undoAction.label})} (Ctrl+Z)`
            : `${this.t("undo")} (Ctrl+Z)`;

        // 剪切、复制、粘贴、重命名、打开、复制链接、撤销、删除
        leftGroup.append(
            this.createCmdIconBtn("iconCut", this.t("cut"), selectedDocs.length === 0, () => {
                this.setClipboard("cut", selectedDocs);
            }),
            this.createCmdIconBtn("iconCopy", this.t("copy"), selectedDocs.length === 0, () => {
                this.setClipboard("copy", selectedDocs);
            }),
            this.createCmdIconBtn(
                "iconPaste",
                this.t("paste"),
                !this.canPaste() || !canCreateDoc,
                () => {
                    void this.pasteItems();
                },
            ),
            this.createCmdIconBtn(
                "iconEdit",
                this.t("rename"),
                !(single && (single.kind === "doc" || !single.closed)),
                () => {
                    if (single) {
                        this.startRename(single);
                    }
                },
            ),
            (() => {
                const primaryOpen = this.getPrimaryOpenMeta();
                return this.createCmdIconBtn(
                    primaryOpen.icon,
                    this.t("openDocWithMode", {mode: primaryOpen.label}),
                    !(single && single.kind === "doc"),
                    () => {
                        if (single && single.kind === "doc") {
                            this.openDocInSiYuan(single, primaryOpen.mode);
                        }
                    },
                );
            })(),
            this.createCmdIconBtn(
                "iconLink",
                this.t("copyLink"),
                !(single && single.kind === "doc"),
                () => {
                    if (single && single.kind === "doc") {
                        void this.copyEntriesAs([single], "protocolMd");
                    }
                },
            ),
            this.createCmdIconBtn(
                "iconUndo",
                undoTitle,
                !undoAction || this.undoing,
                () => {
                    void this.performUndo();
                },
            ),
            this.createCmdIconBtn(
                "iconTrashcan",
                this.t("delete"),
                selectedDocs.length === 0,
                () => {
                    void this.deleteDocs(selectedDocs);
                },
                true,
            ),
        );

        leftGroup.appendChild(this.createCmdSeparator());

        const actions = this.buildContextMenuActions();

        // 排序菜单按钮
        const sortBtn = this.createCmdTextBtn("iconSort", this.t("sortMenu"), true, () => {
            openPopupMenuAtElement(
                sortBtn,
                buildSortSubmenu(tab.sortField, tab.sortOrder, tab.groupBy, actions),
                "docs-explorer-sort-menu",
            );
        }, true);

        // 视图菜单按钮
        const viewBtn = this.createCmdTextBtn("iconLayoutGrid", this.t("viewMenu"), true, () => {
            openPopupMenuAtElement(
                viewBtn,
                buildViewSubmenu(tab.viewMode, tab.compactMode, actions),
                "docs-explorer-view-menu",
            );
        }, true);

        // 更多操作菜单
        const moreBtn = this.createCmdIconBtn("iconMore", this.t("moreMenu"), false, () => {
            openPopupMenuAtElement(
                moreBtn,
                [
                    {
                        icon: "iconSelectAll",
                        label: this.t("selectAll"),
                        accelerator: "Ctrl+A",
                        click: () => this.selectAll(),
                    },
                    {
                        icon: "iconCheck",
                        label: this.t("invertSelection"),
                        click: () => this.invertSelection(),
                    },
                    {type: "separator"},
                    {
                        icon: "iconFocus",
                        label: this.t("locateInFileTree"),
                        disabled: !(single && single.kind === "doc"),
                        click: () => {
                            if (single && single.kind === "doc") {
                                void this.revealInDocTree(single.id);
                            }
                        },
                    },
                    {type: "separator"},
                    {
                        icon: "iconSettings",
                        label: this.t("openSettings"),
                        click: () => this.onOpenSettings(),
                    },
                ],
                "docs-explorer-more-menu",
            );
        }, false, true);

        const multiSelectBtn = this.createCmdIconBtn(
            "iconCheck",
            this.t("multiSelectMode"),
            false,
            () => {
                this.touchMultiSelectMode = !this.touchMultiSelectMode;
                this.renderCommandBar();
            },
        );
        if (this.touchMultiSelectMode) {
            multiSelectBtn.classList.add("is-active");
        }

        leftGroup.append(sortBtn, viewBtn, multiSelectBtn, moreBtn);

        const rightGroup = this.doc.createElement("div");
        rightGroup.className = "de-cmdbar__group";
        const detailsBtn = this.createCmdTextBtn(
            "iconPanelRight",
            this.t("detailsPane"),
            false,
            () => {
                this.showDetailsPane = !this.showDetailsPane;
                this.applyPaneWidths();
                this.renderCommandBar();
                this.renderDetailsPane();
                this.emitStateChange();
                void this.refreshDetailsForSelection();
            },
        );
        if (this.showDetailsPane) {
            detailsBtn.classList.add("is-active");
        }
        rightGroup.appendChild(detailsBtn);

        this.cmdbarEl.append(leftGroup, rightGroup);
    }

    private createCmdSeparator(): HTMLElement {
        const sep = this.doc.createElement("span");
        sep.className = "de-cmdbar__sep";
        return sep;
    }

    private createCmdIconBtn(
        iconId: string,
        title: string,
        disabled: boolean,
        onClick: () => void,
        danger = false,
        isMenuTrigger = false,
    ): HTMLButtonElement {
        const btn = this.doc.createElement("button");
        btn.type = "button";
        btn.className = `de-cmdbar__btn de-cmdbar__btn--icon${danger ? " de-cmdbar__btn--danger" : ""}`;
        btn.title = title;
        btn.setAttribute("aria-label", title);
        if (isMenuTrigger) {
            btn.setAttribute("data-menu", "true");
        }
        btn.disabled = disabled;
        btn.appendChild(createSvgIcon(this.doc, iconId, "de-cmdbar__icon"));
        btn.addEventListener("click", (ev) => {
            if (isMenuTrigger) {
                ev.stopPropagation();
            }
            if (!btn.disabled) {
                onClick();
            }
        });
        return btn;
    }

    private createCmdTextBtn(
        iconId: string,
        label: string,
        withCaret: boolean,
        onClick: () => void,
        isMenuTrigger = false,
    ): HTMLButtonElement {
        const btn = this.doc.createElement("button");
        btn.type = "button";
        btn.className = "de-cmdbar__btn";
        btn.title = label;
        if (isMenuTrigger) {
            btn.setAttribute("data-menu", "true");
        }
        btn.appendChild(createSvgIcon(this.doc, iconId, "de-cmdbar__icon"));
        const span = this.doc.createElement("span");
        span.textContent = label;
        btn.appendChild(span);
        if (withCaret) {
            btn.appendChild(createSvgIcon(this.doc, "iconDown", "de-cmdbar__caret"));
        }
        btn.addEventListener("click", (ev) => {
            if (isMenuTrigger) {
                ev.stopPropagation();
            }
            onClick();
        });
        return btn;
    }

    // ==================== 4. 左侧导航窗格 ====================

    private renderNavPane(): void {
        const tab = this.getActiveTab();
        this.navPaneEl.replaceChildren();

        // 主页入口
        const homeGroup = this.doc.createElement("div");
        homeGroup.className = "de-nav__section";
        homeGroup.appendChild(
            this.createNavRow({
                label: this.t("home"),
                icon: "iconStar",
                isActive: tab.location.kind === "home",
                depth: 0,
                onClick: () => void this.navigateTo({kind: "home"}),
            }),
        );
        this.navPaneEl.appendChild(homeGroup);

        // 快速访问固定项
        if (this.settings.pinnedItems.length > 0) {
            const qaSection = this.doc.createElement("div");
            qaSection.className = "de-nav__section";

            const qaTitle = this.doc.createElement("div");
            qaTitle.className = "de-nav__heading";
            qaTitle.textContent = this.t("quickAccess");
            qaSection.appendChild(qaTitle);

            for (const pin of this.settings.pinnedItems) {
                const nb = this.notebooks.find((n) => n.id === pin.notebookId);
                const loc: ExplorerLocation =
                    pin.kind === "notebook"
                        ? {kind: "notebook", notebookId: pin.notebookId, notebookName: nb?.name || pin.notebookName}
                        : {
                            kind: "doc",
                            notebookId: pin.notebookId,
                            notebookName: nb?.name || pin.notebookName,
                            docId: pin.id,
                            docPath: pin.path,
                            docName: pin.name,
                            hPath: pin.hPath,
                        };
                const entry: ExplorerEntry = {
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
                };
                qaSection.appendChild(
                    this.createNavRow({
                        label: entry.name,
                        customIcon: entry.icon,
                        targetId: entry.id,
                        defaultKind: pin.kind === "notebook" ? (nb?.closed && nb?.encrypted ? "lock" : "notebook") : "folder",
                        icon: pin.kind === "notebook" ? "iconNotebook" : "iconFolder",
                        isActive: isSameLocation(tab.location, loc),
                        depth: 0,
                        dropTarget: {notebookId: pin.notebookId, docPath: pin.path, docId: pin.id, kind: pin.kind},
                        contextEntry: entry,
                        onClick: () => void this.navigateTo(loc),
                        onMiddleClick: () => this.openNewExplorerTab(loc),
                        onContextMenu: (ev) => {
                            showEntryContextMenu(
                                this.doc,
                                {x: ev.clientX, y: ev.clientY},
                                [entry],
                                this.buildContextMenuActions(),
                            );
                        },
                    }),
                );
            }
            this.navPaneEl.appendChild(qaSection);
        }

        // 此工作空间（全部笔记本 + 懒加载文档树）
        const wsSection = this.doc.createElement("div");
        wsSection.className = "de-nav__section";

        wsSection.appendChild(
            this.createNavRow({
                label: this.t("thisWorkspace"),
                icon: "iconWorkspace",
                isActive: tab.location.kind === "workspace",
                depth: 0,
                hasExpander: this.notebooks.length > 0,
                expanded: this.workspaceExpanded,
                onToggleExpand: () => {
                    this.workspaceExpanded = !this.workspaceExpanded;
                    if (this.workspaceExpanded) {
                        this.lastExpandedNavKey = "workspace";
                    }
                    this.renderNavPane();
                    this.emitStateChange();
                },
                onClick: () => void this.navigateTo({kind: "workspace"}),
                onMiddleClick: () => this.openNewExplorerTab({kind: "workspace"}),
            }),
        );

        if (this.workspaceExpanded) {
            const wsChildren = this.doc.createElement("div");
            const wsEntering = this.lastExpandedNavKey === "workspace";
            wsChildren.className = `de-nav__children${wsEntering ? " de-nav__children--enter" : ""}`;
            if (wsEntering) {
                this.lastExpandedNavKey = null;
            }
            for (const nb of this.notebooks) {
                const expanded = this.expandedNotebookIds.has(nb.id);
                const nbLoc: ExplorerLocation = {
                    kind: "notebook",
                    notebookId: nb.id,
                    notebookName: nb.name,
                };
                const nbEntry = api.notebookToEntry(nb);
                const nbKey = `nb:${nb.id}`;
                const nbState = this.navTreeState.get(nbKey);

                wsChildren.appendChild(
                    this.createNavRow({
                        label: nb.closed ? `${nb.name}` : nb.name,
                        customIcon: nb.icon,
                        targetId: nb.id,
                        defaultKind: nb.closed && nb.encrypted ? "lock" : "notebook",
                        icon: "iconNotebook",
                        isActive: isSameLocation(tab.location, nbLoc),
                        depth: 1,
                        muted: nb.closed,
                        hasExpander: !nb.closed,
                        expanded,
                        dropTarget: nb.closed
                            ? undefined
                            : {notebookId: nb.id, docPath: "/", docId: nb.id, kind: "notebook"},
                        contextEntry: nbEntry,
                        onToggleExpand: () => void this.toggleNotebookNavNode(nb),
                        onClick: () => void this.navigateTo(nbLoc),
                        onMiddleClick: () => this.openNewExplorerTab(nbLoc),
                        onContextMenu: (ev) => {
                            showEntryContextMenu(
                                this.doc,
                                {x: ev.clientX, y: ev.clientY},
                                [nbEntry],
                                this.buildContextMenuActions(),
                            );
                        },
                    }),
                );

                if (expanded && !nb.closed && nbState?.children) {
                    this.appendNavDocChildren(wsChildren, nbKey, nbState.children, 2);
                }
            }
            wsSection.appendChild(wsChildren);
        }

        this.navPaneEl.appendChild(wsSection);
        this.lastExpandedNavKey = null;
    }

    private appendNavDocChildren(
        parentEl: HTMLElement,
        parentKey: string,
        children: ExplorerEntry[],
        depth: number,
    ): void {
        const tab = this.getActiveTab();
        const wrap = this.doc.createElement("div");
        const isEntering = this.lastExpandedNavKey === parentKey;
        wrap.className = `de-nav__children${isEntering ? " de-nav__children--enter" : ""}`;
        if (isEntering) {
            this.lastExpandedNavKey = null;
        }
        for (const child of children) {
            const nodeKey = `doc:${child.id}`;
            const state = this.navTreeState.get(nodeKey);
            const expanded = Boolean(state?.expanded);
            const loc: ExplorerLocation = {
                kind: "doc",
                notebookId: child.notebookId,
                notebookName: child.notebookName,
                docId: child.id,
                docPath: child.path,
                docName: child.name,
                hPath: child.hPath,
            };

            wrap.appendChild(
                this.createNavRow({
                    label: child.name,
                    customIcon: child.icon,
                    targetId: child.id,
                    defaultKind: child.subFileCount > 0 ? "folder" : "file",
                    icon: child.subFileCount > 0 ? "iconFileText" : "iconFile",
                    isActive: isSameLocation(tab.location, loc),
                    depth,
                    hasExpander: child.subFileCount > 0,
                    expanded,
                    dropTarget: {
                        notebookId: child.notebookId,
                        docPath: child.path,
                        docId: child.id,
                        kind: "doc",
                    },
                    contextEntry: child,
                    onToggleExpand: () => void this.toggleDocNavNode(child),
                    onClick: () => void this.navigateTo(loc),
                    onMiddleClick: () => this.openNewExplorerTab(loc),
                    onContextMenu: (ev) => {
                        showEntryContextMenu(
                            this.doc,
                            {x: ev.clientX, y: ev.clientY},
                            [child],
                            this.buildContextMenuActions(),
                        );
                    },
                }),
            );

            if (expanded && state?.children) {
                this.appendNavDocChildren(wrap, nodeKey, state.children, depth + 1);
            }
        }
        parentEl.appendChild(wrap);
    }

    private createNavRow(options: {
        label: string;
        icon: string;
        customIcon?: string;
        targetId?: string;
        defaultKind?: FileTreeDefaultIconKind;
        isActive: boolean;
        depth: number;
        muted?: boolean;
        hasExpander?: boolean;
        expanded?: boolean;
        dropTarget?: {notebookId: string; docPath: string; docId: string; kind: "notebook" | "doc"};
        contextEntry?: ExplorerEntry;
        onToggleExpand?: () => void;
        onClick: () => void;
        onMiddleClick?: () => void;
        onContextMenu?: (ev: MouseEvent) => void;
    }): HTMLElement {
        const row = this.doc.createElement("div");
        row.className = `de-nav__row${options.isActive ? " de-nav__row--active" : ""}${options.muted ? " is-muted" : ""}`;
        row.style.paddingLeft = `${8 + options.depth * 14}px`;
        if (options.contextEntry) {
            row.dataset.navContext = "true";
            this.navRowEntries.set(row, options.contextEntry);
        }

        const expander = this.doc.createElement("span");
        expander.className = `de-nav__expander${options.expanded ? " is-expanded" : ""}`;
        if (options.hasExpander) {
            expander.appendChild(createSvgIcon(this.doc, "iconRight", "de-nav__expander-icon"));
            expander.addEventListener("click", (ev) => {
                ev.stopPropagation();
                options.onToggleExpand?.();
            });
        }
        row.appendChild(expander);

        if (options.defaultKind) {
            row.appendChild(
                renderFileTreeIconElement(
                    this.doc,
                    options.customIcon,
                    options.defaultKind,
                    "de-nav__icon",
                    options.targetId,
                ),
            );
        } else {
            const iconWrap = this.doc.createElement("span");
            iconWrap.className = "de-nav__icon";
            iconWrap.appendChild(createSvgIcon(this.doc, options.icon, "de-item-icon__svg"));
            row.appendChild(iconWrap);
        }

        const labelEl = this.doc.createElement("span");
        labelEl.className = "de-nav__label";
        labelEl.textContent = options.label;
        row.appendChild(labelEl);

        row.addEventListener("click", options.onClick);
        if (options.onMiddleClick) {
            row.addEventListener("auxclick", (ev) => {
                if (ev.button === 1) {
                    ev.preventDefault();
                    options.onMiddleClick?.();
                }
            });
        }
        if (options.onContextMenu) {
            row.addEventListener("contextmenu", (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                options.onContextMenu?.(ev);
            });
        }

        if (options.dropTarget) {
            const dt = options.dropTarget;
            this.bindDropTarget(row, dt.notebookId, dt.docPath, dt.docId);
        }

        return row;
    }

    private async toggleNotebookNavNode(nb: NotebookSummary): Promise<void> {
        if (nb.closed) {
            return;
        }
        if (this.expandedNotebookIds.has(nb.id)) {
            this.expandedNotebookIds.delete(nb.id);
            this.renderNavPane();
            this.emitStateChange();
            return;
        }
        this.expandedNotebookIds.add(nb.id);
        this.emitStateChange();
        const key = `nb:${nb.id}`;
        this.lastExpandedNavKey = key;
        const existing = this.navTreeState.get(key);
        if (!existing || existing.children === null) {
            this.navTreeState.set(key, {expanded: true, loading: true, children: null});
            this.renderNavPane();
            try {
                const res = await api.listDocsByPath(nb.id, nb.name, "/", this.settings.showHiddenDocs);
                this.navTreeState.set(key, {expanded: true, loading: false, children: res.entries});
                this.lastExpandedNavKey = key;
            } catch (error) {
                logger.warn("Nav notebook expand failed:", error);
                this.navTreeState.set(key, {expanded: true, loading: false, children: []});
            }
        }
        this.renderNavPane();
    }

    private async toggleDocNavNode(docEntry: ExplorerEntry): Promise<void> {
        const key = `doc:${docEntry.id}`;
        const current = this.navTreeState.get(key);
        const meta: ExpandedDocNodeRef = {
            id: docEntry.id,
            notebookId: docEntry.notebookId,
            notebookName: docEntry.notebookName,
            path: docEntry.path,
        };
        if (current?.expanded) {
            current.expanded = false;
            this.renderNavPane();
            this.emitStateChange();
            return;
        }
        const state: NavTreeNodeState = current ?? {expanded: true, loading: true, children: null, meta};
        state.expanded = true;
        state.meta = meta;
        this.navTreeState.set(key, state);
        this.lastExpandedNavKey = key;
        this.emitStateChange();
        if (state.children === null) {
            state.loading = true;
            this.renderNavPane();
            try {
                const res = await api.listDocsByPath(
                    docEntry.notebookId,
                    docEntry.notebookName,
                    docEntry.path,
                    this.settings.showHiddenDocs,
                );
                state.children = res.entries;
                this.lastExpandedNavKey = key;
            } catch (error) {
                logger.warn("Nav doc expand failed:", error);
                state.children = [];
            } finally {
                state.loading = false;
            }
        }
        this.renderNavPane();
    }

    // ==================== 5. 主内容区（主页三分区 + 8 种视图 + 框选/拖拽） ====================

    private renderMainPane(): void {
        const tab = this.getActiveTab();
        this.renamingRendered = false;
        this.mainEl.replaceChildren();

        // 若处于父文档目录下，顶部提供"打开当前父文档"便捷上下文条
        if (tab.location.kind === "doc") {
            const loc = tab.location;
            const parentEntering = this.lastParentBarDocId !== loc.docId;
            this.lastParentBarDocId = loc.docId;
            const parentBar = this.doc.createElement("div");
            parentBar.className = `de-parent-bar${parentEntering ? " de-parent-bar--enter" : ""}`;

            const info = this.doc.createElement("div");
            info.className = "de-parent-bar__info";
            info.appendChild(createSvgIcon(this.doc, "iconFileText", "de-parent-bar__icon"));
            const title = this.doc.createElement("span");
            title.textContent = loc.docName;
            info.appendChild(title);

            const btns = this.doc.createElement("div");
            btns.className = "de-parent-bar__actions";

            const primaryOpen = this.getPrimaryOpenMeta();
            const openCurrentBtn = this.doc.createElement("button");
            openCurrentBtn.type = "button";
            openCurrentBtn.className = "b3-button b3-button--outline b3-button--focus-visible de-parent-bar__btn";
            openCurrentBtn.title = this.t("openCurrentParentDocWithMode", {mode: primaryOpen.label});
            openCurrentBtn.appendChild(createSvgIcon(this.doc, primaryOpen.icon, "de-btn-icon"));
            const openCurrentLabel = this.doc.createElement("span");
            openCurrentLabel.textContent = this.t("openCurrentParentDoc");
            openCurrentBtn.appendChild(openCurrentLabel);
            openCurrentBtn.addEventListener("click", () => {
                this.openDocById(loc.docId, primaryOpen.mode);
            });

            const secondaryOpen = this.getSecondaryOpenMeta();
            const openSecondaryBtn = this.doc.createElement("button");
            openSecondaryBtn.type = "button";
            openSecondaryBtn.className = "b3-button b3-button--text b3-button--focus-visible de-parent-bar__btn";
            openSecondaryBtn.textContent = secondaryOpen.label;
            openSecondaryBtn.addEventListener("click", () => {
                this.openDocById(loc.docId, secondaryOpen.mode);
            });

            btns.append(openCurrentBtn, openSecondaryBtn);
            parentBar.append(info, btns);
            this.mainEl.appendChild(parentBar);
        } else {
            this.lastParentBarDocId = null;
        }

        const contentArea = this.doc.createElement("div");
        const transition = !tab.loading && this.pendingContentTransition !== "none"
            ? this.pendingContentTransition
            : "none";
        contentArea.className = `de-content${tab.compactMode ? " is-compact" : ""}${transition !== "none" ? ` de-anim-${transition}` : ""}`;
        this.mainEl.appendChild(contentArea);

        // 空白处点击清除选区 + 右键菜单 + 鼠标框选
        this.bindMainAreaInteractions(contentArea, tab);

        if (tab.loading) {
            const loading = this.doc.createElement("div");
            loading.className = "de-empty de-empty--loading";
            const spinner = this.doc.createElement("span");
            spinner.className = "de-spinner";
            spinner.setAttribute("aria-hidden", "true");
            const label = this.doc.createElement("span");
            label.textContent = this.t("loading");
            loading.append(spinner, label);
            contentArea.appendChild(loading);
            return;
        }

        this.pendingContentTransition = "none";

        if (tab.error) {
            const errBox = this.doc.createElement("div");
            errBox.className = "de-empty";
            errBox.textContent = tab.error;
            contentArea.appendChild(errBox);
            return;
        }

        if (tab.location.kind === "home" && tab.homeData) {
            this.renderHomeContent(contentArea, tab, tab.homeData);
            return;
        }

        const entries = this.getAllVisibleEntries(tab);
        if (entries.length === 0) {
            const empty = this.doc.createElement("div");
            empty.className = "de-empty";
            empty.textContent = this.t(tab.location.kind === "search" || tab.searchQuery ? "emptySearch" : "emptyFolder");
            contentArea.appendChild(empty);
            return;
        }

        const groups = groupEntries(entries, tab.groupBy, {
            notebooks: this.t("groupNotebooks"),
            folders: this.t("groupFolders"),
            docs: this.t("groupDocs"),
            today: this.t("groupToday"),
            thisWeek: this.t("groupThisWeek"),
            thisMonth: this.t("groupThisMonth"),
            earlier: this.t("groupEarlier"),
            unknownDate: this.t("groupUnknownDate"),
        });

        if (tab.viewMode === "details") {
            this.renderDetailsTable(contentArea, tab, groups);
        } else {
            this.renderGridOrListView(contentArea, tab, groups);
        }
    }

    private renderHomeContent(container: HTMLElement, tab: ExplorerTabState, home: HomeData): void {
        const q = tab.searchQuery.trim();
        const shouldCustomSort = tab.sortField !== "sort" || tab.sortOrder !== "asc";
        const prepare = (items: ExplorerEntry[]): ExplorerEntry[] => {
            const filtered = q ? filterEntriesLocal(items, q) : items;
            return shouldCustomSort
                ? sortEntries(filtered, tab.sortField, tab.sortOrder, this.settings.foldersFirst)
                : filtered;
        };

        const sections: Array<{key: string; title: string; items: ExplorerEntry[]}> = [
            {
                key: "quickAccess",
                title: this.t("quickAccess"),
                items: prepare(home.quickAccess),
            },
            {
                key: "favorites",
                title: this.t("favorites"),
                items: prepare(home.favorites),
            },
            {
                key: "recent",
                title: this.t("recentDocs"),
                items: prepare(home.recent),
            },
        ];

        const wrap = this.doc.createElement("div");
        wrap.className = "de-home";

        for (const section of sections) {
            const collapsed = this.homeCollapsedSections.has(section.key);
            const secEl = this.doc.createElement("section");
            secEl.className = "de-home__section";

            const header = this.doc.createElement("button");
            header.type = "button";
            header.className = "de-home__header";
            const chevron = createSvgIcon(
                this.doc,
                "iconRight",
                `de-home__chevron${collapsed ? "" : " is-expanded"}`,
            );
            const title = this.doc.createElement("span");
            title.textContent = `${section.title} (${section.items.length})`;
            header.append(chevron, title);
            header.addEventListener("click", () => {
                if (this.homeCollapsedSections.has(section.key)) {
                    this.homeCollapsedSections.delete(section.key);
                    this.lastExpandedHomeSectionKey = section.key;
                } else {
                    this.homeCollapsedSections.add(section.key);
                }
                this.emitStateChange();
                this.renderMainPane();
            });
            secEl.appendChild(header);

            if (!collapsed) {
                const bodyEntering = this.lastExpandedHomeSectionKey === section.key;
                if (bodyEntering) {
                    this.lastExpandedHomeSectionKey = null;
                }
                if (section.items.length === 0) {
                    const empty = this.doc.createElement("div");
                    empty.className = `de-home__empty${bodyEntering ? " de-home__body--enter" : ""}`;
                    empty.textContent = this.t("emptyHomeSection");
                    secEl.appendChild(empty);
                } else if (tab.viewMode === "details") {
                    const list = this.doc.createElement("div");
                    list.className = `de-home__rows${bodyEntering ? " de-home__body--enter" : ""}`;
                    for (const item of section.items) {
                        list.appendChild(this.createHomeDocRow(item, tab));
                    }
                    secEl.appendChild(list);
                } else {
                    const grid = this.doc.createElement("div");
                    grid.className = `de-view de-view--${tab.viewMode}${bodyEntering ? " de-home__body--enter" : ""}`;
                    for (const item of section.items) {
                        grid.appendChild(this.createItemCard(item, tab.viewMode, tab));
                    }
                    secEl.appendChild(grid);
                }
            }
            wrap.appendChild(secEl);
        }

        this.lastExpandedHomeSectionKey = null;
        container.appendChild(wrap);
    }

    private createHomeDocRow(entry: ExplorerEntry, tab: ExplorerTabState): HTMLElement {
        const isSelected = tab.selectedIds.includes(entry.id);
        const isCut = this.isEntryCut(entry);
        const row = this.doc.createElement("div");
        row.className = `de-home-row de-selectable${isSelected ? " is-selected" : ""}${isCut ? " is-cut" : ""}`;
        row.dataset.entryId = entry.id;

        row.appendChild(
            renderFileTreeIconElement(
                this.doc,
                entry.icon,
                this.getDefaultIconKind(entry),
                "de-home-row__icon",
                entry.id,
            ),
        );

        const nameCol = this.doc.createElement("div");
        nameCol.className = "de-home-row__name";
        nameCol.appendChild(this.createEntryTitleNode(entry, "de-home-row__name-text"));

        const pathCol = this.doc.createElement("div");
        pathCol.className = "de-home-row__path";
        pathCol.textContent = formatFullHPath(entry.notebookName, entry.hPath);

        const timeCol = this.doc.createElement("div");
        timeCol.className = "de-home-row__time";
        timeCol.textContent = entry.hMtime;

        row.append(nameCol, pathCol, timeCol);
        if (entry.kind === "doc" && this.settings.showRowQuickActions) {
            row.appendChild(this.createRowQuickActions(entry));
        }
        this.bindEntryInteractions(row, entry);
        return row;
    }

    private buildDetailsGridTemplate(isSearch: boolean): string {
        const w = this.detailColumnWidths;
        const nameTrack =
            typeof w.name === "number"
                ? `${clampDetailColumnWidth("name", w.name)}px`
                : isSearch
                    ? "minmax(180px, 1fr)"
                    : "minmax(200px, 1fr)";
        const mtimeTrack = `${clampDetailColumnWidth("mtime", w.mtime ?? DETAIL_COLUMN_LIMITS.mtime.defaultWidth)}px`;
        const typeTrack = `${clampDetailColumnWidth("type", w.type ?? DETAIL_COLUMN_LIMITS.type.defaultWidth)}px`;
        const subTrack = `${clampDetailColumnWidth("subFileCount", w.subFileCount ?? DETAIL_COLUMN_LIMITS.subFileCount.defaultWidth)}px`;
        const sizeTrack = `${clampDetailColumnWidth("size", w.size ?? DETAIL_COLUMN_LIMITS.size.defaultWidth)}px`;
        if (!isSearch) {
            return `${nameTrack} ${mtimeTrack} ${typeTrack} ${subTrack} ${sizeTrack}`;
        }
        const pathTrack =
            typeof w.path === "number"
                ? `${clampDetailColumnWidth("path", w.path)}px`
                : "minmax(160px, 1.2fr)";
        return `${nameTrack} ${mtimeTrack} ${typeTrack} ${subTrack} ${sizeTrack} ${pathTrack}`;
    }

    private renderDetailsTable(
        container: HTMLElement,
        tab: ExplorerTabState,
        groups: Array<{key: string; label: string; entries: ExplorerEntry[]}>,
    ): void {
        container.classList.add("de-content--details");
        const isSearch = tab.location.kind === "search";
        const cols = isSearch
            ? [
                ...DEFAULT_DETAIL_COL_ORDER,
                {key: "path" as const, labelKey: "colPath"},
            ]
            : DEFAULT_DETAIL_COL_ORDER;

        const table = this.doc.createElement("div");
        table.className = "de-details-table";
        table.style.setProperty("--de-details-grid-cols", this.buildDetailsGridTemplate(isSearch));

        const persistColumnWidths = (): void => {
            void this.store
                .update({detailColumnWidths: {...this.detailColumnWidths}})
                .then((next) => {
                    this.settings = next;
                })
                .catch(() => {
                    this.detailColumnWidths = {...this.settings.detailColumnWidths};
                    if (table.isConnected) {
                        table.style.setProperty("--de-details-grid-cols", this.buildDetailsGridTemplate(isSearch));
                    }
                });
        };

        const thead = this.doc.createElement("div");
        thead.className = `de-details-table__head${isSearch ? " has-path-col" : ""}`;
        for (const col of cols) {
            const colKey: DetailColumnKey = col.key;
            const wrap = this.doc.createElement("div");
            wrap.className = `de-details-table__th-wrap de-col--${colKey}`;

            const cell = this.doc.createElement("button");
            cell.type = "button";
            cell.className = "de-details-table__th";
            const span = this.doc.createElement("span");
            span.textContent = this.t(col.labelKey);
            cell.appendChild(span);

            if (col.field) {
                if (tab.sortField === col.field) {
                    cell.classList.add("is-sorted");
                    cell.appendChild(
                        createSvgIcon(
                            this.doc,
                            tab.sortOrder === "asc" ? "iconUp" : "iconDown",
                            "de-details-table__sort-icon",
                        ),
                    );
                }
                const field = col.field;
                cell.addEventListener("click", () => {
                    const nextOrder: SortOrder =
                        tab.sortField === field && tab.sortOrder === "asc" ? "desc" : "asc";
                    tab.sortField = field;
                    tab.sortOrder = nextOrder;
                    this.pendingContentTransition = "view";
                    this.emitStateChange();
                    this.renderMainPane();
                });
            }

            const resizer = this.doc.createElement("div");
            resizer.className = "de-details-table__resizer";
            resizer.setAttribute("role", "separator");
            resizer.setAttribute("aria-orientation", "vertical");
            resizer.dataset.colKey = colKey;
            resizer.title = this.t("colResizeTooltip");
            resizer.addEventListener("click", (ev) => ev.stopPropagation());
            resizer.addEventListener("touchstart", (ev) => ev.stopPropagation(), {passive: true});
            resizer.addEventListener("pointerdown", (ev) => {
                if (ev.pointerType === "mouse" && ev.button !== 0) {
                    return;
                }
                ev.preventDefault();
                ev.stopPropagation();

                const pointerId = ev.pointerId;
                const startX = ev.clientX;
                const measuredWidth = wrap.getBoundingClientRect().width;
                const fallbackWidth =
                    this.detailColumnWidths[colKey] ?? DETAIL_COLUMN_LIMITS[colKey].defaultWidth;
                const startWidth = clampDetailColumnWidth(
                    colKey,
                    measuredWidth > 0 ? measuredWidth : fallbackWidth,
                );
                let latestWidth = startWidth;

                resizer.classList.add("is-dragging");
                table.classList.add("is-resizing-col");
                try {
                    resizer.setPointerCapture?.(pointerId);
                } catch {
                    // 忽略不支持指针捕获的测试/宿主页签环境
                }

                const onPointerMove = (moveEv: PointerEvent): void => {
                    if (moveEv.pointerId !== pointerId) {
                        return;
                    }
                    moveEv.preventDefault();
                    latestWidth = clampDetailColumnWidth(colKey, startWidth + (moveEv.clientX - startX));
                    this.detailColumnWidths = {...this.detailColumnWidths, [colKey]: latestWidth};
                    table.style.setProperty("--de-details-grid-cols", this.buildDetailsGridTemplate(isSearch));
                };

                let finished = false;
                const cleanup = (endEv?: PointerEvent): void => {
                    if (endEv && endEv.pointerId !== pointerId) {
                        return;
                    }
                    if (finished) {
                        return;
                    }
                    finished = true;
                    resizer.classList.remove("is-dragging");
                    table.classList.remove("is-resizing-col");
                    try {
                        if (resizer.hasPointerCapture?.(pointerId)) {
                            resizer.releasePointerCapture(pointerId);
                        }
                    } catch {
                        // 忽略释放失败
                    }
                    this.doc.removeEventListener("pointermove", onPointerMove);
                    this.doc.removeEventListener("pointerup", cleanup);
                    this.doc.removeEventListener("pointercancel", cleanup);
                    resizer.removeEventListener("lostpointercapture", cleanup);

                    if (latestWidth !== fallbackWidth || typeof this.detailColumnWidths[colKey] === "number") {
                        persistColumnWidths();
                    }
                };

                this.doc.addEventListener("pointermove", onPointerMove, {passive: false});
                this.doc.addEventListener("pointerup", cleanup);
                this.doc.addEventListener("pointercancel", cleanup);
                resizer.addEventListener("lostpointercapture", cleanup);
            });

            resizer.addEventListener("dblclick", (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                let maxContentWidth = 0;
                for (const cellEl of table.querySelectorAll<HTMLElement>(`.de-col--${colKey}`)) {
                    if (cellEl.scrollWidth > maxContentWidth) {
                        maxContentWidth = cellEl.scrollWidth;
                    }
                }
                const currentCustom = this.detailColumnWidths[colKey];
                const fitted = maxContentWidth > 20 ? clampDetailColumnWidth(colKey, maxContentWidth + 16) : null;
                const nextWidths = {...this.detailColumnWidths};
                if (fitted !== null && (currentCustom === undefined || Math.abs(fitted - currentCustom) > 2)) {
                    nextWidths[colKey] = fitted;
                } else {
                    delete nextWidths[colKey];
                }
                this.detailColumnWidths = nextWidths;
                table.style.setProperty("--de-details-grid-cols", this.buildDetailsGridTemplate(isSearch));
                persistColumnWidths();
            });

            wrap.append(cell, resizer);
            thead.appendChild(wrap);
        }
        table.appendChild(thead);

        for (const group of groups) {
            if (group.label) {
                table.appendChild(this.createGroupHeader(group.label, group.entries.length));
            }
            for (const entry of group.entries) {
                const isSelected = tab.selectedIds.includes(entry.id);
                const isCut = this.isEntryCut(entry);
                const row = this.doc.createElement("div");
                row.className = `de-details-table__row de-selectable${isSearch ? " has-path-col" : ""}${isSelected ? " is-selected" : ""}${isCut ? " is-cut" : ""}`;
                row.dataset.entryId = entry.id;

                // 名称列（支持原地重命名 + 悬停快捷操作）
                const nameCell = this.doc.createElement("div");
                nameCell.className = "de-details-table__td de-col--name";
                nameCell.appendChild(
                    renderFileTreeIconElement(
                        this.doc,
                        entry.icon,
                        this.getDefaultIconKind(entry),
                        "de-details-table__icon",
                        entry.id,
                    ),
                );
                nameCell.appendChild(this.createEntryTitleNode(entry));
                if (entry.kind === "doc" && this.settings.showRowQuickActions) {
                    nameCell.appendChild(this.createRowQuickActions(entry));
                }

                const mtimeCell = this.doc.createElement("div");
                mtimeCell.className = "de-details-table__td de-col--mtime";
                mtimeCell.textContent = entry.hMtime;

                const typeCell = this.doc.createElement("div");
                typeCell.className = "de-details-table__td de-col--type";
                typeCell.textContent = this.getEntryTypeLabel(entry);

                const subCell = this.doc.createElement("div");
                subCell.className = "de-details-table__td de-col--subFileCount";
                subCell.textContent = entry.subFileCount > 0 ? String(entry.subFileCount) : "";

                const sizeCell = this.doc.createElement("div");
                sizeCell.className = "de-details-table__td de-col--size";
                sizeCell.textContent = entry.kind === "doc" ? entry.hSize : "";

                row.append(nameCell, mtimeCell, typeCell, subCell, sizeCell);

                if (isSearch) {
                    const pathCell = this.doc.createElement("div");
                    pathCell.className = "de-details-table__td de-col--path";
                    pathCell.textContent = formatFullHPath(entry.notebookName, entry.hPath);
                    pathCell.title = pathCell.textContent;
                    row.appendChild(pathCell);
                }

                this.bindEntryInteractions(row, entry);
                table.appendChild(row);
            }
        }

        container.appendChild(table);
    }

    private renderGridOrListView(
        container: HTMLElement,
        tab: ExplorerTabState,
        groups: Array<{key: string; label: string; entries: ExplorerEntry[]}>,
    ): void {
        for (const group of groups) {
            if (group.label) {
                container.appendChild(this.createGroupHeader(group.label, group.entries.length));
            }
            const grid = this.doc.createElement("div");
            grid.className = `de-view de-view--${tab.viewMode}`;
            for (const entry of group.entries) {
                grid.appendChild(this.createItemCard(entry, tab.viewMode, tab));
            }
            container.appendChild(grid);
        }
    }

    private createItemCard(entry: ExplorerEntry, viewMode: ViewMode, tab: ExplorerTabState): HTMLElement {
        const isSelected = tab.selectedIds.includes(entry.id);
        const isCut = this.isEntryCut(entry);
        const card = this.doc.createElement("div");
        card.className = `de-card de-card--${viewMode} de-selectable${isSelected ? " is-selected" : ""}${isCut ? " is-cut" : ""}`;
        card.dataset.entryId = entry.id;

        const iconWrap = renderFileTreeIconElement(
            this.doc,
            entry.icon,
            this.getDefaultIconKind(entry),
            "de-card__icon",
            entry.id,
        );
        const compactCardView = viewMode === "small-icons" || viewMode === "list";
        if (entry.subFileCount > 0 && entry.kind === "doc" && !compactCardView) {
            const badge = this.doc.createElement("span");
            badge.className = "de-card__badge";
            badge.textContent = String(entry.subFileCount);
            iconWrap.appendChild(badge);
        }
        card.appendChild(iconWrap);

        const body = this.doc.createElement("div");
        body.className = "de-card__body";
        body.appendChild(this.createEntryTitleNode(entry, "de-card__name"));
        if (entry.subFileCount > 0 && entry.kind === "doc" && compactCardView) {
            const countPill = this.doc.createElement("span");
            countPill.className = "de-card__count";
            countPill.textContent = String(entry.subFileCount);
            body.appendChild(countPill);
        }

        if (viewMode === "tiles" || viewMode === "content") {
            const meta = this.doc.createElement("div");
            meta.className = "de-card__meta";
            if (entry.kind === "notebook") {
                meta.textContent = this.getEntryTypeLabel(entry);
            } else {
                const parts = [
                    entry.subFileCount > 0 ? this.t("subDocCount", {count: entry.subFileCount}) : this.t("typeDoc"),
                    entry.hSize,
                    entry.hMtime,
                ].filter(Boolean);
                meta.textContent = parts.join(" · ");
            }
            body.appendChild(meta);
        }

        if (viewMode === "content" && (entry.hPath || entry.memo)) {
            const extra = this.doc.createElement("div");
            extra.className = "de-card__extra";
            extra.textContent = entry.memo || formatFullHPath(entry.notebookName, entry.hPath);
            body.appendChild(extra);
        }

        card.appendChild(body);
        this.bindEntryInteractions(card, entry);
        return card;
    }

    private createGroupHeader(label: string, count: number): HTMLElement {
        const header = this.doc.createElement("div");
        header.className = "de-group-header";
        const text = this.doc.createElement("span");
        text.className = "de-group-header__title";
        text.textContent = `${label} (${count})`;
        const line = this.doc.createElement("span");
        line.className = "de-group-header__line";
        header.append(text, line);
        return header;
    }

    private createEntryTitleNode(entry: ExplorerEntry, className = "de-item-name"): HTMLElement {
        if (this.renamingId === entry.id && !this.renamingRendered) {
            this.renamingRendered = true;
            const input = this.doc.createElement("input");
            input.type = "text";
            input.className = "de-rename-input";
            input.value = entry.name;

            let finished = false;
            const commit = (): void => {
                if (finished) {
                    return;
                }
                finished = true;
                const nextTitle = input.value.trim();
                this.renamingId = null;
                if (!nextTitle || nextTitle === entry.name) {
                    if (!nextTitle) {
                        showMessage(this.t("msgCannotRenameEmpty"), 3000, "error");
                    }
                    this.renderMainPane();
                    return;
                }
                void this.performRename(entry, nextTitle);
            };

            input.addEventListener("click", (ev) => ev.stopPropagation());
            input.addEventListener("dblclick", (ev) => ev.stopPropagation());
            input.addEventListener("keydown", (ev) => {
                ev.stopPropagation();
                if (ev.key === "Enter") {
                    ev.preventDefault();
                    commit();
                } else if (ev.key === "Escape") {
                    ev.preventDefault();
                    ev.stopPropagation();
                    finished = true;
                    this.renamingId = null;
                    this.renderMainPane();
                }
            });
            input.addEventListener("blur", commit);
            queueMicrotask(() => {
                input.focus();
                input.select();
            });
            return input;
        }

        const span = this.doc.createElement("span");
        span.className = className;
        span.textContent = entry.name;
        span.title = entry.name;
        return span;
    }

    private getDefaultIconKind(entry: ExplorerEntry): FileTreeDefaultIconKind {
        if (entry.kind === "notebook") {
            return entry.closed && entry.encrypted ? "lock" : "notebook";
        }
        return entry.subFileCount > 0 ? "folder" : "file";
    }

    private createRowQuickActions(entry: ExplorerEntry): HTMLElement {
        const actions = this.doc.createElement("div");
        actions.className = "de-row-actions";

        const secondaryOpen = this.getSecondaryOpenMeta();
        const secondaryBtn = this.doc.createElement("button");
        secondaryBtn.type = "button";
        secondaryBtn.className = "de-row-actions__btn";
        secondaryBtn.title = secondaryOpen.label;
        secondaryBtn.appendChild(createSvgIcon(this.doc, secondaryOpen.icon, "de-row-actions__icon"));
        secondaryBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            this.openDocInSiYuan(entry, secondaryOpen.mode);
        });

        const revealBtn = this.doc.createElement("button");
        revealBtn.type = "button";
        revealBtn.className = "de-row-actions__btn";
        revealBtn.title = this.t("locateInFileTree");
        revealBtn.appendChild(createSvgIcon(this.doc, "iconFocus", "de-row-actions__icon"));
        revealBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            void this.revealInDocTree(entry.id);
        });

        actions.append(secondaryBtn, revealBtn);
        return actions;
    }

    private moveSelectionByDelta(delta: number, extend: boolean): void {
        const tab = this.getActiveTab();
        const ordered = this.getAllVisibleEntries(tab);
        if (ordered.length === 0) {
            return;
        }
        const ids = ordered.map((item) => item.id);
        const currentId = tab.selectedIds[tab.selectedIds.length - 1];
        const currentIdx = currentId ? ids.indexOf(currentId) : -1;
        const nextIdx =
            currentIdx < 0
                ? delta > 0 ? 0 : ids.length - 1
                : Math.min(ids.length - 1, Math.max(0, currentIdx + delta));
        const targetId = ids[nextIdx];
        if (extend) {
            const anchor = tab.selectionAnchorId ?? currentId ?? targetId;
            tab.selectionAnchorId = anchor;
            tab.selectedIds = computeRangeSelection(ids, anchor, targetId);
        } else {
            tab.selectionAnchorId = targetId;
            tab.selectedIds = [targetId];
        }
        this.syncSelectionClasses();
        this.renderCommandBar();
        this.renderStatusBar();
        void this.refreshDetailsForSelection();
        this.scrollEntryIntoView(targetId);
    }

    private moveSelectionToEdge(edge: "first" | "last", extend: boolean): void {
        const tab = this.getActiveTab();
        const ordered = this.getAllVisibleEntries(tab);
        if (ordered.length === 0) {
            return;
        }
        const ids = ordered.map((item) => item.id);
        const targetId = edge === "first" ? ids[0] : ids[ids.length - 1];
        if (extend && tab.selectionAnchorId) {
            tab.selectedIds = computeRangeSelection(ids, tab.selectionAnchorId, targetId);
        } else {
            tab.selectionAnchorId = targetId;
            tab.selectedIds = [targetId];
        }
        this.syncSelectionClasses();
        this.renderCommandBar();
        this.renderStatusBar();
        void this.refreshDetailsForSelection();
        this.scrollEntryIntoView(targetId);
    }

    private scrollEntryIntoView(entryId: string): void {
        const rows = this.mainEl.querySelectorAll<HTMLElement>(".de-selectable");
        for (const el of rows) {
            if (el.dataset.entryId === entryId) {
                el.scrollIntoView({block: "nearest"});
                break;
            }
        }
    }

    private getEntryTypeLabel(entry: ExplorerEntry): string {
        if (entry.kind === "notebook") {
            return this.t(entry.closed ? "typeNotebookClosed" : "typeNotebook");
        }
        return this.t(entry.subFileCount > 0 ? "typeFolderDoc" : "typeDoc");
    }

    private isEntryCut(entry: ExplorerEntry): boolean {
        return Boolean(
            this.clipboard
            && this.clipboard.mode === "cut"
            && this.clipboard.items.some((item) => item.id === entry.id),
        );
    }

    private bindEntryInteractions(el: HTMLElement, entry: ExplorerEntry): void {
        el.addEventListener("click", (ev) => {
            ev.stopPropagation();
            if (Date.now() < this.suppressNextClickUntil) {
                ev.preventDefault();
                return;
            }
            if (this.renamingId && this.renamingId !== entry.id) {
                return;
            }
            this.handleEntryClick(entry, ev);
            this.shellEl.focus({preventScroll: true});
        });

        el.addEventListener("dblclick", (ev) => {
            ev.stopPropagation();
            if (Date.now() < this.suppressNextDblClickUntil) {
                ev.preventDefault();
                return;
            }
            this.handleEntryDoubleClick(entry);
        });

        el.addEventListener("auxclick", (ev) => {
            if (ev.button === 1) {
                ev.preventDefault();
                ev.stopPropagation();
                if (entry.kind === "doc") {
                    this.openDocInSiYuan(entry, this.getPrimaryOpenMode());
                } else {
                    this.openNewExplorerTab({
                        kind: "notebook",
                        notebookId: entry.notebookId,
                        notebookName: entry.notebookName,
                    });
                }
            }
        });

        el.addEventListener("contextmenu", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const tab = this.getActiveTab();
            if (!tab.selectedIds.includes(entry.id)) {
                tab.selectedIds = [entry.id];
                tab.selectionAnchorId = entry.id;
                this.syncSelectionClasses();
                this.renderCommandBar();
                this.renderStatusBar();
                void this.refreshDetailsForSelection();
            }
            const selected = this.getSelectedEntries();
            showEntryContextMenu(
                this.doc,
                {x: ev.clientX, y: ev.clientY},
                selected.length > 0 ? selected : [entry],
                this.buildContextMenuActions(),
            );
        });

        // HTML5 拖拽移动（仅对文档开放）
        if (entry.kind === "doc") {
            el.draggable = true;
            el.addEventListener("dragstart", (ev) => {
                const tab = this.getActiveTab();
                if (!tab.selectedIds.includes(entry.id)) {
                    tab.selectedIds = [entry.id];
                    tab.selectionAnchorId = entry.id;
                }
                const selectedDocs = this.getSelectedEntries().filter((item) => item.kind === "doc");
                this.dragSelectionIds = selectedDocs.map((item) => item.id);
                if (ev.dataTransfer) {
                    ev.dataTransfer.effectAllowed = "move";
                    ev.dataTransfer.setData("text/plain", this.dragSelectionIds.join(","));
                }
            });
            el.addEventListener("dragend", () => {
                this.dragSelectionIds = [];
                this.clearDropHighlights();
            });
        }

        if (entry.kind === "doc" || (entry.kind === "notebook" && !entry.closed)) {
            this.bindDropTarget(
                el,
                entry.notebookId,
                entry.kind === "notebook" ? "/" : entry.path,
                entry.kind === "notebook" ? entry.notebookId : entry.id,
            );
        }
    }

    private bindDropTarget(
        el: HTMLElement,
        targetNotebookId: string,
        targetDocPath: string,
        targetId: string,
    ): void {
        el.dataset.dropNotebookId = targetNotebookId;
        el.dataset.dropDocPath = targetDocPath;
        el.dataset.dropTargetId = targetId;

        el.addEventListener("dragover", (ev) => {
            if (this.dragSelectionIds.length === 0) {
                return;
            }
            const sources = this.resolveEntriesByIds(this.dragSelectionIds);
            if (isInvalidMoveTarget(sources, targetNotebookId, targetDocPath)) {
                return;
            }
            ev.preventDefault();
            if (ev.dataTransfer) {
                ev.dataTransfer.dropEffect = "move";
            }
            el.classList.add("is-drop-target");
        });

        el.addEventListener("dragleave", () => {
            el.classList.remove("is-drop-target");
        });

        el.addEventListener("drop", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            el.classList.remove("is-drop-target");
            const ids = [...this.dragSelectionIds];
            this.dragSelectionIds = [];
            if (ids.length === 0) {
                return;
            }
            const sources = this.resolveEntriesByIds(ids);
            if (isInvalidMoveTarget(sources, targetNotebookId, targetDocPath)) {
                showMessage(this.t("msgMoveInvalid"), 3000, "error");
                return;
            }
            void this.moveDocsToTarget(sources, targetId);
        });
    }

    private clearDropHighlights(): void {
        this.shellEl.querySelectorAll(".is-drop-target").forEach((node) => {
            node.classList.remove("is-drop-target");
        });
    }

    private resolveEntriesByIds(ids: string[]): ExplorerEntry[] {
        const tab = this.getActiveTab();
        const visible = this.getAllVisibleEntries(tab);
        const map = new Map(visible.map((item) => [item.id, item]));
        return ids.map((id) => map.get(id)).filter((item): item is ExplorerEntry => Boolean(item));
    }

    private bindMainAreaInteractions(contentArea: HTMLElement, tab: ExplorerTabState): void {
        contentArea.addEventListener("contextmenu", (ev) => {
            ev.preventDefault();
            showBlankContextMenu(
                {x: ev.clientX, y: ev.clientY},
                {
                    location: tab.location,
                    viewMode: tab.viewMode,
                    compactMode: tab.compactMode,
                    sortField: tab.sortField,
                    sortOrder: tab.sortOrder,
                    groupBy: tab.groupBy,
                },
                this.buildContextMenuActions(),
            );
        });

        // 仅桌面鼠标左键启用框选（Marquee），触摸滑动由系统原生处理内容区滚动
        contentArea.addEventListener("pointerdown", (downEvent) => {
            if (downEvent.pointerType !== "mouse" || downEvent.button !== 0) {
                return;
            }
            const target = downEvent.target as HTMLElement | null;
            if (target?.closest(".de-selectable, .de-home__header, .de-details-table__head, input, button")) {
                return;
            }

            this.shellEl.focus({preventScroll: true});
            const pointerId = downEvent.pointerId;
            const additive = downEvent.ctrlKey || downEvent.metaKey;
            const baseSelected = additive ? new Set(tab.selectedIds) : new Set<string>();
            if (!additive) {
                tab.selectedIds = [];
                tab.selectionAnchorId = null;
                this.syncSelectionClasses();
                this.renderCommandBar();
                this.renderStatusBar();
            }

            const startClientX = downEvent.clientX;
            const startClientY = downEvent.clientY;
            let marqueeEl: HTMLElement | null = null;
            let active = false;

            const onPointerMove = (moveEvent: PointerEvent): void => {
                if (moveEvent.pointerId !== pointerId) {
                    return;
                }
                const dx = moveEvent.clientX - startClientX;
                const dy = moveEvent.clientY - startClientY;
                if (!active && Math.hypot(dx, dy) < 6) {
                    return;
                }
                if (!active) {
                    active = true;
                    marqueeEl = this.doc.createElement("div");
                    marqueeEl.className = "de-marquee";
                    this.doc.body.appendChild(marqueeEl);
                }
                const left = Math.min(startClientX, moveEvent.clientX);
                const top = Math.min(startClientY, moveEvent.clientY);
                const width = Math.abs(dx);
                const height = Math.abs(dy);
                if (marqueeEl) {
                    marqueeEl.style.left = `${left}px`;
                    marqueeEl.style.top = `${top}px`;
                    marqueeEl.style.width = `${width}px`;
                    marqueeEl.style.height = `${height}px`;
                }

                const nextSet = new Set(baseSelected);
                const itemEls = contentArea.querySelectorAll<HTMLElement>(".de-selectable");
                itemEls.forEach((itemEl) => {
                    const rect = itemEl.getBoundingClientRect();
                    const intersects = !(
                        rect.right < left
                        || rect.left > left + width
                        || rect.bottom < top
                        || rect.top > top + height
                    );
                    const entryId = itemEl.dataset.entryId;
                    if (intersects && entryId) {
                        nextSet.add(entryId);
                    }
                });
                tab.selectedIds = [...nextSet];
                this.syncSelectionClasses();
                this.renderStatusBar();
            };

            const finish = (upEvent?: PointerEvent): void => {
                if (upEvent && upEvent.pointerId !== pointerId) {
                    return;
                }
                this.doc.removeEventListener("pointermove", onPointerMove);
                this.doc.removeEventListener("pointerup", finish);
                this.doc.removeEventListener("pointercancel", finish);
                if (marqueeEl) {
                    marqueeEl.remove();
                    marqueeEl = null;
                }
                this.renderCommandBar();
                this.renderStatusBar();
                void this.refreshDetailsForSelection();
            };

            this.doc.addEventListener("pointermove", onPointerMove);
            this.doc.addEventListener("pointerup", finish);
            this.doc.addEventListener("pointercancel", finish);
        });
    }

    private bindTouchGestures(): void {
        const win = this.doc.defaultView;
        const onPointerDownCapture = (ev: PointerEvent): void => {
            const isTouch = ev.pointerType === "touch" || ev.pointerType === "pen";
            this.shellEl.classList.toggle("de-shell--touch", isTouch);
            const target = ev.target as HTMLElement | null;
            const draggableRow = target?.closest<HTMLElement>(".de-selectable[data-entry-id]");
            if (isTouch && draggableRow?.draggable) {
                draggableRow.draggable = false;
                const restore = (): void => {
                    draggableRow.draggable = true;
                    this.doc.removeEventListener("pointerup", restore, true);
                    this.doc.removeEventListener("pointercancel", restore, true);
                };
                this.doc.addEventListener("pointerup", restore, true);
                this.doc.addEventListener("pointercancel", restore, true);
            } else if (!isTouch && draggableRow && draggableRow.dataset.entryKind !== "notebook") {
                const entry = this.resolveEntriesByIds([draggableRow.dataset.entryId || ""])[0];
                if (entry?.kind === "doc") {
                    draggableRow.draggable = true;
                }
            }
        };
        this.shellEl.addEventListener("pointerdown", onPointerDownCapture, {capture: true});
        this.globalListeners.push(() => this.shellEl.removeEventListener("pointerdown", onPointerDownCapture, true));

        interface ActiveTouchSession {
            touchId: number;
            startX: number;
            startY: number;
            lastX: number;
            lastY: number;
            kind: "entry" | "nav" | "blank";
            entry?: ExplorerEntry;
            sourceEl?: HTMLElement;
            armed: boolean;
            dragging: boolean;
            yieldedToScroll: boolean;
            longPressCompleted: boolean;
            menuOpenedDuringPress: boolean;
            longPressTimer: number | null;
            menuHoldTimer: number | null;
            dragSources: ExplorerEntry[];
            ghostEl: HTMLElement | null;
            autoScrollRaf: number | null;
        }

        let session: ActiveTouchSession | null = null;
        let delayedMenuTimer: number | null = null;
        let shieldReleaseTimer: number | null = null;
        let shieldHolding = false;

        const clearDelayedMenuTimer = (): void => {
            if (delayedMenuTimer !== null) {
                window.clearTimeout(delayedMenuTimer);
                delayedMenuTimer = null;
            }
        };

        const removeMenuShield = (): void => {
            if (shieldReleaseTimer !== null) {
                window.clearTimeout(shieldReleaseTimer);
                shieldReleaseTimer = null;
            }
            shieldHolding = false;
            if (this.activeMenuShieldCleanup) {
                const cleanup = this.activeMenuShieldCleanup;
                this.activeMenuShieldCleanup = null;
                cleanup();
            }
        };

        const armMenuDismissShield = (holding: boolean): void => {
            removeMenuShield();
            shieldHolding = holding;

            const isInsideMenu = (target: EventTarget | null): boolean =>
                Boolean(target && typeof (target as Element).closest === "function" && (target as Element).closest(".b3-menu"));

            const blockOutsideDismiss = (ev: Event): void => {
                if (isInsideMenu(ev.target)) {
                    return;
                }
                ev.preventDefault();
                ev.stopPropagation();
                ev.stopImmediatePropagation?.();
            };

            const onFreshInteraction = (): void => {
                if (shieldHolding) {
                    return;
                }
                // 新一次点击或触摸开始后立刻撤掉护盾，确保点选菜单项或点外部关闭无延迟
                removeMenuShield();
            };

            const blockedEvents = ["pointerup", "mouseup", "mousedown", "click", "contextmenu"] as const;
            for (const type of blockedEvents) {
                this.doc.addEventListener(type, blockOutsideDismiss, {capture: true});
            }
            this.doc.addEventListener("touchstart", onFreshInteraction, {capture: true, passive: true});
            this.doc.addEventListener("pointerdown", onFreshInteraction, {capture: true});

            this.activeMenuShieldCleanup = () => {
                for (const type of blockedEvents) {
                    this.doc.removeEventListener(type, blockOutsideDismiss, true);
                }
                this.doc.removeEventListener("touchstart", onFreshInteraction, true);
                this.doc.removeEventListener("pointerdown", onFreshInteraction, true);
            };

            if (!holding) {
                shieldReleaseTimer = window.setTimeout(() => {
                    removeMenuShield();
                }, 450);
            }
        };

        const switchShieldToReleaseWindow = (): void => {
            if (!this.activeMenuShieldCleanup) {
                armMenuDismissShield(false);
                return;
            }
            shieldHolding = false;
            if (shieldReleaseTimer !== null) {
                window.clearTimeout(shieldReleaseTimer);
            }
            shieldReleaseTimer = window.setTimeout(() => {
                removeMenuShield();
            }, 450);
        };

        const onContextMenuCapture = (ev: MouseEvent): void => {
            const pointerType = (ev as MouseEvent & {pointerType?: string}).pointerType;
            if (pointerType === "mouse") {
                return;
            }
            if (
                session !== null
                || Date.now() < this.suppressContextMenuUntil
                || pointerType === "touch"
                || pointerType === "pen"
            ) {
                ev.preventDefault();
                ev.stopPropagation();
                ev.stopImmediatePropagation?.();
            }
        };
        this.shellEl.addEventListener("contextmenu", onContextMenuCapture, {capture: true});

        const stopAutoScroll = (s: ActiveTouchSession): void => {
            if (s.autoScrollRaf !== null && win) {
                win.cancelAnimationFrame(s.autoScrollRaf);
                s.autoScrollRaf = null;
            }
        };

        const cleanupSession = (): void => {
            this.activeTouchSessionCleanup = null;
            if (!session) {
                return;
            }
            const s = session;
            session = null;
            if (s.longPressTimer !== null) {
                window.clearTimeout(s.longPressTimer);
                s.longPressTimer = null;
            }
            if (s.menuHoldTimer !== null) {
                window.clearTimeout(s.menuHoldTimer);
                s.menuHoldTimer = null;
            }
            stopAutoScroll(s);
            s.sourceEl?.classList.remove("is-touch-armed");
            if (s.ghostEl) {
                s.ghostEl.remove();
                s.ghostEl = null;
            }
            this.clearDropHighlights();
        };

        const findDropTargetElement = (x: number, y: number, ghost: HTMLElement | null): HTMLElement | null => {
            if (ghost) {
                ghost.style.display = "none";
            }
            const hit = this.doc.elementFromPoint(x, y) as HTMLElement | null;
            if (ghost) {
                ghost.style.display = "";
            }
            if (!hit) {
                return null;
            }
            const dropEl = hit.closest<HTMLElement>("[data-drop-target-id]");
            return dropEl && this.shellEl.contains(dropEl) ? dropEl : null;
        };

        const updateTouchDragFeedback = (s: ActiveTouchSession, x: number, y: number): void => {
            if (s.ghostEl) {
                s.ghostEl.style.left = `${x + 14}px`;
                s.ghostEl.style.top = `${y - 20}px`;
            }
            this.clearDropHighlights();
            const dropEl = findDropTargetElement(x, y, s.ghostEl);
            if (dropEl) {
                const targetNotebookId = dropEl.dataset.dropNotebookId || "";
                const targetDocPath = dropEl.dataset.dropDocPath || "/";
                if (!isInvalidMoveTarget(s.dragSources, targetNotebookId, targetDocPath)) {
                    dropEl.classList.add("is-drop-target");
                }
            }
        };

        const ensureAutoScroll = (s: ActiveTouchSession): void => {
            if (!win || s.autoScrollRaf !== null) {
                return;
            }
            const step = (): void => {
                if (!session || session !== s || !s.dragging) {
                    s.autoScrollRaf = null;
                    return;
                }
                let scrolled = false;
                for (const scroller of [
                    this.mainEl.querySelector<HTMLElement>(".de-content"),
                    this.navPaneEl,
                ]) {
                    if (!scroller) {
                        continue;
                    }
                    const rect = scroller.getBoundingClientRect();
                    if (s.lastX >= rect.left && s.lastX <= rect.right && s.lastY >= rect.top && s.lastY <= rect.bottom) {
                        const dy = computeAutoScrollDelta(s.lastY, {top: rect.top, bottom: rect.bottom});
                        if (dy !== 0) {
                            scroller.scrollTop += dy;
                            scrolled = true;
                        }
                    }
                }
                if (scrolled) {
                    updateTouchDragFeedback(s, s.lastX, s.lastY);
                }
                s.autoScrollRaf = win.requestAnimationFrame(step);
            };
            s.autoScrollRaf = win.requestAnimationFrame(step);
        };

        const enterTouchDrag = (s: ActiveTouchSession, x: number, y: number): void => {
            if (s.dragging || !s.entry || s.entry.kind !== "doc") {
                return;
            }
            const tab = this.getActiveTab();
            if (!tab.selectedIds.includes(s.entry.id)) {
                tab.selectedIds = [s.entry.id];
                tab.selectionAnchorId = s.entry.id;
                this.syncSelectionClasses();
                this.renderCommandBar();
                this.renderStatusBar();
            }
            const selectedDocs = this.getSelectedEntries().filter((item) => item.kind === "doc");
            s.dragSources = selectedDocs.length > 0 ? selectedDocs : [s.entry];
            s.dragging = true;
            s.sourceEl?.classList.remove("is-touch-armed");

            const ghost = this.doc.createElement("div");
            ghost.className = "de-touch-ghost";
            ghost.textContent = s.dragSources.length > 1
                ? this.t("touchDragMulti", {count: s.dragSources.length})
                : s.dragSources[0].name;
            this.doc.body.appendChild(ghost);
            s.ghostEl = ghost;
            updateTouchDragFeedback(s, x, y);
            ensureAutoScroll(s);
        };

        const openContextMenuAt = (kind: "entry" | "nav" | "blank", entry: ExplorerEntry | undefined, x: number, y: number): void => {
            if (kind === "entry" && entry) {
                const tab = this.getActiveTab();
                if (!tab.selectedIds.includes(entry.id)) {
                    tab.selectedIds = [entry.id];
                    tab.selectionAnchorId = entry.id;
                    this.syncSelectionClasses();
                    this.renderCommandBar();
                    this.renderStatusBar();
                    void this.refreshDetailsForSelection();
                }
                const selected = this.getSelectedEntries();
                showEntryContextMenu(
                    this.doc,
                    {x, y},
                    selected.length > 0 ? selected : [entry],
                    this.buildContextMenuActions(),
                );
            } else if (kind === "nav" && entry) {
                showEntryContextMenu(
                    this.doc,
                    {x, y},
                    [entry],
                    this.buildContextMenuActions(),
                );
            } else {
                const tab = this.getActiveTab();
                showBlankContextMenu(
                    {x, y},
                    {
                        location: tab.location,
                        viewMode: tab.viewMode,
                        compactMode: tab.compactMode,
                        sortField: tab.sortField,
                        sortOrder: tab.sortOrder,
                        groupBy: tab.groupBy,
                    },
                    this.buildContextMenuActions(),
                );
            }
        };

        const onTouchStart = (ev: TouchEvent): void => {
            // 阻止事件继续冒泡到思源全局 touchDragBridge / event.ts，避免被强行劫持为桌面拖拽或重复菜单
            ev.stopPropagation();
            this.shellEl.classList.add("de-shell--touch");

            if (ev.touches.length !== 1) {
                cleanupSession();
                return;
            }
            const touch = ev.touches[0];
            const target = ev.target as HTMLElement | null;
            if (!target) {
                return;
            }
            if (target.closest("input, textarea, select, button, .de-splitter, .de-details-table__resizer, .de-tabbar__drag, .de-nav__expander, .de-rename-input")) {
                cleanupSession();
                return;
            }

            const entryEl = target.closest<HTMLElement>(".de-selectable[data-entry-id]");
            const navRowEl = !entryEl ? target.closest<HTMLElement>(".de-nav__row[data-nav-context='true']") : null;
            const inBlankContent = !entryEl && !navRowEl && Boolean(target.closest(".de-content"));

            let kind: "entry" | "nav" | "blank" | null = null;
            let entry: ExplorerEntry | undefined;
            let sourceEl: HTMLElement | undefined;

            if (entryEl?.dataset.entryId) {
                entry = this.resolveEntriesByIds([entryEl.dataset.entryId])[0];
                if (entry) {
                    kind = "entry";
                    sourceEl = entryEl;
                }
            } else if (navRowEl) {
                entry = this.navRowEntries.get(navRowEl);
                if (entry) {
                    kind = "nav";
                    sourceEl = navRowEl;
                }
            } else if (inBlankContent) {
                kind = "blank";
            }

            if (!kind) {
                cleanupSession();
                return;
            }

            cleanupSession();
            const nextSession: ActiveTouchSession = {
                touchId: touch.identifier,
                startX: touch.clientX,
                startY: touch.clientY,
                lastX: touch.clientX,
                lastY: touch.clientY,
                kind,
                entry,
                sourceEl,
                armed: false,
                dragging: false,
                yieldedToScroll: false,
                longPressCompleted: false,
                menuOpenedDuringPress: false,
                longPressTimer: null,
                menuHoldTimer: null,
                dragSources: [],
                ghostEl: null,
                autoScrollRaf: null,
            };

            const isDraggableDoc = kind === "entry" && entry?.kind === "doc";
            const delayMs = isDraggableDoc ? 350 : 450;
            nextSession.longPressTimer = window.setTimeout(() => {
                nextSession.longPressTimer = null;
                if (session !== nextSession || nextSession.yieldedToScroll || this.destroyed) {
                    return;
                }
                try {
                    navigator.vibrate?.(12);
                } catch {
                    // 忽略不支持震动的宿主环境
                }
                if (isDraggableDoc) {
                    nextSession.armed = true;
                    nextSession.sourceEl?.classList.add("is-touch-armed");
                    // 继续长按不动 400ms（累计 750ms）自动展开右键菜单，保持会话到抬手避免立即关闭
                    nextSession.menuHoldTimer = window.setTimeout(() => {
                        nextSession.menuHoldTimer = null;
                        if (
                            session !== nextSession
                            || nextSession.dragging
                            || nextSession.yieldedToScroll
                            || this.destroyed
                        ) {
                            return;
                        }
                        nextSession.armed = false;
                        nextSession.longPressCompleted = true;
                        nextSession.menuOpenedDuringPress = true;
                        nextSession.sourceEl?.classList.remove("is-touch-armed");
                        this.suppressNextClickUntil = Date.now() + 600;
                        this.suppressContextMenuUntil = Date.now() + 900;
                        armMenuDismissShield(true);
                        openContextMenuAt(nextSession.kind, nextSession.entry, nextSession.lastX, nextSession.lastY);
                    }, 400);
                } else {
                    nextSession.longPressCompleted = true;
                    nextSession.menuOpenedDuringPress = true;
                    this.suppressNextClickUntil = Date.now() + 600;
                    this.suppressContextMenuUntil = Date.now() + 900;
                    armMenuDismissShield(true);
                    openContextMenuAt(nextSession.kind, nextSession.entry, nextSession.lastX, nextSession.lastY);
                }
            }, delayMs);

            session = nextSession;
            this.activeTouchSessionCleanup = cleanupSession;
        };

        const onTouchMove = (ev: TouchEvent): void => {
            if (!session) {
                return;
            }
            const touch = Array.from(ev.touches).find((t) => t.identifier === session?.touchId);
            if (!touch) {
                cleanupSession();
                return;
            }
            const s = session;
            s.lastX = touch.clientX;
            s.lastY = touch.clientY;

            if (s.menuOpenedDuringPress) {
                return;
            }

            if (s.dragging) {
                ev.preventDefault();
                updateTouchDragFeedback(s, touch.clientX, touch.clientY);
                return;
            }

            if (s.armed) {
                if (isMoveBeyondThreshold(s.startX, s.startY, touch.clientX, touch.clientY, 10)) {
                    if (s.menuHoldTimer !== null) {
                        window.clearTimeout(s.menuHoldTimer);
                        s.menuHoldTimer = null;
                    }
                    this.suppressContextMenuUntil = Date.now() + 900;
                    ev.preventDefault();
                    enterTouchDrag(s, touch.clientX, touch.clientY);
                }
                return;
            }

            // 未达到长按门槛且手指发生滑动：立即放行给原生滚动
            if (isMoveBeyondThreshold(s.startX, s.startY, touch.clientX, touch.clientY, 10)) {
                s.yieldedToScroll = true;
                if (s.longPressTimer !== null) {
                    window.clearTimeout(s.longPressTimer);
                    s.longPressTimer = null;
                }
                if (s.menuHoldTimer !== null) {
                    window.clearTimeout(s.menuHoldTimer);
                    s.menuHoldTimer = null;
                }
            }
        };

        const onTouchEnd = (ev: TouchEvent): void => {
            ev.stopPropagation();
            if (!session) {
                return;
            }
            const touch = Array.from(ev.changedTouches).find((t) => t.identifier === session?.touchId);
            if (!touch) {
                return;
            }
            const s = session;

            if (s.menuOpenedDuringPress) {
                ev.preventDefault();
                this.suppressNextClickUntil = Date.now() + 600;
                this.suppressContextMenuUntil = Date.now() + 900;
                switchShieldToReleaseWindow();
                cleanupSession();
                return;
            }

            if (s.dragging) {
                ev.preventDefault();
                this.suppressNextClickUntil = Date.now() + 600;
                this.suppressContextMenuUntil = Date.now() + 900;
                const dropEl = findDropTargetElement(touch.clientX, touch.clientY, s.ghostEl);
                const sources = [...s.dragSources];
                const targetNotebookId = dropEl?.dataset.dropNotebookId || "";
                const targetDocPath = dropEl?.dataset.dropDocPath || "/";
                const targetId = dropEl?.dataset.dropTargetId || "";
                cleanupSession();
                if (dropEl && targetId) {
                    if (isInvalidMoveTarget(sources, targetNotebookId, targetDocPath)) {
                        showMessage(this.t("msgMoveInvalid"), 3000, "error");
                    } else {
                        void this.moveDocsToTarget(sources, targetId);
                    }
                }
                return;
            }

            if (s.armed) {
                ev.preventDefault();
                this.suppressNextClickUntil = Date.now() + 600;
                this.suppressContextMenuUntil = Date.now() + 900;
                const {kind, entry} = s;
                const x = touch.clientX;
                const y = touch.clientY;
                armMenuDismissShield(false);
                cleanupSession();
                clearDelayedMenuTimer();
                delayedMenuTimer = window.setTimeout(() => {
                    delayedMenuTimer = null;
                    if (!this.destroyed) {
                        openContextMenuAt(kind, entry, x, y);
                    }
                }, 30);
                return;
            }

            // 常规轻点主区条目：识别触屏双击打开/进入文件夹
            if (!s.yieldedToScroll && !s.longPressCompleted && s.kind === "entry" && s.entry && !this.touchMultiSelectMode) {
                const nextTap: TapRecord = {
                    id: s.entry.id,
                    time: Date.now(),
                    x: touch.clientX,
                    y: touch.clientY,
                };
                if (isDoubleTapMatch(this.lastTapRecord, nextTap)) {
                    this.lastTapRecord = null;
                    this.suppressNextDblClickUntil = Date.now() + 500;
                    const tappedEntry = s.entry;
                    cleanupSession();
                    this.handleEntryDoubleClick(tappedEntry);
                    return;
                }
                this.lastTapRecord = nextTap;
            }

            cleanupSession();
        };

        const onTouchCancel = (): void => {
            if (session?.menuOpenedDuringPress) {
                this.suppressContextMenuUntil = Date.now() + 900;
                switchShieldToReleaseWindow();
            }
            cleanupSession();
        };

        this.shellEl.addEventListener("touchstart", onTouchStart, {passive: true});
        this.shellEl.addEventListener("touchmove", onTouchMove, {passive: false});
        this.shellEl.addEventListener("touchend", onTouchEnd, {passive: false});
        this.shellEl.addEventListener("touchcancel", onTouchCancel, {passive: true});

        this.globalListeners.push(() => {
            clearDelayedMenuTimer();
            removeMenuShield();
            cleanupSession();
            this.shellEl.removeEventListener("contextmenu", onContextMenuCapture, true);
            this.shellEl.removeEventListener("touchstart", onTouchStart);
            this.shellEl.removeEventListener("touchmove", onTouchMove);
            this.shellEl.removeEventListener("touchend", onTouchEnd);
            this.shellEl.removeEventListener("touchcancel", onTouchCancel);
        });
    }

    private handleEntryClick(entry: ExplorerEntry, event: MouseEvent): void {
        const tab = this.getActiveTab();
        const orderedIds = this.getAllVisibleEntries(tab).map((e) => e.id);
        const isCtrl = event.ctrlKey || event.metaKey || this.touchMultiSelectMode;

        if (event.shiftKey) {
            tab.selectedIds = computeRangeSelection(orderedIds, tab.selectionAnchorId, entry.id);
            if (!tab.selectionAnchorId) {
                tab.selectionAnchorId = entry.id;
            }
        } else if (isCtrl) {
            if (tab.selectedIds.includes(entry.id)) {
                tab.selectedIds = tab.selectedIds.filter((id) => id !== entry.id);
            } else {
                tab.selectedIds = [...tab.selectedIds, entry.id];
            }
            tab.selectionAnchorId = entry.id;
        } else {
            tab.selectedIds = [entry.id];
            tab.selectionAnchorId = entry.id;
        }

        this.syncSelectionClasses();
        this.renderCommandBar();
        this.renderStatusBar();
        void this.refreshDetailsForSelection();
    }

    private handleEntryDoubleClick(entry: ExplorerEntry): void {
        if (entry.kind === "notebook") {
            if (entry.closed) {
                void this.openClosedNotebooks([entry]);
                return;
            }
            void this.navigateTo({
                kind: "notebook",
                notebookId: entry.notebookId,
                notebookName: entry.notebookName,
            });
            return;
        }

        if (entry.subFileCount > 0 && this.settings.doubleClickMode === "enter-folder") {
            void this.navigateTo({
                kind: "doc",
                notebookId: entry.notebookId,
                notebookName: entry.notebookName,
                docId: entry.id,
                docPath: entry.path,
                docName: entry.name,
                hPath: entry.hPath,
            });
            return;
        }

        this.openDocInSiYuan(entry, this.getPrimaryOpenMode());
    }

    private syncSelectionClasses(): void {
        const tab = this.getActiveTab();
        const selected = new Set(tab.selectedIds);
        this.mainEl.querySelectorAll<HTMLElement>(".de-selectable").forEach((el) => {
            const id = el.dataset.entryId || "";
            el.classList.toggle("is-selected", selected.has(id));
        });
    }

    // ==================== 6. 右侧详情与摘要预览窗格 ====================

    private async refreshDetailsForSelection(): Promise<void> {
        if (!this.showDetailsPane || this.destroyed) {
            return;
        }
        const selected = this.getSelectedEntries();
        if (selected.length !== 1) {
            this.currentDetail = null;
            this.currentDetailEntry = null;
            this.detailLoading = false;
            this.renderDetailsPane();
            return;
        }

        const single = selected[0];
        this.currentDetailEntry = single;
        if (single.kind === "notebook") {
            this.currentDetail = null;
            this.detailLoading = false;
            this.renderDetailsPane();
            return;
        }

        const seq = ++this.detailRequestSeq;
        this.detailLoading = true;
        this.renderDetailsPane();
        try {
            const detail = await api.getDocDetail(single.id, single);
            if (this.destroyed || seq !== this.detailRequestSeq) {
                return;
            }
            this.currentDetail = detail;
        } catch (error) {
            logger.warn("Failed to load doc detail:", error);
            if (seq === this.detailRequestSeq) {
                this.currentDetail = null;
            }
        } finally {
            if (!this.destroyed && seq === this.detailRequestSeq) {
                this.detailLoading = false;
                this.renderDetailsPane();
            }
        }
    }

    private renderDetailsPane(): void {
        if (!this.showDetailsPane) {
            this.lastDetailsSelectionKey = "";
            return;
        }
        this.detailsPaneEl.replaceChildren();
        const selected = this.getSelectedEntries();
        const selectionKey = selected.map((e) => e.id).join(",");
        const shouldAnimateDetails = selectionKey !== this.lastDetailsSelectionKey;
        this.lastDetailsSelectionKey = selectionKey;
        const detailsHost = this.doc.createElement("div");
        detailsHost.className = `de-details__inner${shouldAnimateDetails ? " de-details__body--enter" : ""}`;
        this.detailsPaneEl.appendChild(detailsHost);

        if (selected.length === 0) {
            const empty = this.doc.createElement("div");
            empty.className = "de-details__empty";
            empty.appendChild(createSvgIcon(this.doc, "iconInfo", "de-details__empty-icon"));
            const text = this.doc.createElement("p");
            text.textContent = this.t("detailsNoSelection");
            empty.appendChild(text);
            detailsHost.appendChild(empty);
            return;
        }

        if (selected.length > 1) {
            const multi = this.doc.createElement("div");
            multi.className = "de-details__multi";
            multi.appendChild(createSvgIcon(this.doc, "iconFilesRoot", "de-details__hero-icon"));
            const title = this.doc.createElement("h3");
            title.textContent = this.t("detailsMultiSelected", {count: selected.length});
            const totalBytes = selected.reduce((sum, item) => sum + item.size, 0);
            const sub = this.doc.createElement("p");
            sub.className = "de-details__muted";
            sub.textContent = this.t("detailsMultiTotalSize", {
                size: totalBytes > 0 ? `${Math.round(totalBytes / 1024)} KB` : "0 B",
            });
            multi.append(title, sub);
            detailsHost.appendChild(multi);
            return;
        }

        const entry = this.currentDetailEntry ?? selected[0];
        const header = this.doc.createElement("div");
        header.className = "de-details__header";
        header.appendChild(
            renderFileTreeIconElement(
                this.doc,
                this.currentDetail?.icon || entry.icon,
                this.getDefaultIconKind(entry),
                "de-details__hero",
                entry.id,
            ),
        );

        const titleEl = this.doc.createElement("h3");
        titleEl.className = "de-details__title";
        titleEl.textContent = this.currentDetail?.title || entry.name;
        header.appendChild(titleEl);

        const subType = this.doc.createElement("div");
        subType.className = "de-details__subtitle";
        subType.textContent = this.getEntryTypeLabel(entry);
        header.appendChild(subType);

        if (entry.kind === "doc") {
            const actions = this.doc.createElement("div");
            actions.className = "de-details__actions";

            const primaryOpen = this.getPrimaryOpenMeta();
            const openBtn = this.doc.createElement("button");
            openBtn.type = "button";
            openBtn.className = "b3-button b3-button--outline b3-button--focus-visible de-details__action-btn";
            openBtn.title = this.t("openDocWithMode", {mode: primaryOpen.label});
            openBtn.appendChild(createSvgIcon(this.doc, primaryOpen.icon, "de-btn-icon"));
            const openBtnLabel = this.doc.createElement("span");
            openBtnLabel.textContent = this.t("openDoc");
            openBtn.appendChild(openBtnLabel);
            openBtn.addEventListener("click", () => this.openDocInSiYuan(entry, primaryOpen.mode));
            actions.appendChild(openBtn);

            const secondaryOpen = this.getSecondaryOpenMeta();
            const secondaryOpenBtn = this.doc.createElement("button");
            secondaryOpenBtn.type = "button";
            secondaryOpenBtn.className = "b3-button b3-button--text b3-button--focus-visible de-details__action-btn";
            secondaryOpenBtn.textContent = secondaryOpen.label;
            secondaryOpenBtn.addEventListener("click", () => this.openDocInSiYuan(entry, secondaryOpen.mode));
            actions.appendChild(secondaryOpenBtn);

            if (entry.subFileCount > 0) {
                const enterBtn = this.doc.createElement("button");
                enterBtn.type = "button";
                enterBtn.className = "b3-button b3-button--text b3-button--focus-visible de-details__action-btn";
                enterBtn.textContent = this.t("enterFolder");
                enterBtn.addEventListener("click", () => {
                    void this.navigateTo({
                        kind: "doc",
                        notebookId: entry.notebookId,
                        notebookName: entry.notebookName,
                        docId: entry.id,
                        docPath: entry.path,
                        docName: entry.name,
                        hPath: entry.hPath,
                    });
                });
                actions.appendChild(enterBtn);
            }
            header.appendChild(actions);
        }

        detailsHost.appendChild(header);

        // 元信息属性表
        const propsSection = this.doc.createElement("div");
        propsSection.className = "de-details__section";
        const propsHeading = this.doc.createElement("div");
        propsHeading.className = "de-details__section-title";
        propsHeading.textContent = this.t("detailsProperties");
        propsSection.appendChild(propsHeading);

        const propList = this.doc.createElement("dl");
        propList.className = "de-details__props";

        const detail = this.currentDetail;
        const rows: Array<[string, string]> =
            entry.kind === "notebook"
                ? [
                    [this.t("detailsNotebook"), entry.notebookName],
                    [this.t("detailsDocId"), entry.id],
                ]
                : [
                    [this.t("detailsNotebook"), detail?.notebookName || entry.notebookName],
                    [this.t("detailsPath"), detail?.hPath || entry.hPath],
                    [this.t("detailsModified"), detail?.hMtime || entry.hMtime],
                    [this.t("detailsCreated"), detail?.hCtime || entry.hCtime],
                    [this.t("colSubDocs"), String(detail?.subFileCount ?? entry.subFileCount)],
                    [this.t("detailsRefs"), detail ? String(detail.refCount) : "—"],
                    [this.t("detailsAlias"), detail?.alias || entry.alias],
                    [this.t("detailsBookmark"), detail?.bookmark || entry.bookmark],
                    [this.t("detailsMemo"), detail?.memo || entry.memo],
                    [this.t("detailsDocId"), entry.id],
                ];

        for (const [k, v] of rows) {
            if (!v) {
                continue;
            }
            const dt = this.doc.createElement("dt");
            dt.textContent = k;
            const dd = this.doc.createElement("dd");
            dd.textContent = v;
            dd.title = v;
            propList.append(dt, dd);
        }

        const tags = detail?.tags ?? entry.tags;
        if (tags.length > 0) {
            const dt = this.doc.createElement("dt");
            dt.textContent = this.t("detailsTags");
            const dd = this.doc.createElement("dd");
            dd.className = "de-details__tags";
            for (const tag of tags) {
                const chip = this.doc.createElement("span");
                chip.className = "de-tag-chip";
                chip.textContent = `#${tag}`;
                dd.appendChild(chip);
            }
            propList.append(dt, dd);
        }

        propsSection.appendChild(propList);
        detailsHost.appendChild(propsSection);

        // 正文摘要预览
        if (entry.kind === "doc") {
            const previewSection = this.doc.createElement("div");
            previewSection.className = "de-details__section de-details__section--preview";
            const previewTitle = this.doc.createElement("div");
            previewTitle.className = "de-details__section-title";
            previewTitle.textContent = this.t("detailsPreview");
            previewSection.appendChild(previewTitle);

            const body = this.doc.createElement("div");
            body.className = "de-details__preview-text";
            if (this.detailLoading) {
                body.textContent = this.t("loading");
            } else {
                body.textContent = detail?.previewText || this.t("detailsNoPreview");
            }
            previewSection.appendChild(body);
            detailsHost.appendChild(previewSection);
        }
    }

    // ==================== 7. 底部状态栏 ====================

    private renderStatusBar(): void {
        const tab = this.getActiveTab();
        const visible = this.getAllVisibleEntries(tab);
        this.statusbarEl.replaceChildren();

        const left = this.doc.createElement("div");
        left.className = "de-statusbar__left";
        const parts = [this.t("itemsCount", {count: visible.length})];
        if (tab.selectedIds.length > 0) {
            parts.push(this.t("selectedCount", {count: tab.selectedIds.length}));
        }
        if (tab.loading) {
            parts.push(this.t("loading"));
        }
        left.textContent = parts.join("  |  ");

        const right = this.doc.createElement("div");
        right.className = "de-statusbar__right";

        const detailsBtn = this.doc.createElement("button");
        detailsBtn.type = "button";
        detailsBtn.className = `de-statusbar__view-btn${tab.viewMode === "details" ? " is-active" : ""}`;
        detailsBtn.title = this.t("viewDetails");
        detailsBtn.appendChild(createSvgIcon(this.doc, "iconList", "de-statusbar__icon"));
        detailsBtn.addEventListener("click", () => {
            tab.viewMode = "details";
            this.pendingContentTransition = "view";
            this.emitStateChange();
            this.renderMainPane();
            this.renderStatusBar();
        });

        const largeBtn = this.doc.createElement("button");
        largeBtn.type = "button";
        largeBtn.className = `de-statusbar__view-btn${tab.viewMode === "large-icons" ? " is-active" : ""}`;
        largeBtn.title = this.t("viewLargeIcons");
        largeBtn.appendChild(createSvgIcon(this.doc, "iconLayoutGrid", "de-statusbar__icon"));
        largeBtn.addEventListener("click", () => {
            tab.viewMode = "large-icons";
            this.pendingContentTransition = "view";
            this.emitStateChange();
            this.renderMainPane();
            this.renderStatusBar();
        });

        right.append(detailsBtn, largeBtn);
        this.statusbarEl.append(left, right);
    }

    // ==================== 导航与操作动作 ====================

    private async navigateTo(
        location: ExplorerLocation,
        transition: "forward" | "back" = "forward",
    ): Promise<void> {
        const tab = this.getActiveTab();
        this.editingAddress = false;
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
        this.pendingContentTransition = transition;
        this.emitStateChange();
        await this.loadTabContent(tab);
    }

    private goBack(): void {
        const tab = this.getActiveTab();
        if (!canGoBack(tab.historyIndex)) {
            return;
        }
        tab.historyIndex -= 1;
        tab.location = tab.history[tab.historyIndex];
        tab.searchQuery = tab.location.kind === "search" ? tab.location.query : "";
        tab.selectedIds = [];
        tab.selectionAnchorId = null;
        this.pendingContentTransition = "back";
        this.emitStateChange();
        void this.loadTabContent(tab);
    }

    private goForward(): void {
        const tab = this.getActiveTab();
        if (!canGoForward(tab.history, tab.historyIndex)) {
            return;
        }
        tab.historyIndex += 1;
        tab.location = tab.history[tab.historyIndex];
        tab.searchQuery = tab.location.kind === "search" ? tab.location.query : "";
        tab.selectedIds = [];
        tab.selectionAnchorId = null;
        this.pendingContentTransition = "forward";
        this.emitStateChange();
        void this.loadTabContent(tab);
    }

    private goUp(): void {
        const tab = this.getActiveTab();
        const parent = getParentLocation(tab.location);
        if (parent) {
            void this.navigateTo(parent, "back");
        }
    }

    private async refreshActiveTab(): Promise<void> {
        await this.reloadNotebooks();
        await this.loadTabContent(this.getActiveTab());
    }

    private canCreateDocInCurrentLocation(): boolean {
        const loc = this.getActiveTab().location;
        if (loc.kind === "notebook") {
            const nb = this.notebooks.find((n) => n.id === loc.notebookId);
            return Boolean(nb && !nb.closed);
        }
        return loc.kind === "doc";
    }

    private canPaste(): boolean {
        return Boolean(this.clipboard && this.clipboard.items.length > 0);
    }

    private setClipboard(mode: "copy" | "cut", items: ExplorerEntry[]): void {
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

    private selectAll(): void {
        const tab = this.getActiveTab();
        const ordered = this.getAllVisibleEntries(tab);
        tab.selectedIds = ordered.map((e) => e.id);
        tab.selectionAnchorId = ordered[0]?.id ?? null;
        this.syncSelectionClasses();
        this.renderCommandBar();
        this.renderStatusBar();
        void this.refreshDetailsForSelection();
    }

    private invertSelection(): void {
        const tab = this.getActiveTab();
        const current = new Set(tab.selectedIds);
        const ordered = this.getAllVisibleEntries(tab);
        tab.selectedIds = ordered.filter((e) => !current.has(e.id)).map((e) => e.id);
        tab.selectionAnchorId = tab.selectedIds[0] ?? null;
        this.syncSelectionClasses();
        this.renderCommandBar();
        this.renderStatusBar();
        void this.refreshDetailsForSelection();
    }

    private canOpenWindow(): boolean {
        if (this.mode === "window" && this.onOpenDoc) {
            return true;
        }
        return (
            typeof openWindow === "function"
            && (typeof getFrontend !== "function" || getFrontend() !== "browser-desktop")
        );
    }

    private getPrimaryOpenMode(): DocOpenMode {
        const configured = this.settings.docOpenModes[this.mode].primary;
        return resolveEffectiveDocOpenMode(configured, this.canOpenWindow());
    }

    private getPrimaryOpenMeta(): {mode: DocOpenMode; icon: string; label: string} {
        const mode = this.getPrimaryOpenMode();
        const meta = getDocOpenModeMeta(mode);
        return {
            mode,
            icon: meta.icon,
            label: this.t(meta.labelKey),
        };
    }

    private getSecondaryOpenMode(): DocOpenMode {
        const configured = this.settings.docOpenModes[this.mode].secondary;
        return resolveEffectiveDocOpenMode(configured, this.canOpenWindow());
    }

    private getSecondaryOpenMeta(): {mode: DocOpenMode; icon: string; label: string} {
        const mode = this.getSecondaryOpenMode();
        const meta = getDocOpenModeMeta(mode);
        return {
            mode,
            icon: meta.icon,
            label: this.t(meta.labelKey),
        };
    }

    private openDocInSiYuan(entry: ExplorerEntry, mode: DocOpenMode): void {
        this.openDocById(entry.id, mode);
    }

    private openDocsInSiYuan(entries: ExplorerEntry[], mode: DocOpenMode): void {
        const docs = entries.filter((e) => e.kind === "doc");
        if (docs.length === 0) {
            return;
        }
        const effectiveMode = resolveEffectiveDocOpenMode(mode, this.canOpenWindow());
        for (const doc of docs) {
            this.openDocByIdImpl(doc.id, effectiveMode, false);
        }
        if (effectiveMode !== "new-window" && this.mode === "dialog" && this.settings.closeDialogOnOpen) {
            this.onRequestClose?.();
        }
    }

    private openDocById(docId: string, mode: DocOpenMode): void {
        this.openDocByIdImpl(docId, mode, true);
    }

    private openDocByIdImpl(docId: string, mode: DocOpenMode, allowAutoClose: boolean): void {
        const effectiveMode = resolveEffectiveDocOpenMode(mode, this.canOpenWindow());
        if (this.onOpenDoc) {
            this.onOpenDoc(docId, effectiveMode);
            return;
        }
        if (effectiveMode === "new-window") {
            if (typeof openWindow === "function") {
                openWindow({doc: {id: docId}});
            }
        } else if (effectiveMode === "current-tab") {
            void openTab({app: this.plugin.app, doc: {id: docId}, removeCurrentTab: true});
        } else if (effectiveMode === "preview") {
            void openTab({app: this.plugin.app, doc: {id: docId, mode: "preview"}, removeCurrentTab: false});
        } else if (effectiveMode === "split-right") {
            void openTab({app: this.plugin.app, doc: {id: docId}, position: "right"});
        } else if (effectiveMode === "split-bottom") {
            void openTab({app: this.plugin.app, doc: {id: docId}, position: "bottom"});
        } else {
            void openTab({app: this.plugin.app, doc: {id: docId}, removeCurrentTab: false});
        }
        if (
            allowAutoClose
            && effectiveMode !== "new-window"
            && this.mode === "dialog"
            && this.settings.closeDialogOnOpen
        ) {
            this.onRequestClose?.();
        }
    }

    private async openClosedNotebooks(entries: ExplorerEntry[]): Promise<void> {
        const closed = entries.filter((e) => e.kind === "notebook");
        if (closed.length === 0) {
            return;
        }
        try {
            for (const entry of closed) {
                await api.openNotebook(entry.notebookId);
                this.undoManager.push({
                    kind: "open-notebook",
                    notebookId: entry.notebookId,
                    notebookName: entry.notebookName,
                    label: this.t("undoActionOpenNotebook", {name: entry.notebookName}),
                });
            }
            this.renderCommandBar();
            await this.reloadNotebooks();
            if (closed.length === 1) {
                await this.navigateTo({
                    kind: "notebook",
                    notebookId: closed[0].notebookId,
                    notebookName: closed[0].notebookName,
                });
            } else {
                await this.loadTabContent(this.getActiveTab());
            }
        } catch (error) {
            showMessage(this.t("msgOperationFailed", {error: String(error)}), 5000, "error");
        }
    }

    private closeNotebooksWithConfirm(entries: ExplorerEntry[]): void {
        const targets = entries.filter((e) => e.kind === "notebook");
        if (targets.length === 0) {
            return;
        }
        const names = targets.map((e) => e.name).join("、");
        this.openConfirmDialog({
            title: this.t("confirmCloseNotebookTitle"),
            message: this.t("confirmCloseNotebook", {name: names}),
            confirmLabel: this.t("confirm"),
            onConfirm: async () => {
                for (const entry of targets) {
                    await api.closeNotebook(entry.notebookId);
                    this.undoManager.push({
                        kind: "close-notebook",
                        notebookId: entry.notebookId,
                        notebookName: entry.name,
                        label: this.t("undoActionCloseNotebook", {name: entry.name}),
                    });
                }
                await this.refreshActiveTab();
            },
        });
    }

    private deleteNotebooksWithConfirm(entries: ExplorerEntry[]): void {
        const targets = entries.filter((e) => e.kind === "notebook");
        if (targets.length === 0) {
            return;
        }
        if (targets.some((e) => HELP_NOTEBOOK_IDS.has(e.notebookId))) {
            showMessage(this.t("msgHelpNotebookImmutable"), 3500, "error");
            return;
        }
        const message =
            targets.length === 1
                ? this.t("confirmDeleteNotebookSingle", {name: targets[0].name})
                : this.t("confirmDeleteNotebookMulti", {count: targets.length});
        this.openConfirmDialog({
            title: this.t("confirmDeleteNotebookTitle"),
            message,
            confirmLabel: this.t("delete"),
            isDelete: true,
            onConfirm: async () => {
                const deletedIds = new Set(targets.map((n) => n.notebookId));
                for (const nb of targets) {
                    await api.removeNotebook(nb.notebookId);
                    this.expandedNotebookIds.delete(nb.notebookId);
                }
                this.navTreeState.clear();
                const remainingPins = this.settings.pinnedItems.filter((p) => !deletedIds.has(p.notebookId));
                if (remainingPins.length !== this.settings.pinnedItems.length) {
                    try {
                        this.settings = await this.store.update({pinnedItems: remainingPins});
                    } catch {
                        // 清理固定项失败不影响删除结果
                    }
                }
                await this.reloadNotebooks();
                const tab = this.getActiveTab();
                if (
                    (tab.location.kind === "notebook" || tab.location.kind === "doc")
                    && deletedIds.has(tab.location.notebookId)
                ) {
                    await this.navigateTo({kind: "home"}, "back");
                } else {
                    await this.loadTabContent(tab);
                }
                showMessage(this.t("msgNotebookDeleted", {count: targets.length}), 2500);
            },
        });
    }

    private async promptCreateDoc(targetEntry?: ExplorerEntry): Promise<void> {
        let notebookId = "";
        let parentPath = "/";

        if (targetEntry) {
            notebookId = targetEntry.notebookId;
            parentPath = targetEntry.kind === "notebook" ? "/" : targetEntry.path;
        } else {
            const loc = this.getActiveTab().location;
            if (loc.kind === "notebook") {
                notebookId = loc.notebookId;
                parentPath = "/";
            } else if (loc.kind === "doc") {
                notebookId = loc.notebookId;
                parentPath = loc.docPath;
            }
        }

        this.promptCreateDocAt(notebookId, parentPath);
    }

    private promptCreateSiblingDoc(entry: ExplorerEntry): void {
        if (entry.kind !== "doc") {
            this.promptCreateDocAt(entry.notebookId, "/");
            return;
        }
        const norm = normalizeDocPath(entry.path);
        const idx = norm.lastIndexOf("/");
        const parentPath = idx <= 0 ? "/" : `${norm.slice(0, idx)}.sy`;
        this.promptCreateDocAt(entry.notebookId, parentPath);
    }

    private promptCreateDocAt(notebookId: string, parentPath: string): void {
        if (!notebookId) {
            return;
        }
        const nb = this.notebooks.find((n) => n.id === notebookId);
        if (nb?.closed) {
            showMessage(this.t("msgReadOnlyNotebookClosed"), 3500, "error");
            return;
        }

        openInputDialog({
            title: this.t("promptNewDocTitle"),
            value: this.t("promptDefaultDocName"),
            onConfirm: (value, dialog) => {
                const title = value.trim();
                if (!title) {
                    showMessage(this.t("msgCannotRenameEmpty"), 3000, "error");
                    return;
                }
                void (async () => {
                    try {
                        const createdId = await api.createDoc(notebookId, parentPath, title, "");
                        dialog.destroy();
                        if (createdId) {
                            this.undoManager.push({
                                kind: "create-doc",
                                docId: createdId,
                                notebookId,
                                title,
                                label: this.t("undoActionCreateDoc", {name: title}),
                            });
                        }
                        showMessage(this.t("msgCreatedDoc", {name: title}), 2500);
                        await this.loadTabContent(this.getActiveTab());
                        this.focusShellSafely();
                    } catch (error) {
                        showMessage(this.t("msgOperationFailed", {error: String(error)}), 5000, "error");
                    }
                })();
            },
        });
    }

    private async createDailyNoteForNotebook(entry: ExplorerEntry): Promise<void> {
        try {
            const {id} = await api.createDailyNote(entry.notebookId);
            this.openDocById(id, this.getPrimaryOpenMode());
            this.navTreeState.clear();
            await this.loadTabContent(this.getActiveTab());
        } catch (error) {
            showMessage(this.t("msgOperationFailed", {error: String(error)}), 5000, "error");
        }
    }

    private promptCreateNotebook(): void {
        openInputDialog({
            title: this.t("promptNewNotebookTitle"),
            value: this.t("promptDefaultNotebookName"),
            onConfirm: (value, dialog) => {
                const name = value.trim();
                if (!name) {
                    showMessage(this.t("msgCannotRenameEmpty"), 3000, "error");
                    return;
                }
                void (async () => {
                    try {
                        await api.createNotebook(name);
                        dialog.destroy();
                        showMessage(this.t("msgCreatedNotebook", {name}), 2500);
                        await this.refreshActiveTab();
                    } catch (error) {
                        showMessage(this.t("msgOperationFailed", {error: String(error)}), 5000, "error");
                    }
                })();
            },
        });
    }

    private startRename(entry: ExplorerEntry): void {
        if (entry.kind === "notebook" && entry.closed) {
            showMessage(this.t("msgReadOnlyNotebookClosed"), 3000, "error");
            return;
        }
        this.renamingId = entry.id;
        this.renderMainPane();
    }

    private async performRename(entry: ExplorerEntry, nextTitle: string): Promise<void> {
        const oldTitle = entry.name;
        try {
            if (entry.kind === "notebook") {
                await api.renameNotebook(entry.notebookId, nextTitle);
                this.undoManager.push({
                    kind: "rename-notebook",
                    notebookId: entry.notebookId,
                    oldName: oldTitle,
                    newName: nextTitle,
                    label: this.t("undoActionRename", {name: nextTitle}),
                });
                await this.reloadNotebooks();
            } else {
                await api.renameDoc(entry.notebookId, entry.path, nextTitle);
                this.undoManager.push({
                    kind: "rename-doc",
                    docId: entry.id,
                    notebookId: entry.notebookId,
                    docPath: entry.path,
                    oldTitle,
                    newTitle: nextTitle,
                    label: this.t("undoActionRename", {name: nextTitle}),
                });
            }
            const pinnedIdx = this.settings.pinnedItems.findIndex(
                (pin) => pin.kind === entry.kind && pin.id === entry.id,
            );
            if (pinnedIdx >= 0) {
                const nextPins = this.settings.pinnedItems.map((pin, idx) =>
                    idx === pinnedIdx
                        ? {
                            ...pin,
                            name: nextTitle,
                            ...(entry.kind === "notebook" ? {notebookName: nextTitle} : {}),
                        }
                        : pin,
                );
                try {
                    this.settings = await this.store.update({pinnedItems: nextPins});
                } catch {
                    // 固定项同步失败不影响主重命名结果
                }
            }
            showMessage(this.t("msgRenamed", {name: nextTitle}), 2500);
            await this.loadTabContent(this.getActiveTab());
            this.focusShellSafely();
        } catch (error) {
            showMessage(this.t("msgOperationFailed", {error: String(error)}), 5000, "error");
            this.renderMainPane();
        }
    }

    private deleteDocs(entries: ExplorerEntry[]): void {
        const docs = entries.filter((e) => e.kind === "doc");
        if (docs.length === 0) {
            return;
        }
        const message =
            docs.length === 1
                ? this.t("confirmDeleteSingle", {name: docs[0].name})
                : this.t("confirmDeleteMulti", {count: docs.length});
        this.openConfirmDialog({
            title: this.t("confirmDeleteTitle"),
            message,
            confirmLabel: this.t("delete"),
            isDelete: true,
            onConfirm: async () => {
                const deletedAtMs = Date.now();
                const snapshots = docs.map((item) => ({
                    docId: item.id,
                    notebookId: item.notebookId,
                    docPath: item.path,
                    name: item.name,
                }));
                for (const item of docs) {
                    await api.removeDoc(item.notebookId, item.path);
                }
                this.undoManager.push({
                    kind: "delete-docs",
                    docs: snapshots,
                    deletedAtMs,
                    label: this.t("undoActionDelete", {count: snapshots.length}),
                });
                showMessage(this.t("msgDeleted", {count: docs.length}), 2500);
                await this.loadTabContent(this.getActiveTab());
            },
        });
    }

    private openConfirmDialog(options: {
        title: string;
        message: string;
        confirmLabel: string;
        isDelete?: boolean;
        onConfirm: () => Promise<void> | void;
    }): void {
        let pending = false;
        const dialog = new Dialog({
            title: options.title,
            width: "520px",
            beforeClose: () => !pending,
            content: `<div class="b3-dialog__content"><div class="ft__breakword"></div></div>
<div class="b3-dialog__action de-dialog-action">
    <button type="button" class="b3-button b3-button--cancel b3-button--focus-visible" id="deConfirmCancelBtn"></button>
    <div class="fn__space"></div>
    <button type="button" class="b3-button ${options.isDelete ? "b3-button--remove de-btn-danger-outline" : "b3-button--text"} b3-button--focus-visible" id="deConfirmOkBtn"></button>
</div>`,
        });

        const msgEl = dialog.element.querySelector<HTMLElement>(".ft__breakword");
        const cancelBtn = dialog.element.querySelector<HTMLButtonElement>("#deConfirmCancelBtn");
        const okBtn = dialog.element.querySelector<HTMLButtonElement>("#deConfirmOkBtn");
        if (msgEl) {
            msgEl.textContent = options.message;
        }
        if (cancelBtn) {
            cancelBtn.textContent = this.t("cancel");
            cancelBtn.addEventListener("click", () => {
                if (!pending) {
                    dialog.destroy();
                }
            });
        }
        if (okBtn) {
            okBtn.textContent = options.confirmLabel;
            okBtn.addEventListener("click", () => {
                if (pending) {
                    return;
                }
                pending = true;
                if (cancelBtn) {
                    cancelBtn.disabled = true;
                }
                okBtn.disabled = true;
                void Promise.resolve(options.onConfirm())
                    .then(() => {
                        pending = false;
                        dialog.destroy();
                        this.focusShellSafely();
                    })
                    .catch((error) => {
                        pending = false;
                        if (cancelBtn && cancelBtn.isConnected) {
                            cancelBtn.disabled = false;
                        }
                        if (okBtn.isConnected) {
                            okBtn.disabled = false;
                        }
                        showMessage(this.t("msgOperationFailed", {error: String(error)}), 5000, "error");
                    });
            });
        }
        dialog.element.addEventListener("keydown", (ev) => {
            if (ev.key === "Escape" && !pending) {
                ev.preventDefault();
                ev.stopPropagation();
                dialog.destroy();
            }
        });
        dialog.element.tabIndex = -1;
        dialog.element.focus({preventScroll: true});
    }

    private async openProperties(target: ExplorerEntry | ExplorerLocation): Promise<void> {
        if (target.kind === "doc") {
            const docId = "docId" in target ? target.docId : target.id;
            try {
                const attrs = await api.getBlockAttrs(docId);
                openAttributePanel({
                    data: attrs,
                    focusName: "bookmark",
                });
            } catch (error) {
                showMessage(this.t("msgOperationFailed", {error: String(error)}), 4000, "error");
            }
            return;
        }
        if (target.kind === "notebook") {
            const notebookName = "name" in target ? target.name : target.notebookName;
            await this.openNotebookPropertiesDialog(target.notebookId, notebookName);
        }
    }

    private async openNotebookPropertiesDialog(notebookId: string, notebookName: string): Promise<void> {
        const nb = this.notebooks.find((item) => item.id === notebookId);
        const conf = await api.getNotebookConf(notebookId);
        if (this.destroyed) {
            return;
        }

        const dialog = new Dialog({
            title: this.t("notebookPropertiesTitle"),
            width: "480px",
            content: `<div class="b3-dialog__content de-nb-props"></div>
<div class="b3-dialog__action de-dialog-action">
    <button type="button" class="b3-button b3-button--outline b3-button--focus-visible" id="deNbPropCopyId"></button>
    <div class="fn__space"></div>
    <button type="button" class="b3-button b3-button--text b3-button--focus-visible" id="deNbPropClose"></button>
</div>`,
        });

        const body = dialog.element.querySelector<HTMLElement>(".de-nb-props");
        if (body) {
            const dl = this.doc.createElement("dl");
            dl.className = "de-details__props";
            const pairs: Array<[string, string]> = [
                [this.t("colName"), conf?.name || nb?.name || notebookName],
                [this.t("detailsDocId"), notebookId],
                [
                    this.t("propStatus"),
                    this.t(conf?.closed ?? nb?.closed ? "propStatusClosed" : "propStatusOpen"),
                ],
                [
                    this.t("propEncrypted"),
                    this.t(nb?.encrypted ? "propYes" : "propNo"),
                ],
                [this.t("propRefSavePath"), conf?.refCreateSavePath || ""],
                [this.t("propDailyNotePath"), conf?.dailyNoteSavePath || ""],
            ];
            for (const [k, v] of pairs) {
                if (!v) {
                    continue;
                }
                const dt = this.doc.createElement("dt");
                dt.textContent = k;
                const dd = this.doc.createElement("dd");
                dd.textContent = v;
                dl.append(dt, dd);
            }
            body.appendChild(dl);
        }

        const copyBtn = dialog.element.querySelector<HTMLButtonElement>("#deNbPropCopyId");
        const closeBtn = dialog.element.querySelector<HTMLButtonElement>("#deNbPropClose");
        if (copyBtn) {
            copyBtn.textContent = this.t("copyId");
            copyBtn.addEventListener("click", () => {
                void copyPlainText(this.doc, notebookId).then((ok) => {
                    if (ok) {
                        showMessage(this.t("msgIdCopied"), 2000);
                    }
                });
            });
        }
        if (closeBtn) {
            closeBtn.textContent = this.t("closeWindow");
            closeBtn.addEventListener("click", () => dialog.destroy());
        }
        closeBtn?.focus({preventScroll: true});
    }

    private async pasteItems(targetEntry?: ExplorerEntry): Promise<void> {
        if (!this.clipboard || this.clipboard.items.length === 0) {
            return;
        }
        let targetNotebookId = "";
        let targetParentPath = "/";
        let targetDocId: string | undefined;

        if (targetEntry) {
            targetNotebookId = targetEntry.notebookId;
            if (targetEntry.kind === "notebook") {
                targetParentPath = "/";
                targetDocId = targetEntry.notebookId;
            } else {
                targetParentPath = targetEntry.path;
                targetDocId = targetEntry.id;
            }
        } else {
            const loc = this.getActiveTab().location;
            if (loc.kind === "notebook") {
                targetNotebookId = loc.notebookId;
                targetParentPath = "/";
                targetDocId = loc.notebookId;
            } else if (loc.kind === "doc") {
                targetNotebookId = loc.notebookId;
                targetParentPath = loc.docPath;
                targetDocId = loc.docId;
            }
        }

        if (!targetNotebookId || !targetDocId) {
            return;
        }

        const items = this.clipboard.items.filter((e) => e.kind === "doc");
        if (items.length === 0) {
            return;
        }

        try {
            if (this.clipboard.mode === "cut") {
                if (isInvalidMoveTarget(items, targetNotebookId, targetParentPath)) {
                    showMessage(this.t("msgMoveInvalid"), 3500, "error");
                    return;
                }
                const moveSnapshots = items.map((item) => ({
                    docId: item.id,
                    name: item.name,
                    originalParentId: extractParentTargetId(item.notebookId, item.path),
                }));
                await api.moveDocsByID(
                    items.map((i) => i.id),
                    targetDocId,
                );
                this.undoManager.push({
                    kind: "move-docs",
                    items: moveSnapshots,
                    targetId: targetDocId,
                    label: this.t("undoActionMove", {count: moveSnapshots.length}),
                });
                this.clipboard = null;
                showMessage(this.t("msgMoved", {count: items.length}), 2500);
            } else {
                const res = await api.pasteCopiedDocs(
                    items,
                    targetNotebookId,
                    targetParentPath,
                    targetDocId,
                );
                if (res.createdIds.length > 0) {
                    this.undoManager.push({
                        kind: "paste-copy-docs",
                        createdIds: [...res.createdIds],
                        label: this.t("undoActionPaste", {count: res.createdIds.length}),
                    });
                }
                if (res.childrenSkipped) {
                    showMessage(this.t("msgPasteChildrenSkipped"), 4500);
                } else {
                    showMessage(this.t("msgPasted"), 2500);
                }
            }
            this.navTreeState.clear();
            await this.loadTabContent(this.getActiveTab());
            this.focusShellSafely();
        } catch (error) {
            showMessage(this.t("msgOperationFailed", {error: String(error)}), 5000, "error");
        }
    }

    private async moveDocsToTarget(sources: ExplorerEntry[], targetId: string): Promise<void> {
        const docs = sources.filter((item) => item.kind === "doc");
        if (docs.length === 0) {
            return;
        }
        const moveSnapshots = docs.map((item) => ({
            docId: item.id,
            name: item.name,
            originalParentId: extractParentTargetId(item.notebookId, item.path),
        }));
        try {
            await api.moveDocsByID(
                docs.map((s) => s.id),
                targetId,
            );
            this.undoManager.push({
                kind: "move-docs",
                items: moveSnapshots,
                targetId,
                label: this.t("undoActionMove", {count: moveSnapshots.length}),
            });
            this.navTreeState.clear();
            showMessage(this.t("msgMoved", {count: docs.length}), 2500);
            await this.loadTabContent(this.getActiveTab());
            this.focusShellSafely();
        } catch (error) {
            showMessage(this.t("msgOperationFailed", {error: String(error)}), 5000, "error");
        }
    }

    private async copyEntriesAs(entries: ExplorerEntry[], format: CopyTextFormat): Promise<void> {
        const docs = entries.filter((e) => e.kind === "doc");
        if (docs.length === 0) {
            return;
        }
        try {
            let text = "";
            if (format === "markdown") {
                text = await api.exportDocMdContent(docs[0].id);
            } else {
                const lines: string[] = [];
                for (const doc of docs) {
                    let piece = "";
                    if (format === "ref") {
                        const refTitle = (await api.getRefText(doc.id).catch(() => "")) || doc.name;
                        piece = `((${doc.id} '${refTitle}'))`;
                    } else if (format === "blockEmbed") {
                        piece = `{{select * from blocks where id='${doc.id}'}}`;
                    } else if (format === "protocol") {
                        piece = `siyuan://blocks/${doc.id}`;
                    } else if (format === "protocolMd") {
                        const refTitle = (await api.getRefText(doc.id).catch(() => "")) || doc.name;
                        const escaped = refTitle.replace(/\[/g, "\\[").replace(/\]/g, "\\]");
                        piece = `[${escaped}](siyuan://blocks/${doc.id})`;
                    } else if (format === "hPath") {
                        const hp = (await api.getHPathByID(doc.id).catch(() => "")) || doc.hPath;
                        piece = hp;
                    } else {
                        piece = doc.id;
                    }
                    lines.push(docs.length > 1 ? `- ${piece}` : piece);
                }
                text = lines.join("\n");
            }
            const ok = await copyPlainText(this.doc, text);
            if (ok) {
                const msgKey =
                    format === "protocolMd" || format === "protocol"
                        ? "msgLinkCopied"
                        : format === "ref"
                            ? "msgRefCopied"
                            : "msgCopiedGeneric";
                showMessage(this.t(msgKey), 2000);
            }
        } catch (error) {
            showMessage(this.t("msgOperationFailed", {error: String(error)}), 4500, "error");
        }
    }

    private async duplicateEntries(entries: ExplorerEntry[], withSubTree: boolean): Promise<void> {
        const docs = entries.filter((e) => e.kind === "doc");
        if (docs.length === 0) {
            return;
        }
        try {
            const createdIds: string[] = [];
            let childrenSkipped = false;
            for (const doc of docs) {
                const res = await api.duplicateDoc(doc.id, withSubTree && doc.subFileCount > 0);
                createdIds.push(res.id);
                if (res.childrenSkipped) {
                    childrenSkipped = true;
                }
            }
            if (createdIds.length > 0) {
                this.undoManager.push({
                    kind: "duplicate-docs",
                    createdIds,
                    label: this.t("undoActionDuplicate", {count: createdIds.length}),
                });
            }
            this.navTreeState.clear();
            showMessage(
                childrenSkipped
                    ? this.t("msgPasteChildrenSkipped")
                    : this.t("msgDuplicated", {count: createdIds.length}),
                2800,
            );
            await this.loadTabContent(this.getActiveTab());
            this.focusShellSafely();
        } catch (error) {
            showMessage(this.t("msgOperationFailed", {error: String(error)}), 5000, "error");
        }
    }

    private openMoveTargetDialog(entries: ExplorerEntry[]): void {
        const docs = entries.filter((e) => e.kind === "doc");
        if (docs.length === 0) {
            return;
        }

        interface MoveTargetCandidate {
            targetId: string;
            notebookId: string;
            docPath: string;
            title: string;
            subtitle: string;
            icon: string;
            kind: "notebook" | "doc";
        }

        let selectedTargetId: string | null = null;
        let searchTimer: number | null = null;
        let querySeq = 0;

        const baseCandidates: MoveTargetCandidate[] = this.notebooks
            .filter((nb) => !nb.closed)
            .map((nb) => ({
                targetId: nb.id,
                notebookId: nb.id,
                docPath: "/",
                title: nb.name,
                subtitle: this.t("moveTargetNotebookRoot"),
                icon: nb.icon,
                kind: "notebook",
            }));

        const activeTab = this.getActiveTab();
        for (const item of activeTab.entries) {
            if (item.kind === "doc") {
                baseCandidates.push({
                    targetId: item.id,
                    notebookId: item.notebookId,
                    docPath: item.path,
                    title: item.name,
                    subtitle: formatFullHPath(item.notebookName, item.hPath),
                    icon: item.icon,
                    kind: "doc",
                });
            }
        }

        const dialog = new Dialog({
            title: this.t("moveTargetDialogTitle"),
            width: "500px",
            content: `<div class="b3-dialog__content de-move-picker">
    <input type="text" class="b3-text-field fn__block de-move-picker__search" id="deMoveFilterInput">
    <div class="de-move-picker__list" id="deMoveList"></div>
</div>
<div class="b3-dialog__action de-dialog-action">
    <button type="button" class="b3-button b3-button--cancel" id="deMoveCancelBtn"></button>
    <div class="fn__space"></div>
    <button type="button" class="b3-button b3-button--text" id="deMoveConfirmBtn" disabled></button>
</div>`,
            destroyCallback: () => {
                if (searchTimer !== null) {
                    window.clearTimeout(searchTimer);
                    searchTimer = null;
                }
            },
        });

        const filterInput = dialog.element.querySelector<HTMLInputElement>("#deMoveFilterInput");
        const listEl = dialog.element.querySelector<HTMLElement>("#deMoveList");
        const cancelBtn = dialog.element.querySelector<HTMLButtonElement>("#deMoveCancelBtn");
        const confirmBtn = dialog.element.querySelector<HTMLButtonElement>("#deMoveConfirmBtn");

        if (filterInput) {
            filterInput.placeholder = this.t("moveTargetFilterPlaceholder");
        }
        if (cancelBtn) {
            cancelBtn.textContent = this.t("cancel");
            cancelBtn.addEventListener("click", () => dialog.destroy());
        }

        const commitMove = (targetId: string): void => {
            dialog.destroy();
            void this.moveDocsToTarget(docs, targetId);
        };

        if (confirmBtn) {
            confirmBtn.textContent = this.t("confirm");
            confirmBtn.addEventListener("click", () => {
                if (selectedTargetId) {
                    commitMove(selectedTargetId);
                }
            });
        }

        const renderCandidates = (candidates: MoveTargetCandidate[], filterText: string): void => {
            if (!listEl) {
                return;
            }
            listEl.replaceChildren();
            const q = filterText.trim().toLowerCase();
            const seen = new Set<string>();
            const filtered = candidates.filter((c) => {
                if (seen.has(c.targetId)) {
                    return false;
                }
                seen.add(c.targetId);
                if (!q) {
                    return true;
                }
                return `${c.title} ${c.subtitle}`.toLowerCase().includes(q);
            });

            if (filtered.length === 0) {
                const empty = this.doc.createElement("div");
                empty.className = "de-move-picker__empty";
                empty.textContent = this.t("moveTargetEmpty");
                listEl.appendChild(empty);
                return;
            }

            for (const cand of filtered.slice(0, 80)) {
                const invalid = isInvalidMoveTarget(docs, cand.notebookId, cand.docPath);
                const row = this.doc.createElement("button");
                row.type = "button";
                row.className = `de-move-picker__item${selectedTargetId === cand.targetId ? " is-selected" : ""}`;
                row.disabled = invalid;

                row.appendChild(
                    renderFileTreeIconElement(
                        this.doc,
                        cand.icon,
                        cand.kind === "notebook" ? "notebook" : "folder",
                        "de-move-picker__icon",
                        cand.targetId,
                    ),
                );
                const meta = this.doc.createElement("div");
                meta.className = "de-move-picker__meta";
                const titleEl = this.doc.createElement("div");
                titleEl.className = "de-move-picker__title";
                titleEl.textContent = cand.title;
                const subEl = this.doc.createElement("div");
                subEl.className = "de-move-picker__sub";
                subEl.textContent = cand.subtitle;
                meta.append(titleEl, subEl);
                row.appendChild(meta);

                row.addEventListener("click", () => {
                    if (row.disabled) {
                        return;
                    }
                    selectedTargetId = cand.targetId;
                    if (confirmBtn) {
                        confirmBtn.disabled = false;
                    }
                    for (const sibling of listEl.querySelectorAll(".de-move-picker__item")) {
                        sibling.classList.toggle("is-selected", sibling === row);
                    }
                });
                row.addEventListener("dblclick", () => {
                    if (!row.disabled) {
                        commitMove(cand.targetId);
                    }
                });

                listEl.appendChild(row);
            }
        };

        renderCandidates(baseCandidates, "");

        filterInput?.addEventListener("input", () => {
            const raw = filterInput.value;
            renderCandidates(baseCandidates, raw);
            if (searchTimer !== null) {
                window.clearTimeout(searchTimer);
            }
            const trimmed = raw.trim();
            if (!trimmed) {
                return;
            }
            const seq = ++querySeq;
            searchTimer = window.setTimeout(() => {
                searchTimer = null;
                void api.searchDocsRecursive(trimmed, {kind: "home"}, this.notebookNames)
                    .then((hits) => {
                        if (seq !== querySeq || !dialog.element.isConnected) {
                            return;
                        }
                        const merged: MoveTargetCandidate[] = [
                            ...baseCandidates,
                            ...hits.map((h) => ({
                                targetId: h.id,
                                notebookId: h.notebookId,
                                docPath: h.path,
                                title: h.name,
                                subtitle: formatFullHPath(h.notebookName, h.hPath),
                                icon: h.icon,
                                kind: "doc" as const,
                            })),
                        ];
                        renderCandidates(merged, filterInput.value);
                    })
                    .catch(() => {
                        // 搜索退化为仅展示本地候选
                    });
            }, 180);
        });

        filterInput?.focus({preventScroll: true});
    }

    private changeEntryIcon(entry: ExplorerEntry, position: {x: number; y: number}): void {
        if (typeof openEmoji !== "function") {
            return;
        }
        const previousIcon = entry.icon;
        openEmoji({
            position: {x: position.x, y: position.y, w: 0, h: 0},
            targetID: entry.kind === "doc" ? entry.id : undefined,
            selectedCB: (emoji) => {
                void (async () => {
                    try {
                        if (entry.kind === "notebook") {
                            await api.setNotebookIcon(entry.notebookId, emoji);
                            this.undoManager.push({
                                kind: "change-notebook-icon",
                                notebookId: entry.notebookId,
                                previousIcon,
                                label: this.t("undoActionChangeIcon", {name: entry.name}),
                            });
                            await this.syncPinnedMeta(entry.notebookId, "notebook", {icon: emoji});
                            await this.reloadNotebooks();
                        } else {
                            await api.setBlockIcon(entry.id, emoji);
                            this.undoManager.push({
                                kind: "change-doc-icon",
                                docId: entry.id,
                                previousIcon,
                                label: this.t("undoActionChangeIcon", {name: entry.name}),
                            });
                            await this.syncPinnedMeta(entry.id, "doc", {icon: emoji});
                        }
                        this.navTreeState.clear();
                        showMessage(this.t("msgIconUpdated"), 2000);
                        await this.loadTabContent(this.getActiveTab());
                    } catch (error) {
                        showMessage(this.t("msgOperationFailed", {error: String(error)}), 4500, "error");
                    }
                })();
            },
        });
    }

    private openScopedSearch(entries: ExplorerEntry[], hasReplace: boolean): void {
        if (entries.length === 0) {
            return;
        }
        const isNotebooks = entries.every((e) => e.kind === "notebook");
        const idPath = isNotebooks
            ? entries.map((e) => e.notebookId)
            : entries.map((e) => `${e.notebookId}${normalizeDocPath(e.path).replace(/\.sy$/i, "")}`);
        const hPath = isNotebooks
            ? entries.map((e) => e.name).join(" ")
            : entries.map((e) => formatFullHPath(e.notebookName, e.hPath)).join(" ");
        if (this.onOpenScopedSearch) {
            this.onOpenScopedSearch({idPath, hPath, hasReplace});
            return;
        }
        void openTab({
            app: this.plugin.app,
            search: {
                k: "",
                hasReplace,
                idPath,
                hPath,
                page: 1,
            },
        });
        if (this.mode === "dialog" && this.settings.closeDialogOnOpen) {
            this.onRequestClose?.();
        }
    }

    private openFlashcardReview(entry: ExplorerEntry): void {
        const targetType = entry.kind === "notebook" ? "notebook" : "doc";
        if (this.onOpenFlashcardReview) {
            this.onOpenFlashcardReview({
                type: targetType,
                id: entry.id,
                title: entry.name,
            });
            return;
        }
        void openTab({
            app: this.plugin.app,
            card: {
                type: targetType,
                id: entry.id,
                title: entry.name,
            },
        });
        if (this.mode === "dialog" && this.settings.closeDialogOnOpen) {
            this.onRequestClose?.();
        }
    }

    private async openNotebookConfigDialog(entry: ExplorerEntry): Promise<void> {
        const conf = await api.getNotebookConfRaw(entry.notebookId);
        if (!conf || this.destroyed) {
            showMessage(this.t("msgReadOnlyNotebookClosed"), 3500, "error");
            return;
        }

        const dialog = new Dialog({
            title: this.t("nbConfigTitle", {name: entry.name}),
            width: "540px",
            content: `<div class="b3-dialog__content de-nb-config">
    <label class="b3-label b3-label--noborder">
        <div class="de-nb-config__label" data-label="docCreateSavePath"></div>
        <input class="b3-text-field fn__block" spellcheck="false" id="deCfgDocPath">
    </label>
    <label class="b3-label b3-label--noborder">
        <div class="de-nb-config__label" data-label="docCreateTemplatePath"></div>
        <input class="b3-text-field fn__block" spellcheck="false" id="deCfgDocTpl">
    </label>
    <label class="b3-label b3-label--noborder">
        <div class="de-nb-config__label" data-label="refCreateSavePath"></div>
        <input class="b3-text-field fn__block" spellcheck="false" id="deCfgRefPath">
    </label>
    <label class="b3-label b3-label--noborder">
        <div class="de-nb-config__label" data-label="dailyNoteSavePath"></div>
        <input class="b3-text-field fn__block" spellcheck="false" id="deCfgDailyPath">
    </label>
    <label class="b3-label b3-label--noborder">
        <div class="de-nb-config__label" data-label="dailyNoteTemplatePath"></div>
        <input class="b3-text-field fn__block" spellcheck="false" id="deCfgDailyTpl">
    </label>
</div>
<div class="b3-dialog__action de-dialog-action">
    <button type="button" class="b3-button b3-button--cancel" id="deCfgCancel"></button>
    <div class="fn__space"></div>
    <button type="button" class="b3-button b3-button--text" id="deCfgSave"></button>
</div>`,
        });

        const labelMap: Record<string, string> = {
            docCreateSavePath: this.t("nbConfigDocCreateSavePath"),
            docCreateTemplatePath: this.t("nbConfigDocCreateTemplatePath"),
            refCreateSavePath: this.t("nbConfigRefCreateSavePath"),
            dailyNoteSavePath: this.t("nbConfigDailyNoteSavePath"),
            dailyNoteTemplatePath: this.t("nbConfigDailyNoteTemplatePath"),
        };
        for (const el of dialog.element.querySelectorAll<HTMLElement>("[data-label]")) {
            const key = el.dataset.label || "";
            el.textContent = labelMap[key] || key;
        }

        const docPathEl = dialog.element.querySelector<HTMLInputElement>("#deCfgDocPath");
        const docTplEl = dialog.element.querySelector<HTMLInputElement>("#deCfgDocTpl");
        const refPathEl = dialog.element.querySelector<HTMLInputElement>("#deCfgRefPath");
        const dailyPathEl = dialog.element.querySelector<HTMLInputElement>("#deCfgDailyPath");
        const dailyTplEl = dialog.element.querySelector<HTMLInputElement>("#deCfgDailyTpl");
        if (docPathEl) docPathEl.value = conf.docCreateSavePath || "";
        if (docTplEl) docTplEl.value = conf.docCreateTemplatePath || "";
        if (refPathEl) refPathEl.value = conf.refCreateSavePath || "";
        if (dailyPathEl) dailyPathEl.value = conf.dailyNoteSavePath || "";
        if (dailyTplEl) dailyTplEl.value = conf.dailyNoteTemplatePath || "";

        const cancelBtn = dialog.element.querySelector<HTMLButtonElement>("#deCfgCancel");
        const saveBtn = dialog.element.querySelector<HTMLButtonElement>("#deCfgSave");
        if (cancelBtn) {
            cancelBtn.textContent = this.t("cancel");
            cancelBtn.addEventListener("click", () => dialog.destroy());
        }
        if (saveBtn) {
            saveBtn.textContent = this.t("save");
            saveBtn.addEventListener("click", () => {
                saveBtn.disabled = true;
                void api
                    .setNotebookConf(entry.notebookId, {
                        docCreateSavePath: docPathEl?.value || "",
                        docCreateTemplatePath: docTplEl?.value || "",
                        refCreateSavePath: refPathEl?.value || "",
                        dailyNoteSavePath: dailyPathEl?.value || "",
                        dailyNoteTemplatePath: dailyTplEl?.value || "",
                    })
                    .then(() => {
                        showMessage(this.t("msgSavedConfig"), 2000);
                        dialog.destroy();
                    })
                    .catch((error) => {
                        saveBtn.disabled = false;
                        showMessage(this.t("msgOperationFailed", {error: String(error)}), 4500, "error");
                    });
            });
        }
    }

    private async setNotebookSortMode(entry: ExplorerEntry, sortMode: number): Promise<void> {
        try {
            await api.setNotebookConf(entry.notebookId, {sortMode});
            const nb = this.notebooks.find((n) => n.id === entry.notebookId);
            if (nb) {
                nb.sortMode = sortMode;
            }
            showMessage(this.t("msgNotebookSortUpdated"), 2000);
        } catch (error) {
            showMessage(this.t("msgOperationFailed", {error: String(error)}), 4500, "error");
        }
    }

    private triggerImportZip(target: ExplorerEntry, format: ImportZipFormat): void {
        const input = this.doc.createElement("input");
        input.type = "file";
        input.accept = ".zip,application/zip";
        input.style.display = "none";

        const cleanup = (): void => {
            if (input.isConnected) {
                input.remove();
            }
        };

        input.addEventListener("change", () => {
            const file = input.files?.[0];
            cleanup();
            if (!file) {
                return;
            }
            const toPath = target.kind === "notebook" ? "/" : normalizeDocPath(target.path);
            void (async () => {
                try {
                    if (format === "sy-zip") {
                        await api.importSYZip(file, target.notebookId, toPath);
                    } else {
                        await api.importMarkdownZip(file, target.notebookId, toPath);
                    }
                    this.navTreeState.clear();
                    showMessage(this.t("msgImported"), 2500);
                    await this.refreshActiveTab();
                } catch (error) {
                    showMessage(this.t("msgOperationFailed", {error: String(error)}), 5000, "error");
                }
            })();
        });

        this.doc.body.appendChild(input);
        input.click();
    }

    private async exportEntries(entries: ExplorerEntry[], kind: ExportActionKind): Promise<void> {
        if (entries.length === 0) {
            return;
        }
        if (kind === "template") {
            const singleDoc = entries.find((e) => e.kind === "doc");
            if (singleDoc) {
                this.promptSaveAsTemplate(singleDoc);
            }
            return;
        }

        const notebooks = entries.filter((e) => e.kind === "notebook");
        const docs = entries.filter((e) => e.kind === "doc");
        if (notebooks.some((n) => n.encrypted) || docs.some((d) => d.encrypted)) {
            showMessage(this.t("msgEncryptedNotebookNoExport"), 3500, "error");
            return;
        }

        const msgId = showMessage(this.t("exportingMessage"), -1);
        try {
            let result: {zip: string};
            if (notebooks.length === 1 && docs.length === 0) {
                result =
                    kind === "sy-zip"
                        ? await api.exportNotebookSY(notebooks[0].notebookId)
                        : await api.exportNotebookMd(notebooks[0].notebookId);
            } else if (notebooks.length > 1 && docs.length === 0) {
                const nbIds = notebooks.map((n) => n.notebookId);
                result =
                    kind === "sy-zip"
                        ? await api.exportNotebooksSY(nbIds)
                        : await api.exportNotebooksMd(nbIds);
            } else if (docs.length > 1) {
                const docIds = docs.map((d) => d.id);
                result =
                    kind === "sy-zip"
                        ? await api.exportDocsSY(docIds)
                        : await api.exportDocsMd(docIds);
            } else if (docs.length === 1) {
                const docId = docs[0].id;
                if (kind === "sy-zip") {
                    result = await api.exportDocSY(docId);
                } else if (kind === "md-zip") {
                    result = await api.exportDocMd(docId);
                } else {
                    const otherMap: Record<
                        Exclude<ExportActionKind, "template" | "sy-zip" | "md-zip">,
                        api.OtherExportFormat
                    > = {
                        rst: "exportReStructuredText",
                        asciidoc: "exportAsciiDoc",
                        textile: "exportTextile",
                        opml: "exportOPML",
                        org: "exportOrgMode",
                        mediawiki: "exportMediaWiki",
                        odt: "exportODT",
                        rtf: "exportRTF",
                        epub: "exportEPUB",
                    };
                    result = await api.exportDocOtherFormat(otherMap[kind], docId);
                }
            } else {
                hideMessage?.(msgId);
                return;
            }
            await api.saveExportZip(result.zip, msgId);
            showMessage(this.t("msgExported"), 2500);
        } catch (error) {
            if (msgId) {
                hideMessage?.(msgId);
            }
            showMessage(this.t("msgOperationFailed", {error: String(error)}), 5000, "error");
        }
    }

    private promptSaveAsTemplate(entry: ExplorerEntry): void {
        const defaultName = entry.name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 32) || "template";
        openInputDialog({
            title: this.t("promptTemplateNameTitle"),
            value: defaultName,
            onConfirm: (value, dialog) => {
                const cleanName = value.trim().replace(/[\\/:*?"<>|]/g, "_").slice(0, 32);
                if (!cleanName) {
                    showMessage(this.t("msgCannotRenameEmpty"), 3000, "error");
                    return;
                }
                void (async () => {
                    try {
                        const res = await api.docSaveAsTemplate(entry.id, cleanName, false);
                        dialog.destroy();
                        if (res.conflict) {
                            this.openConfirmDialog({
                                title: this.t("confirmOverwriteTemplateTitle"),
                                message: this.t("confirmOverwriteTemplate", {name: cleanName}),
                                confirmLabel: this.t("confirm"),
                                onConfirm: async () => {
                                    await api.docSaveAsTemplate(entry.id, cleanName, true);
                                    showMessage(this.t("msgExportedTemplate", {name: cleanName}), 2500);
                                },
                            });
                        } else {
                            showMessage(this.t("msgExportedTemplate", {name: cleanName}), 2500);
                        }
                    } catch (error) {
                        showMessage(this.t("msgOperationFailed", {error: String(error)}), 5000, "error");
                    }
                })();
            },
        });
    }

    private isPinned(entry: ExplorerEntry): boolean {
        return this.settings.pinnedItems.some(
            (pin) => pin.kind === entry.kind && pin.id === entry.id,
        );
    }

    private async togglePin(entry: ExplorerEntry): Promise<void> {
        const previousPinnedItems = this.settings.pinnedItems.map((item) => ({...item}));
        const exists = this.isPinned(entry);
        let nextPins: PinnedItem[];
        if (exists) {
            nextPins = this.settings.pinnedItems.filter(
                (pin) => !(pin.kind === entry.kind && pin.id === entry.id),
            );
        } else {
            nextPins = [
                ...this.settings.pinnedItems,
                {
                    kind: entry.kind,
                    id: entry.id,
                    notebookId: entry.notebookId,
                    notebookName: entry.notebookName,
                    name: entry.name,
                    path: normalizeDocPath(entry.path),
                    hPath: entry.hPath,
                    icon: entry.icon,
                },
            ];
        }
        try {
            const next = await this.store.update({pinnedItems: nextPins});
            this.settings = next;
            this.undoManager.push({
                kind: "toggle-pin",
                previousPinnedItems,
                label: this.t("undoActionPin"),
            });
            showMessage(this.t(exists ? "msgUnpinned" : "msgPinned"), 2000);
            this.renderCommandBar();
            this.renderNavPane();
            if (this.getActiveTab().location.kind === "home") {
                await this.loadTabContent(this.getActiveTab());
            }
        } catch {
            // 写盘失败已在 SettingsStore 提示
        }
    }

    private focusShellSafely(): void {
        if (!this.destroyed && this.shellEl?.isConnected) {
            this.shellEl.focus({preventScroll: true});
        }
    }

    private getUndoMenuLabel(): string {
        const action = this.undoManager.peek();
        if (!action) {
            return this.t("undo");
        }
        return this.t("undoWithAction", {action: action.label});
    }

    private async performUndo(): Promise<void> {
        if (this.undoing) {
            return;
        }
        const action = this.undoManager.pop();
        if (!action) {
            showMessage(this.t("msgNothingToUndo"), 2000);
            return;
        }

        this.undoing = true;
        this.renderCommandBar();
        try {
            switch (action.kind) {
                case "rename-doc": {
                    try {
                        await api.renameDocByID(action.docId, action.oldTitle);
                    } catch {
                        await api.renameDoc(action.notebookId, action.docPath, action.oldTitle);
                    }
                    await this.syncPinnedTitle(action.docId, "doc", action.oldTitle);
                    break;
                }
                case "rename-notebook": {
                    await api.renameNotebook(action.notebookId, action.oldName);
                    await this.syncPinnedTitle(action.notebookId, "notebook", action.oldName);
                    await this.reloadNotebooks();
                    break;
                }
                case "move-docs": {
                    const groups = new Map<string, string[]>();
                    for (const item of action.items) {
                        const bucket = groups.get(item.originalParentId) ?? [];
                        bucket.push(item.docId);
                        groups.set(item.originalParentId, bucket);
                    }
                    for (const [parentId, docIds] of groups.entries()) {
                        await api.moveDocsByID(docIds, parentId);
                    }
                    this.navTreeState.clear();
                    break;
                }
                case "create-doc": {
                    await api.removeDocByID(action.docId);
                    this.navTreeState.clear();
                    break;
                }
                case "paste-copy-docs": {
                    for (const id of action.createdIds) {
                        await api.removeDocByID(id);
                    }
                    this.navTreeState.clear();
                    break;
                }
                case "delete-docs": {
                    for (const item of action.docs) {
                        await api.rollbackDeletedDoc(
                            item.docId,
                            item.notebookId,
                            item.docPath,
                            action.deletedAtMs,
                        );
                    }
                    this.navTreeState.clear();
                    break;
                }
                case "toggle-pin": {
                    this.settings = await this.store.update({pinnedItems: action.previousPinnedItems});
                    this.renderNavPane();
                    break;
                }
                case "close-notebook": {
                    await api.openNotebook(action.notebookId);
                    await this.reloadNotebooks();
                    break;
                }
                case "open-notebook": {
                    await api.closeNotebook(action.notebookId);
                    await this.reloadNotebooks();
                    break;
                }
                case "duplicate-docs": {
                    for (const id of action.createdIds) {
                        await api.removeDocByID(id);
                    }
                    this.navTreeState.clear();
                    break;
                }
                case "change-doc-icon": {
                    await api.setBlockIcon(action.docId, action.previousIcon);
                    await this.syncPinnedMeta(action.docId, "doc", {icon: action.previousIcon});
                    this.navTreeState.clear();
                    break;
                }
                case "change-notebook-icon": {
                    await api.setNotebookIcon(action.notebookId, action.previousIcon);
                    await this.syncPinnedMeta(action.notebookId, "notebook", {icon: action.previousIcon});
                    await this.reloadNotebooks();
                    this.navTreeState.clear();
                    break;
                }
            }
            showMessage(this.t("msgUndone", {action: action.label}), 2500);
            await this.loadTabContent(this.getActiveTab());
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            if (msg === "NO_DELETE_HISTORY") {
                showMessage(this.t("msgUndoDeleteNoHistory"), 4500, "error");
            } else {
                showMessage(this.t("msgOperationFailed", {error: msg}), 5000, "error");
            }
        } finally {
            this.undoing = false;
            this.renderCommandBar();
            this.focusShellSafely();
        }
    }

    private async syncPinnedTitle(id: string, kind: "notebook" | "doc", nextTitle: string): Promise<void> {
        await this.syncPinnedMeta(id, kind, {name: nextTitle});
    }

    private async syncPinnedMeta(
        id: string,
        kind: "notebook" | "doc",
        patch: {name?: string; icon?: string},
    ): Promise<void> {
        const idx = this.settings.pinnedItems.findIndex((p) => p.kind === kind && p.id === id);
        if (idx < 0) {
            return;
        }
        const nextPins = this.settings.pinnedItems.map((pin, index) =>
            index === idx
                ? {
                    ...pin,
                    ...(patch.name !== undefined ? {name: patch.name} : {}),
                    ...(patch.name !== undefined && kind === "notebook" ? {notebookName: patch.name} : {}),
                    ...(patch.icon !== undefined ? {icon: patch.icon} : {}),
                }
                : pin,
        );
        try {
            this.settings = await this.store.update({pinnedItems: nextPins});
        } catch {
            // 同步固定项失败不阻断撤销主流程
        }
    }

    private buildContextMenuActions(): ContextMenuActions {
        const tab = this.getActiveTab();
        return {
            t: (key) => this.t(key),
            canCreateDoc: () => this.canCreateDocInCurrentLocation(),
            canPaste: () => this.canPaste(),
            canUndo: () => this.undoManager.canUndo() && !this.undoing,
            canOpenWindow: () => this.canOpenWindow(),
            canChangeIcon: () => typeof openEmoji === "function",
            getPrimaryOpenMode: () => this.getPrimaryOpenMode(),
            getSecondaryOpenMode: () => this.getSecondaryOpenMode(),
            isHelpNotebook: (notebookId) => HELP_NOTEBOOK_IDS.has(notebookId),
            getNotebookSortMode: (notebookId) =>
                this.notebooks.find((n) => n.id === notebookId)?.sortMode ?? 0,
            getUndoLabel: () => this.getUndoMenuLabel(),
            isPinned: (entry) => this.isPinned(entry),
            onOpenDoc: (entries, mode) => this.openDocsInSiYuan(entries, mode),
            onEnterFolder: (entry) => {
                if (entry.kind === "notebook") {
                    void this.navigateTo({
                        kind: "notebook",
                        notebookId: entry.notebookId,
                        notebookName: entry.notebookName,
                    });
                } else {
                    void this.navigateTo({
                        kind: "doc",
                        notebookId: entry.notebookId,
                        notebookName: entry.notebookName,
                        docId: entry.id,
                        docPath: entry.path,
                        docName: entry.name,
                        hPath: entry.hPath,
                    });
                }
            },
            onCreateDoc: (asChildOf) => void this.promptCreateDoc(asChildOf),
            onCreateSiblingDoc: (entry) => this.promptCreateSiblingDoc(entry),
            onCreateDailyNote: (entry) => void this.createDailyNoteForNotebook(entry),
            onCreateNotebook: () => this.promptCreateNotebook(),
            onCut: (entries) => this.setClipboard("cut", entries),
            onCopy: (entries) => this.setClipboard("copy", entries),
            onPaste: (target) => void this.pasteItems(target),
            onRename: (entry) => this.startRename(entry),
            onDelete: (entries) => this.deleteDocs(entries),
            onDeleteNotebooks: (entries) => this.deleteNotebooksWithConfirm(entries),
            onDuplicate: (entries, withSubTree) => void this.duplicateEntries(entries, withSubTree),
            onMoveTo: (entries) => this.openMoveTargetDialog(entries),
            onChangeIcon: (entry, position) => this.changeEntryIcon(entry, position),
            onCopyAs: (entries, format) => void this.copyEntriesAs(entries, format),
            onStartFlashcard: (entry) => this.openFlashcardReview(entry),
            onSearchInScope: (entries, hasReplace) => this.openScopedSearch(entries, hasReplace),
            onTogglePin: (entry) => void this.togglePin(entry),
            onRevealInTree: (entry) => void this.revealInDocTree(entry.id),
            onOpenNotebook: (entries) => void this.openClosedNotebooks(entries),
            onCloseNotebook: (entries) => this.closeNotebooksWithConfirm(entries),
            onOpenNotebookConfig: (entry) => void this.openNotebookConfigDialog(entry),
            onSetNotebookSortMode: (entry, sortMode) => void this.setNotebookSortMode(entry, sortMode),
            onImportZip: (target, format) => this.triggerImportZip(target, format),
            onExportEntries: (entries, kind) => void this.exportEntries(entries, kind),
            onRefresh: () => void this.refreshActiveTab(),
            onUndo: () => void this.performUndo(),
            onSelectAll: () => this.selectAll(),
            onInvertSelection: () => this.invertSelection(),
            onSetViewMode: (mode: ViewMode) => {
                tab.viewMode = mode;
                this.pendingContentTransition = "view";
                this.emitStateChange();
                this.renderMainPane();
                this.renderStatusBar();
            },
            onToggleCompact: () => {
                tab.compactMode = !tab.compactMode;
                this.pendingContentTransition = "view";
                this.emitStateChange();
                this.renderMainPane();
            },
            onSetSort: (field: SortField, order: SortOrder) => {
                tab.sortField = field;
                tab.sortOrder = order;
                this.pendingContentTransition = "view";
                this.emitStateChange();
                this.renderMainPane();
            },
            onSetGroupBy: (groupBy: GroupBy) => {
                tab.groupBy = groupBy;
                this.pendingContentTransition = "view";
                this.emitStateChange();
                this.renderMainPane();
            },
            onShowProperties: (target) => void this.openProperties(target),
            onOpenSettings: () => this.onOpenSettings(),
        };
    }

    /** 辅助：保留对 createSimpleMenu 的引用校验（如有其他菜单场景可扩展）。 */
    public static readonly createMenuHelper = createSimpleMenu;
}

export {stripSyExt};
