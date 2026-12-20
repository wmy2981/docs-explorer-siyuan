import type {Plugin} from "siyuan";
import type {BreadcrumbSegment} from "../../state/explorerLogic";
import type {SettingsStore} from "../../state/settings";
import type {TapRecord} from "../../state/touchLogic";
import type {UndoManager} from "../../state/undoManager";
import type {
    DetailColumnWidths,
    DocDetailData,
    DocOpenMode,
    ExpandedDocNodeRef,
    ExplorerClipboard,
    ExplorerEntry,
    ExplorerLocation,
    ExplorerTabState,
    NotebookSummary,
    PluginSettings,
} from "../../types";
import type {FileTreeDefaultIconKind} from "../../utils/format";
import type {NativeTitleBarMode} from "../../utils/nativeWindow";
import type {ContextMenuActions, CopyTextFormat, ExportActionKind, ImportZipFormat} from "../contextMenu";
import type {I18nMap} from "../settingsDialog";
import type {NavTreeNodeState} from "./types";

/**
 * ExplorerWindow 内部模块协作上下文接口。
 * 供 src/ui/explorer/ 下各渲染器、交互控制器与操作模块共享状态与核心能力。
 */
export interface ExplorerContext {
    // 宿主与只读配置
    readonly container: HTMLElement;
    readonly doc: Document;
    readonly plugin: Plugin;
    readonly store: SettingsStore;
    readonly i18n: I18nMap;
    readonly mode: "tab" | "dialog" | "window";
    nativeTitleBarMode: NativeTitleBarMode;
    readonly onTitleChange?: (title: string) => void;
    readonly onRequestClose?: () => void;
    readonly onMinimizeWindow?: () => void;
    readonly onToggleMaximize?: () => void;
    readonly isMaximized?: () => boolean;
    readonly onToggleAlwaysOnTop?: () => boolean;
    readonly isAlwaysOnTop?: () => boolean;
    readonly onOpenDoc?: (docId: string, mode: DocOpenMode) => void;
    readonly onRevealInDocTree?: (id: string) => Promise<void> | void;
    readonly onOpenScopedSearch?: (params: {idPath: string[]; hPath: string; hasReplace: boolean}) => void;
    readonly onOpenFlashcardReview?: (params: {type: "notebook" | "doc"; id: string; title: string}) => void;
    readonly onOpenInNewWorkspaceTab?: (location: ExplorerLocation) => void;
    readonly onOpenSettings: () => void;

    // 运行态状态
    settings: PluginSettings;
    tabs: ExplorerTabState[];
    activeTabId: string;
    closedTabLocations: ExplorerLocation[];
    notebooks: NotebookSummary[];
    notebookNames: Map<string, string>;
    docIconCache: Map<string, string>;
    pendingDocIconIds: Set<string>;
    navTreeState: Map<string, NavTreeNodeState>;
    navTreeEpoch: number;
    expandedNotebookIds: Set<string>;
    pendingExpandedDocNodes: ExpandedDocNodeRef[];
    workspaceExpanded: boolean;
    clipboard: ExplorerClipboard | null;
    restoringSession: boolean;
    readonly undoManager: UndoManager;
    undoing: boolean;
    touchMultiSelectMode: boolean;
    lastTapRecord: TapRecord | null;
    suppressNextClickUntil: number;
    suppressNextDblClickUntil: number;
    suppressContextMenuUntil: number;
    activeTouchSessionCleanup: (() => void) | null;
    activeMenuShieldCleanup: (() => void) | null;
    readonly navRowEntries: WeakMap<HTMLElement, ExplorerEntry>;

    showDetailsPane: boolean;
    editingAddress: boolean;
    editingAddressDraft: string | null;
    detailColumnWidths: DetailColumnWidths;
    renamingId: string | null;
    renamingRendered: boolean;
    tabScrollPositions: Map<string, {locationKey: string; top: number; left: number}>;
    dragSelectionIds: string[];
    dragEntryKind: "doc" | "notebook" | null;
    dragTipEl: HTMLElement | null;
    searchDebounceTimer: number | null;
    addressNavSeq: number;
    detailRequestSeq: number;
    currentDetail: DocDetailData | null;
    currentDetailEntry: ExplorerEntry | null;
    detailLoading: boolean;
    homeCollapsedSections: Set<string>;
    pendingContentTransition: "forward" | "back" | "tab" | "view" | "none";
    lastAddedTabId: string | null;
    lastExpandedNavKey: string | null;
    lastExpandedHomeSectionKey: string | null;
    lastDetailsSelectionKey: string;
    lastParentBarDocId: string | null;
    searchComposing: boolean;
    globalListeners: Array<() => void>;
    destroyed: boolean;

    // DOM 引用
    shellEl: HTMLElement;
    tabbarEl: HTMLElement;
    navbarEl: HTMLElement;
    navbarMainEl: HTMLElement;
    searchBoxEl: HTMLElement;
    searchInputEl: HTMLInputElement;
    searchClearBtnEl: HTMLButtonElement;
    searchModeBtnEl: HTMLButtonElement;
    cmdbarEl: HTMLElement;
    bodyEl: HTMLElement;
    navPaneEl: HTMLElement;
    leftSplitterEl: HTMLElement;
    mainEl: HTMLElement;
    rightSplitterEl: HTMLElement;
    detailsPaneEl: HTMLElement;
    statusbarEl: HTMLElement;

    // 核心协作方法
    t(key: string, vars?: Record<string, string | number>): string;
    getDefaultLocation(): ExplorerLocation;
    getActiveTab(): ExplorerTabState;
    createTabState(location: ExplorerLocation): ExplorerTabState;
    emitStateChange(): void;
    applyPaneWidths(): void;
    reloadNotebooks(options?: {render?: boolean}): Promise<boolean>;
    invalidateNavTree(reloadExpanded?: boolean): void;
    cancelSearchDebounce(): void;
    loadTabContent(tab: ExplorerTabState, options?: {silent?: boolean}): Promise<void>;
    getAllVisibleEntries(tab: ExplorerTabState): ExplorerEntry[];
    getSelectedEntries(): ExplorerEntry[];
    syncOuterTabTitle(): void;
    renderAll(): void;
    renderTabBar(): void;
    renderNavBar(): void;
    renderCommandBar(): void;
    renderNavPane(): void;
    renderMainPane(): void;
    renderDetailsPane(): void;
    renderStatusBar(): void;
    syncSearchBox(): void;
    syncSelectionClasses(): void;
    refreshDetailsForSelection(): Promise<void>;
    getTabTitle(tab: ExplorerTabState): string;
    openNewExplorerTab(location: ExplorerLocation): void;
    activateExplorerTab(tabId: string): void;
    closeExplorerTab(tabId: string): void;
    cleanupTabState(tabId: string): void;
    navigateTo(location: ExplorerLocation, transition?: "forward" | "back"): Promise<void>;
    goBack(): void;
    goForward(): void;
    goUp(): void;
    refreshActiveTab(): void;
    canCreateDocInCurrentLocation(): boolean;
    canPaste(): boolean;
    setClipboard(mode: "copy" | "cut", items: ExplorerEntry[]): void;
    selectAll(): void;
    invertSelection(): void;
    canOpenWindow(): boolean;
    getPrimaryOpenMode(): DocOpenMode;
    getPrimaryOpenMeta(): {mode: DocOpenMode; icon: string; label: string};
    getSecondaryOpenMode(): DocOpenMode;
    getSecondaryOpenMeta(): {mode: DocOpenMode; icon: string; label: string};
    openDocInSiYuan(entry: ExplorerEntry, mode: DocOpenMode): void;
    openDocsInSiYuan(entries: ExplorerEntry[], mode: DocOpenMode): void;
    openDocById(docId: string, mode: DocOpenMode): void;
    revealInDocTree(id: string): Promise<void>;
    openClosedNotebooks(entries: ExplorerEntry[]): Promise<void>;
    closeNotebooksWithConfirm(entries: ExplorerEntry[]): void;
    deleteNotebooksWithConfirm(entries: ExplorerEntry[]): void;
    promptCreateDoc(asChildOf?: ExplorerEntry): Promise<void>;
    promptCreateSiblingDoc(entry: ExplorerEntry): void;
    promptCreateNotebook(): void;
    createDailyNoteForNotebook(entry: ExplorerEntry): Promise<void>;
    startRename(entry: ExplorerEntry): void;
    performRename(entry: ExplorerEntry, nextName: string): Promise<void>;
    deleteDocs(entries: ExplorerEntry[]): void;
    openProperties(target: ExplorerEntry | ExplorerLocation): Promise<void>;
    pasteItems(targetEntry?: ExplorerEntry): Promise<void>;
    moveDocsToTarget(sources: ExplorerEntry[], targetId: string): Promise<void>;
    reorderEntries(sourceIds: string[], targetId: string, position: "before" | "after"): Promise<void>;
    copyEntriesAs(entries: ExplorerEntry[], format: CopyTextFormat): Promise<void>;
    duplicateEntries(entries: ExplorerEntry[], withSubTree: boolean): Promise<void>;
    openMoveTargetDialog(entries: ExplorerEntry[]): void;
    changeEntryIcon(entry: ExplorerEntry, position: {x: number; y: number}): void;
    openScopedSearch(entries: ExplorerEntry[], hasReplace: boolean): void;
    openFlashcardReview(entry: ExplorerEntry): void;
    openNotebookConfigDialog(entry: ExplorerEntry): Promise<void>;
    setNotebookSortMode(entry: ExplorerEntry, sortMode: number): Promise<void>;
    triggerImportZip(target: ExplorerEntry, format: ImportZipFormat): void;
    exportEntries(entries: ExplorerEntry[], kind: ExportActionKind): Promise<void>;
    isPinned(entry: ExplorerEntry): boolean;
    togglePin(entry: ExplorerEntry): Promise<void>;
    focusShellSafely(): void;
    getUndoMenuLabel(): string;
    performUndo(): Promise<void>;
    buildContextMenuActions(): ContextMenuActions;
    getDefaultIconKind(entry: ExplorerEntry): FileTreeDefaultIconKind;
    getEntryTypeLabel(entry: ExplorerEntry): string;
    isEntryCut(entry: ExplorerEntry): boolean;
    bindEntryInteractions(el: HTMLElement, entry: ExplorerEntry): void;
    bindDropTarget(
        el: HTMLElement,
        targetNotebookId: string,
        targetDocPath: string,
        targetId: string,
    ): void;
    clearDropHighlights(): void;
    resolveEntriesByIds(ids: string[]): ExplorerEntry[];
    bindMainAreaInteractions(contentArea: HTMLElement, tab: ExplorerTabState): void;
    handleEntryClick(entry: ExplorerEntry, event: MouseEvent): void;
    handleEntryDoubleClick(entry: ExplorerEntry): void;
    moveSelectionByDelta(delta: number, extend: boolean): void;
    moveSelectionToEdge(edge: "first" | "last", extend: boolean): void;
    scrollEntryIntoView(entryId: string): void;
    clearSearch(keepFocus?: boolean): void;
    handleSearchInput(value: string): void;
    triggerSearchImmediate(rawQuery: string): void;
    formatLocationPathString(location: ExplorerLocation): string;
    navigateByPathString(rawInput: string): Promise<boolean>;
    openHistoryMenu(anchor: HTMLElement): void;
    openBreadcrumbChildrenMenu(anchor: HTMLElement, seg: BreadcrumbSegment): Promise<void>;
    buildLocationIconHTML(location: ExplorerLocation, docIcons: Map<string, string>): string;
    toggleNotebookNavNode(nb: NotebookSummary): Promise<void>;
    toggleDocNavNode(entry: ExplorerEntry): Promise<void>;
    restoreExpandedNavNodes(): Promise<void>;
}
