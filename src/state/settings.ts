import type {
    ContainerDocOpenModes,
    DetailColumnKey,
    DetailColumnWidths,
    DocOpenMode,
    DocOpenModesByContainer,
    DoubleClickMode,
    GroupBy,
    OpenContainerMode,
    PinnedItem,
    PluginSettings,
    SortField,
    SortOrder,
    StartLocationMode,
    TopBarPosition,
    ViewMode,
} from "../types";
import {normalizeDocPath, stripSyExt} from "../utils/format";
import {logger} from "../utils/logger";

export const SETTINGS_STORAGE_KEY = "settings.json";
const STORAGE_IO_TIMEOUT_MS = 10_000;

function withStorageTimeout<T>(promise: Promise<T>, label: string, timeoutMs = STORAGE_IO_TIMEOUT_MS): Promise<T> {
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

function assertSaveDataOk(result: unknown): void {
    if (result && typeof result === "object" && "code" in result) {
        const res = result as {code?: unknown; msg?: unknown};
        if (typeof res.code === "number" && res.code !== 0) {
            throw new Error(typeof res.msg === "string" && res.msg ? res.msg : `saveData failed with code ${res.code}`);
        }
    }
}

const VALID_CONTAINER_MODES = new Set<OpenContainerMode>(["tab", "dialog", "window"]);
const VALID_TOP_BAR_POSITIONS = new Set<TopBarPosition>(["left", "right"]);
const VALID_START_LOCATIONS = new Set<StartLocationMode>(["home", "workspace"]);
const VALID_DOUBLE_CLICK_MODES = new Set<DoubleClickMode>(["enter-folder", "open-doc"]);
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

/** 支持的 6 种文档打开方式固定顺序。 */
export const DOC_OPEN_MODES: readonly DocOpenMode[] = [
    "new-tab",
    "current-tab",
    "split-right",
    "split-bottom",
    "new-window",
    "preview",
];

const VALID_DOC_OPEN_MODES = new Set<DocOpenMode>(DOC_OPEN_MODES);

/** 三种插件窗口形态下默认的第一/第二文档打开方式。 */
export const DEFAULT_DOC_OPEN_MODES: DocOpenModesByContainer = {
    tab: {primary: "new-tab", secondary: "split-right"},
    dialog: {primary: "new-tab", secondary: "new-window"},
    window: {primary: "new-window", secondary: "new-tab"},
};

export interface DocOpenModeMeta {
    mode: DocOpenMode;
    icon: string;
    labelKey: string;
}

const DOC_OPEN_MODE_META_MAP: Record<DocOpenMode, {icon: string; labelKey: string}> = {
    "new-tab": {icon: "iconTabItem", labelKey: "openInNewTab"},
    "current-tab": {icon: "iconFile", labelKey: "openInCurrentTab"},
    "split-right": {icon: "iconSplitLR", labelKey: "openRightSplit"},
    "split-bottom": {icon: "iconLayoutBottom", labelKey: "openBottomSplit"},
    "new-window": {icon: "iconOpenWindow", labelKey: "openInNewWindow"},
    preview: {icon: "iconPreview", labelKey: "openAsPreview"},
};

/** 深拷贝按窗口形态分组的文档打开方式配置。 */
export function cloneDocOpenModes(source: DocOpenModesByContainer): DocOpenModesByContainer {
    return {
        tab: {...source.tab},
        dialog: {...source.dialog},
        window: {...source.window},
    };
}

/** 归一化按窗口形态分组的文档打开方式，非法项回退对应默认值。 */
export function normalizeDocOpenModes(raw: unknown): DocOpenModesByContainer {
    const source = raw && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : {};
    const normalizePair = (
        rawPair: unknown,
        fallback: ContainerDocOpenModes,
    ): ContainerDocOpenModes => {
        const pair = rawPair && typeof rawPair === "object" && !Array.isArray(rawPair)
            ? (rawPair as Record<string, unknown>)
            : {};
        const primary = VALID_DOC_OPEN_MODES.has(pair.primary as DocOpenMode)
            ? (pair.primary as DocOpenMode)
            : fallback.primary;
        const secondary = VALID_DOC_OPEN_MODES.has(pair.secondary as DocOpenMode)
            ? (pair.secondary as DocOpenMode)
            : fallback.secondary;
        return {primary, secondary};
    };
    return {
        tab: normalizePair(source.tab, DEFAULT_DOC_OPEN_MODES.tab),
        dialog: normalizePair(source.dialog, DEFAULT_DOC_OPEN_MODES.dialog),
        window: normalizePair(source.window, DEFAULT_DOC_OPEN_MODES.window),
    };
}

/** 运行时解析实际生效的文档打开方式：当环境不支持新窗口时，`new-window` 统一回退为 `new-tab`。 */
export function resolveEffectiveDocOpenMode(
    mode: DocOpenMode,
    canOpenWindow: boolean,
): DocOpenMode {
    if (mode === "new-window" && !canOpenWindow) {
        return "new-tab";
    }
    return mode;
}

/** 获取指定文档打开方式的图标与 i18n 文案键。 */
export function getDocOpenModeMeta(mode: DocOpenMode): DocOpenModeMeta {
    const info = DOC_OPEN_MODE_META_MAP[mode] ?? DOC_OPEN_MODE_META_MAP["new-tab"];
    return {mode, ...info};
}

export const DETAIL_COLUMN_LIMITS: Record<
    DetailColumnKey,
    {defaultWidth: number; min: number; max: number}
> = {
    name: {defaultWidth: 260, min: 120, max: 900},
    mtime: {defaultWidth: 148, min: 90, max: 360},
    type: {defaultWidth: 88, min: 60, max: 240},
    subFileCount: {defaultWidth: 64, min: 48, max: 180},
    size: {defaultWidth: 76, min: 56, max: 200},
    path: {defaultWidth: 180, min: 100, max: 600},
};

export function clampDetailColumnWidth(key: DetailColumnKey, width: number): number {
    const limit = DETAIL_COLUMN_LIMITS[key];
    const safeWidth = Number.isFinite(width) ? width : limit.defaultWidth;
    return Math.round(Math.min(limit.max, Math.max(limit.min, safeWidth)));
}

export function normalizeDetailColumnWidths(raw: unknown): DetailColumnWidths {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return {};
    }
    const source = raw as Record<string, unknown>;
    const normalized: DetailColumnWidths = {};
    for (const key of Object.keys(DETAIL_COLUMN_LIMITS) as DetailColumnKey[]) {
        const val = source[key];
        if (typeof val === "number" && Number.isFinite(val)) {
            normalized[key] = clampDetailColumnWidth(key, val);
        }
    }
    return normalized;
}

export const DEFAULT_SETTINGS: PluginSettings = {
    defaultContainer: "tab",
    topBarPosition: "left",
    defaultStartLocation: "home",
    rememberSession: true,
    defaultSearchRecursive: true,
    showTabBar: true,
    showNavPane: true,
    showDetailsPane: true,
    showStatusBar: true,
    showRowQuickActions: true,
    doubleClickMode: "enter-folder",
    closeDialogOnOpen: true,
    docOpenModes: cloneDocOpenModes(DEFAULT_DOC_OPEN_MODES),
    defaultViewMode: "details",
    compactMode: false,
    defaultSortField: "sort",
    defaultSortOrder: "asc",
    defaultGroupBy: "none",
    foldersFirst: true,
    showHiddenDocs: false,
    navPaneWidth: 236,
    detailsPaneWidth: 300,
    recentLimit: 24,
    detailColumnWidths: {},
    pinnedItems: [],
};

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return fallback;
    }
    const rounded = Math.round(value);
    return Math.min(max, Math.max(min, rounded));
}

function normalizePinnedItems(raw: unknown): PinnedItem[] {
    if (!Array.isArray(raw)) {
        return [];
    }
    const seen = new Set<string>();
    const items: PinnedItem[] = [];
    for (const candidate of raw) {
        if (!candidate || typeof candidate !== "object") {
            continue;
        }
        const record = candidate as Record<string, unknown>;
        const kind = record.kind === "notebook" || record.kind === "doc" ? record.kind : null;
        const id = typeof record.id === "string" ? record.id.trim() : "";
        const notebookId = typeof record.notebookId === "string" ? record.notebookId.trim() : "";
        if (!kind || !id || !notebookId) {
            continue;
        }
        const dedupeKey = `${kind}:${id}`;
        if (seen.has(dedupeKey)) {
            continue;
        }
        seen.add(dedupeKey);
        items.push({
            kind,
            id,
            notebookId,
            notebookName: typeof record.notebookName === "string" ? record.notebookName : "",
            name: stripSyExt(typeof record.name === "string" ? record.name : id) || id,
            path: typeof record.path === "string" && record.path ? normalizeDocPath(record.path) : "/",
            hPath: typeof record.hPath === "string" ? record.hPath : "",
            icon: typeof record.icon === "string" ? record.icon : "",
        });
    }
    return items;
}

/** 归一化并校验配置对象，非法值回退默认值并剔除未知废弃字段。 */
export function normalizeSettings(raw: unknown): PluginSettings {
    const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const defaultContainer = VALID_CONTAINER_MODES.has(source.defaultContainer as OpenContainerMode)
        ? (source.defaultContainer as OpenContainerMode)
        : DEFAULT_SETTINGS.defaultContainer;
    const topBarPosition = VALID_TOP_BAR_POSITIONS.has(source.topBarPosition as TopBarPosition)
        ? (source.topBarPosition as TopBarPosition)
        : DEFAULT_SETTINGS.topBarPosition;
    const defaultStartLocation = VALID_START_LOCATIONS.has(source.defaultStartLocation as StartLocationMode)
        ? (source.defaultStartLocation as StartLocationMode)
        : DEFAULT_SETTINGS.defaultStartLocation;
    const doubleClickMode = VALID_DOUBLE_CLICK_MODES.has(source.doubleClickMode as DoubleClickMode)
        ? (source.doubleClickMode as DoubleClickMode)
        : DEFAULT_SETTINGS.doubleClickMode;
    const defaultViewMode = VALID_VIEW_MODES.has(source.defaultViewMode as ViewMode)
        ? (source.defaultViewMode as ViewMode)
        : DEFAULT_SETTINGS.defaultViewMode;
    const defaultSortField = VALID_SORT_FIELDS.has(source.defaultSortField as SortField)
        ? (source.defaultSortField as SortField)
        : DEFAULT_SETTINGS.defaultSortField;
    const defaultSortOrder = VALID_SORT_ORDERS.has(source.defaultSortOrder as SortOrder)
        ? (source.defaultSortOrder as SortOrder)
        : DEFAULT_SETTINGS.defaultSortOrder;
    const defaultGroupBy = VALID_GROUP_BY.has(source.defaultGroupBy as GroupBy)
        ? (source.defaultGroupBy as GroupBy)
        : DEFAULT_SETTINGS.defaultGroupBy;

    return {
        defaultContainer,
        topBarPosition,
        defaultStartLocation,
        rememberSession:
            typeof source.rememberSession === "boolean" ? source.rememberSession : DEFAULT_SETTINGS.rememberSession,
        defaultSearchRecursive:
            typeof source.defaultSearchRecursive === "boolean"
                ? source.defaultSearchRecursive
                : DEFAULT_SETTINGS.defaultSearchRecursive,
        showTabBar: typeof source.showTabBar === "boolean" ? source.showTabBar : DEFAULT_SETTINGS.showTabBar,
        showNavPane: typeof source.showNavPane === "boolean" ? source.showNavPane : DEFAULT_SETTINGS.showNavPane,
        showDetailsPane:
            typeof source.showDetailsPane === "boolean" ? source.showDetailsPane : DEFAULT_SETTINGS.showDetailsPane,
        showStatusBar:
            typeof source.showStatusBar === "boolean" ? source.showStatusBar : DEFAULT_SETTINGS.showStatusBar,
        showRowQuickActions:
            typeof source.showRowQuickActions === "boolean"
                ? source.showRowQuickActions
                : DEFAULT_SETTINGS.showRowQuickActions,
        doubleClickMode,
        closeDialogOnOpen:
            typeof source.closeDialogOnOpen === "boolean" ? source.closeDialogOnOpen : DEFAULT_SETTINGS.closeDialogOnOpen,
        docOpenModes: normalizeDocOpenModes(source.docOpenModes),
        defaultViewMode,
        compactMode: typeof source.compactMode === "boolean" ? source.compactMode : DEFAULT_SETTINGS.compactMode,
        defaultSortField,
        defaultSortOrder,
        defaultGroupBy,
        foldersFirst: typeof source.foldersFirst === "boolean" ? source.foldersFirst : DEFAULT_SETTINGS.foldersFirst,
        showHiddenDocs:
            typeof source.showHiddenDocs === "boolean" ? source.showHiddenDocs : DEFAULT_SETTINGS.showHiddenDocs,
        navPaneWidth: clampInt(source.navPaneWidth, DEFAULT_SETTINGS.navPaneWidth, 160, 480),
        detailsPaneWidth: clampInt(source.detailsPaneWidth, DEFAULT_SETTINGS.detailsPaneWidth, 220, 560),
        recentLimit: clampInt(source.recentLimit, DEFAULT_SETTINGS.recentLimit, 8, 100),
        detailColumnWidths: normalizeDetailColumnWidths(source.detailColumnWidths),
        pinnedItems: normalizePinnedItems(source.pinnedItems),
    };
}

export interface SettingsHost {
    data: Record<string, unknown>;
    loadData(storageName: string): Promise<unknown>;
    saveData(storageName: string, content: unknown): Promise<unknown>;
    onSaveFailed?(error: Error): void;
}

/** 串行化持久化插件配置，并在写盘后执行读回校验。 */
export class SettingsStore {
    private current: PluginSettings = {
        ...DEFAULT_SETTINGS,
        docOpenModes: cloneDocOpenModes(DEFAULT_DOC_OPEN_MODES),
        detailColumnWidths: {},
        pinnedItems: [],
    };
    private writeQueue: Promise<PluginSettings> = Promise.resolve(this.current);
    private readonly host: SettingsHost;

    public constructor(host: SettingsHost) {
        this.host = host;
    }

    public get(): PluginSettings {
        return {
            ...this.current,
            docOpenModes: cloneDocOpenModes(this.current.docOpenModes),
            detailColumnWidths: {...this.current.detailColumnWidths},
            pinnedItems: this.current.pinnedItems.map((item) => ({...item})),
        };
    }

    public async load(options?: {preserveOnEmpty?: boolean}): Promise<PluginSettings> {
        const nextPromise = this.writeQueue.then(async () => {
            delete this.host.data[SETTINGS_STORAGE_KEY];
            const raw = await withStorageTimeout(this.host.loadData(SETTINGS_STORAGE_KEY), "settings loadData");
            if (
                options?.preserveOnEmpty
                && (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw as Record<string, unknown>).length === 0)
            ) {
                return this.get();
            }
            const normalized = normalizeSettings(raw);
            this.current = normalized;
            return this.get();
        });
        this.writeQueue = nextPromise.catch(() => this.get());
        return nextPromise;
    }

    public async update(patch: Partial<PluginSettings>): Promise<PluginSettings> {
        const nextPromise = this.writeQueue.then(async () => {
            const snapshot = this.get();
            const merged = normalizeSettings({
                ...snapshot,
                ...patch,
            });
            try {
                const saveResult = await withStorageTimeout(
                    this.host.saveData(SETTINGS_STORAGE_KEY, merged),
                    "settings saveData",
                );
                assertSaveDataOk(saveResult);
                // 清除内存会话缓存后读回并比对归一化内容，确保真正落盘
                delete this.host.data[SETTINGS_STORAGE_KEY];
                const readBack = await withStorageTimeout(
                    this.host.loadData(SETTINGS_STORAGE_KEY),
                    "settings read-back loadData",
                );
                if (!readBack || typeof readBack !== "object") {
                    throw new Error("settings read-back verification failed");
                }
                const verified = normalizeSettings(readBack);
                if (JSON.stringify(verified) !== JSON.stringify(merged)) {
                    throw new Error("settings read-back verification failed: persisted content mismatch");
                }
                this.current = verified;
                return this.get();
            } catch (error) {
                this.current = snapshot;
                const err = error instanceof Error ? error : new Error(String(error));
                logger.error("Failed to save settings:", err);
                this.host.onSaveFailed?.(err);
                throw err;
            }
        });
        this.writeQueue = nextPromise.catch(() => this.get());
        return nextPromise;
    }
}
