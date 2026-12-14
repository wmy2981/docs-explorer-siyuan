import type {
    ExpandedDocNodeRef,
    ExplorerLocation,
    ExplorerSessionState,
    GroupBy,
    NativeWindowBounds,
    SavedExplorerTabState,
    SortField,
    SortOrder,
    ViewMode,
} from "../types";
import {normalizeDocPath, stripSyExt} from "../utils/format";
import {logger} from "../utils/logger";

export const SESSION_STORAGE_KEY = "session.json";

const MAX_SAVED_TABS = 20;
const MAX_SAVED_HISTORY = 30;
const SAVE_DEBOUNCE_MS = 350;
const SESSION_IO_TIMEOUT_MS = 10_000;

function withSessionTimeout<T>(promise: Promise<T>, label: string, timeoutMs = SESSION_IO_TIMEOUT_MS): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
    });
    return Promise.race([promise, timeoutPromise]).finally(() => {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
    });
}

const VALID_VIEW_MODES = new Set<ViewMode>([
    "details",
    "extra-large-icons",
    "large-icons",
    "medium-icons",
    "small-icons",
    "list",
    "tiles",
    "content",
]);
const VALID_SORT_FIELDS = new Set<SortField>(["sort", "name", "mtime", "ctime", "size", "subFileCount"]);
const VALID_SORT_ORDERS = new Set<SortOrder>(["asc", "desc"]);
const VALID_GROUP_BY = new Set<GroupBy>(["none", "kind", "mtime"]);

function normalizeLocation(raw: unknown, allowSearch = true): ExplorerLocation | null {
    if (!raw || typeof raw !== "object") {
        return null;
    }
    const r = raw as Record<string, unknown>;
    switch (r.kind) {
        case "home":
            return {kind: "home"};
        case "workspace":
            return {kind: "workspace"};
        case "notebook": {
            const notebookId = typeof r.notebookId === "string" ? r.notebookId.trim() : "";
            if (!notebookId) {
                return null;
            }
            return {
                kind: "notebook",
                notebookId,
                notebookName: typeof r.notebookName === "string" ? r.notebookName : "",
            };
        }
        case "doc": {
            const notebookId = typeof r.notebookId === "string" ? r.notebookId.trim() : "";
            const docId = typeof r.docId === "string" ? r.docId.trim() : "";
            const rawDocPath = typeof r.docPath === "string" ? r.docPath.trim() : "";
            if (!notebookId || !docId || !rawDocPath) {
                return null;
            }
            const docPath = normalizeDocPath(rawDocPath);
            return {
                kind: "doc",
                notebookId,
                notebookName: typeof r.notebookName === "string" ? r.notebookName : "",
                docId,
                docPath,
                docName: stripSyExt(typeof r.docName === "string" ? r.docName : docId) || docId,
                hPath: typeof r.hPath === "string" ? r.hPath : "",
            };
        }
        case "search": {
            if (!allowSearch) {
                return null;
            }
            const query = typeof r.query === "string" ? r.query : "";
            const scope = normalizeLocation(r.scope, false) ?? {kind: "home"};
            return {
                kind: "search",
                query,
                recursive: typeof r.recursive === "boolean" ? r.recursive : true,
                scope,
            };
        }
        default:
            return null;
    }
}

function normalizeTabState(raw: unknown): SavedExplorerTabState | null {
    if (!raw || typeof raw !== "object") {
        return null;
    }
    const r = raw as Record<string, unknown>;
    const fallbackLocation = normalizeLocation(r.location) ?? {kind: "home"};
    const rawEntries = Array.isArray(r.history) ? r.history : [];
    const originalIndex =
        typeof r.historyIndex === "number" && Number.isFinite(r.historyIndex)
            ? Math.round(r.historyIndex)
            : null;
    const rawHistory: ExplorerLocation[] = [];
    let droppedBeforeIndex = 0;
    for (let idx = 0; idx < rawEntries.length; idx += 1) {
        const normalizedItem = normalizeLocation(rawEntries[idx]);
        if (normalizedItem) {
            rawHistory.push(normalizedItem);
        } else if (originalIndex !== null && idx < originalIndex) {
            droppedBeforeIndex += 1;
        }
    }

    let history = rawHistory;
    let rawIndex = originalIndex !== null ? originalIndex - droppedBeforeIndex : history.length - 1;

    if (history.length > MAX_SAVED_HISTORY) {
        const overflow = history.length - MAX_SAVED_HISTORY;
        history = history.slice(overflow);
        rawIndex -= overflow;
    }

    if (history.length === 0) {
        history = [fallbackLocation];
        rawIndex = 0;
    }

    const historyIndex = Math.min(history.length - 1, Math.max(0, rawIndex));
    const location = history[historyIndex] ?? fallbackLocation;

    return {
        location,
        history,
        historyIndex,
        viewMode: VALID_VIEW_MODES.has(r.viewMode as ViewMode) ? (r.viewMode as ViewMode) : "details",
        compactMode: typeof r.compactMode === "boolean" ? r.compactMode : false,
        sortField: VALID_SORT_FIELDS.has(r.sortField as SortField) ? (r.sortField as SortField) : "sort",
        sortOrder: VALID_SORT_ORDERS.has(r.sortOrder as SortOrder) ? (r.sortOrder as SortOrder) : "asc",
        groupBy: VALID_GROUP_BY.has(r.groupBy as GroupBy) ? (r.groupBy as GroupBy) : "none",
        searchQuery: typeof r.searchQuery === "string" ? r.searchQuery : "",
        searchRecursive: typeof r.searchRecursive === "boolean" ? r.searchRecursive : true,
    };
}

function normalizeStringArray(raw: unknown): string[] {
    if (!Array.isArray(raw)) {
        return [];
    }
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of raw) {
        if (typeof item !== "string") {
            continue;
        }
        const trimmed = item.trim();
        if (trimmed && !seen.has(trimmed)) {
            seen.add(trimmed);
            result.push(trimmed);
        }
    }
    return result;
}

function normalizeExpandedDocNodes(raw: unknown): ExpandedDocNodeRef[] {
    if (!Array.isArray(raw)) {
        return [];
    }
    const seen = new Set<string>();
    const result: ExpandedDocNodeRef[] = [];
    for (const candidate of raw) {
        if (!candidate || typeof candidate !== "object") {
            continue;
        }
        const r = candidate as Record<string, unknown>;
        const id = typeof r.id === "string" ? r.id.trim() : "";
        const notebookId = typeof r.notebookId === "string" ? r.notebookId.trim() : "";
        const rawPath = typeof r.path === "string" ? r.path.trim() : "";
        if (!id || !notebookId || !rawPath || seen.has(id)) {
            continue;
        }
        seen.add(id);
        result.push({
            id,
            notebookId,
            notebookName: typeof r.notebookName === "string" ? r.notebookName : "",
            path: normalizeDocPath(rawPath),
        });
    }
    return result;
}

function normalizeNativeWindowBounds(raw: unknown): NativeWindowBounds | null {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return null;
    }
    const r = raw as Record<string, unknown>;
    if (
        typeof r.x !== "number"
        || !Number.isFinite(r.x)
        || typeof r.y !== "number"
        || !Number.isFinite(r.y)
        || typeof r.width !== "number"
        || !Number.isFinite(r.width)
        || typeof r.height !== "number"
        || !Number.isFinite(r.height)
    ) {
        return null;
    }
    const width = Math.min(7680, Math.max(680, Math.round(r.width)));
    const height = Math.min(4320, Math.max(460, Math.round(r.height)));
    return {
        x: Math.round(r.x),
        y: Math.round(r.y),
        width,
        height,
        maximized: typeof r.maximized === "boolean" ? r.maximized : false,
    };
}

/** 归一化持久化会话状态；数据为空或无有效标签页时返回 null。 */
export function normalizeSessionState(raw: unknown): ExplorerSessionState | null {
    if (!raw || typeof raw !== "object") {
        return null;
    }
    const r = raw as Record<string, unknown>;
    if (!Array.isArray(r.tabs) || r.tabs.length === 0) {
        return null;
    }

    const tabs = r.tabs
        .map(normalizeTabState)
        .filter((tab): tab is SavedExplorerTabState => Boolean(tab))
        .slice(0, MAX_SAVED_TABS);

    if (tabs.length === 0) {
        return null;
    }

    const rawActiveIdx =
        typeof r.activeTabIndex === "number" && Number.isFinite(r.activeTabIndex)
            ? Math.round(r.activeTabIndex)
            : 0;
    const activeTabIndex = Math.min(tabs.length - 1, Math.max(0, rawActiveIdx));

    const nativeWindowBounds = normalizeNativeWindowBounds(r.nativeWindowBounds);

    return {
        tabs,
        activeTabIndex,
        showDetailsPane: typeof r.showDetailsPane === "boolean" ? r.showDetailsPane : true,
        workspaceExpanded: typeof r.workspaceExpanded === "boolean" ? r.workspaceExpanded : true,
        expandedNotebookIds: normalizeStringArray(r.expandedNotebookIds),
        expandedDocNodes: normalizeExpandedDocNodes(r.expandedDocNodes),
        homeCollapsedSections: normalizeStringArray(r.homeCollapsedSections),
        dialogMaximized: typeof r.dialogMaximized === "boolean" ? r.dialogMaximized : false,
        ...(nativeWindowBounds ? {nativeWindowBounds} : {}),
    };
}

function cloneSessionState(state: ExplorerSessionState): ExplorerSessionState {
    return JSON.parse(JSON.stringify(state)) as ExplorerSessionState;
}

export interface SessionHost {
    data: Record<string, unknown>;
    loadData(storageName: string): Promise<unknown>;
    saveData(storageName: string, content: unknown): Promise<unknown>;
}

/** 资源管理器会话状态持久化仓库（防抖自动保存 + 关闭时立即落盘）。 */
export class SessionStore {
    private current: ExplorerSessionState | null = null;
    private pendingState: ExplorerSessionState | null = null;
    private debounceTimer: ReturnType<typeof setTimeout> | null = null;
    private writeQueue: Promise<void> = Promise.resolve();
    private revision = 0;
    private readonly host: SessionHost;

    public constructor(host: SessionHost) {
        this.host = host;
    }

    public get(): ExplorerSessionState | null {
        return this.current ? cloneSessionState(this.current) : null;
    }

    public async load(): Promise<ExplorerSessionState | null> {
        if (this.pendingState || this.debounceTimer !== null) {
            await this.flush();
        }
        const loadRevision = this.revision;
        const loadTask = this.writeQueue.then(async () => {
            delete this.host.data[SESSION_STORAGE_KEY];
            const raw = await withSessionTimeout(this.host.loadData(SESSION_STORAGE_KEY), "session loadData");
            const normalized = normalizeSessionState(raw);
            if (this.revision === loadRevision) {
                this.current = normalized;
            }
            return this.get();
        });
        this.writeQueue = loadTask.then(() => {}, () => {});
        return loadTask;
    }

    public scheduleSave(state: ExplorerSessionState): void {
        const normalized = normalizeSessionState(state);
        if (!normalized) {
            return;
        }
        this.revision += 1;
        this.current = normalized;
        this.pendingState = normalized;
        if (this.debounceTimer !== null) {
            clearTimeout(this.debounceTimer);
        }
        this.debounceTimer = setTimeout(() => {
            this.debounceTimer = null;
            void this.flush();
        }, SAVE_DEBOUNCE_MS);
    }

    public async flush(): Promise<void> {
        if (this.debounceTimer !== null) {
            clearTimeout(this.debounceTimer);
            this.debounceTimer = null;
        }
        const toWrite = this.pendingState;
        this.pendingState = null;
        if (!toWrite) {
            return this.writeQueue;
        }
        const snapshot = cloneSessionState(toWrite);
        this.writeQueue = this.writeQueue
            .then(async () => {
                try {
                    await withSessionTimeout(this.host.saveData(SESSION_STORAGE_KEY, snapshot), "session saveData");
                } catch (error) {
                    logger.warn("Failed to persist explorer session state:", error);
                }
            });
        return this.writeQueue;
    }

    public async clear(): Promise<void> {
        if (this.debounceTimer !== null) {
            clearTimeout(this.debounceTimer);
            this.debounceTimer = null;
        }
        this.revision += 1;
        this.pendingState = null;
        this.current = null;
        delete this.host.data[SESSION_STORAGE_KEY];
        this.writeQueue = this.writeQueue
            .then(async () => {
                try {
                    await withSessionTimeout(this.host.saveData(SESSION_STORAGE_KEY, {}), "session clear saveData");
                } catch (error) {
                    logger.warn("Failed to clear explorer session state:", error);
                }
            });
        return this.writeQueue;
    }
}
