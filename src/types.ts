/** 浏览器支持的视图模式（完整对应 Win11 资源管理器 8 种视图）。 */
export type ViewMode =
    | "details"
    | "extra-large-icons"
    | "large-icons"
    | "medium-icons"
    | "small-icons"
    | "list"
    | "tiles"
    | "content";

/** 列表排序字段。 */
export type SortField = "sort" | "name" | "mtime" | "ctime" | "size" | "subFileCount";

/** 排序方向。 */
export type SortOrder = "asc" | "desc";

/** 分组方式。 */
export type GroupBy = "none" | "kind" | "mtime";
export type DetailColumnKey = "name" | "mtime" | "type" | "subFileCount" | "size" | "path";
export type DetailColumnWidths = Partial<Record<DetailColumnKey, number>>;

/** 双击有子文档的条目时的默认行为。 */
export type DoubleClickMode = "enter-folder" | "open-doc";

/** 点击顶栏图标或命令时的默认打开方式。 */
export type OpenContainerMode = "tab" | "dialog" | "window";

/** 文档打开方式（共 6 种）。 */
export type DocOpenMode =
    | "new-tab"
    | "current-tab"
    | "split-right"
    | "split-bottom"
    | "new-window"
    | "preview";

/** 单个插件窗口形态下的第一/第二文档打开方式配置。 */
export interface ContainerDocOpenModes {
    primary: DocOpenMode;
    secondary: DocOpenMode;
}

/** 按插件窗口形态分组的文档打开方式配置。 */
export type DocOpenModesByContainer = Record<OpenContainerMode, ContainerDocOpenModes>;

/** 顶栏快捷图标固定位置。 */
export type TopBarPosition = "left" | "right";

/** 新建标签页或未启用会话恢复时的默认起始位置。 */
export type StartLocationMode = "home" | "workspace";

/** 资源管理器当前定位目标。 */
export type ExplorerLocation =
    | { kind: "home" }
    | { kind: "workspace" }
    | { kind: "notebook"; notebookId: string; notebookName: string }
    | {
        kind: "doc";
        notebookId: string;
        notebookName: string;
        docId: string;
        docPath: string;
        docName: string;
        hPath: string;
    }
    | {
        kind: "search";
        query: string;
        recursive: boolean;
        scope: ExplorerLocation;
    };

/** 列表中展示的单条资源项（笔记本或文档）。 */
export interface ExplorerEntry {
    id: string;
    kind: "notebook" | "doc";
    notebookId: string;
    notebookName: string;
    name: string;
    path: string;
    hPath: string;
    icon: string;
    subFileCount: number;
    size: number;
    hSize: string;
    mtime: number;
    ctime: number;
    hMtime: string;
    hCtime: string;
    sort: number;
    alias: string;
    memo: string;
    bookmark: string;
    tags: string[];
    closed?: boolean;
    encrypted?: boolean;
    /** 当前条目所在的父级文档路径（仅用于树形移动校验）。 */
    parentPath?: string;
    /** 视图内唯一选区键（主页跨分区出现同一文档时用于隔离选中状态）。 */
    selectionKey?: string;
}

/** 左侧快速访问与主页固定项。 */
export interface PinnedItem {
    kind: "notebook" | "doc";
    id: string;
    notebookId: string;
    notebookName: string;
    name: string;
    path: string;
    hPath: string;
    icon: string;
}

/** 主页三分区数据。 */
export interface HomeData {
    quickAccess: ExplorerEntry[];
    favorites: ExplorerEntry[];
    recent: ExplorerEntry[];
}

/** 右侧详情与正文摘要预览数据。 */
export interface DocDetailData {
    id: string;
    title: string;
    hPath: string;
    notebookName: string;
    icon: string;
    titleImg: string;
    subFileCount: number;
    blockCount: number;
    size: number;
    hSize: string;
    mtime: number;
    ctime: number;
    hMtime: string;
    hCtime: string;
    alias: string;
    memo: string;
    bookmark: string;
    tags: string[];
    refCount: number;
    previewText: string;
}

/** 单个内置标签页的状态。 */
export interface ExplorerTabState {
    id: string;
    location: ExplorerLocation;
    history: ExplorerLocation[];
    historyIndex: number;
    viewMode: ViewMode;
    compactMode: boolean;
    sortField: SortField;
    sortOrder: SortOrder;
    groupBy: GroupBy;
    searchQuery: string;
    searchRecursive: boolean;
    selectedIds: string[];
    selectionAnchorId: string | null;
    selectionFocusId?: string | null;
    entries: ExplorerEntry[];
    effectiveSortMode?: number;
    homeData: HomeData | null;
    loading: boolean;
    loaded?: boolean;
    error: string | null;
}

/** 资源管理器剪贴板状态（仅在本插件内部文档操作中流转）。 */
export interface ExplorerClipboard {
    mode: "copy" | "cut";
    items: ExplorerEntry[];
}

/** 插件持久化配置。 */
export interface PluginSettings {
    defaultContainer: OpenContainerMode;
    topBarPosition: TopBarPosition;
    defaultStartLocation: StartLocationMode;
    rememberSession: boolean;
    defaultSearchRecursive: boolean;
    showTabBar: boolean;
    showNavPane: boolean;
    showDetailsPane: boolean;
    showStatusBar: boolean;
    showRowQuickActions: boolean;
    doubleClickMode: DoubleClickMode;
    closeDialogOnOpen: boolean;
    docOpenModes: DocOpenModesByContainer;
    defaultViewMode: ViewMode;
    compactMode: boolean;
    defaultSortField: SortField;
    defaultSortOrder: SortOrder;
    defaultGroupBy: GroupBy;
    foldersFirst: boolean;
    showHiddenDocs: boolean;
    navPaneWidth: number;
    detailsPaneWidth: number;
    recentLimit: number;
    detailColumnWidths: DetailColumnWidths;
    pinnedItems: PinnedItem[];
}

/** 笔记本元信息。 */
export interface NotebookSummary {
    id: string;
    name: string;
    icon: string;
    closed: boolean;
    encrypted: boolean;
    sort: number;
    sortMode: number;
}

/** 可持久化的单个资源管理器标签页快照。 */
export interface SavedExplorerTabState {
    location: ExplorerLocation;
    history: ExplorerLocation[];
    historyIndex: number;
    viewMode: ViewMode;
    compactMode: boolean;
    sortField: SortField;
    sortOrder: SortOrder;
    groupBy: GroupBy;
    searchQuery: string;
    searchRecursive: boolean;
}

/** 左侧导航树中已展开文档节点的引用信息。 */
export interface ExpandedDocNodeRef {
    id: string;
    notebookId: string;
    notebookName: string;
    path: string;
}

/** 独立原生窗口上次关闭时的位置、尺寸与最大化状态。 */
export interface NativeWindowBounds {
    x: number;
    y: number;
    width: number;
    height: number;
    maximized: boolean;
}

/** 资源管理器完整会话状态（跨关闭与重启恢复）。 */
export interface ExplorerSessionState {
    tabs: SavedExplorerTabState[];
    activeTabIndex: number;
    showDetailsPane: boolean;
    workspaceExpanded: boolean;
    expandedNotebookIds: string[];
    expandedDocNodes: ExpandedDocNodeRef[];
    homeCollapsedSections: string[];
    dialogMaximized: boolean;
    nativeWindowBounds?: NativeWindowBounds | null;
}
