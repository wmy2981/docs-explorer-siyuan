import {
    SingleFileConfigStore,
    readStoredFile,
    writeStoredFile,
    type ItemConfig,
    type PanelLogger,
    type SettingsItemInput,
} from "@wmy2981/plugin-settings-panel-siyuan";
import type {Plugin} from "siyuan";
import type {
    DetailColumnKey,
    DetailColumnWidths,
    DocOpenMode,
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
import {
    DEFAULT_DOC_OPEN_MODES,
    PERSISTED_SETTING_ITEM_IDS,
    buildSettingsItems,
    cloneDocOpenModes,
    isLegacyFlatSettings,
    itemConfigsToRawPluginSettings,
    normalizeDocOpenModes,
    pluginSettingsToItemConfigs,
    splitSettingsPatch,
    type ExplorerUiState,
} from "./settingsSchema";

export {
    DEFAULT_DOC_OPEN_MODES,
    DOC_OPEN_MODES,
    PERSISTED_SETTING_ITEM_IDS,
    SETTING_ITEM_IDS,
    SETTINGS_CATEGORIES,
    buildSettingsItems,
    cloneDocOpenModes,
    docOpenModesToItemConfig,
    getDocOpenModeMeta,
    isLegacyFlatSettings,
    normalizeDocOpenModes,
    pluginSettingsToItemConfigs,
    type DocOpenModeMeta,
    type ExplorerUiState,
    type SettingItemId,
    type SettingsSchemaOptions,
} from "./settingsSchema";

export const SETTINGS_STORAGE_KEY = "settings.json";
export const UI_STATE_STORAGE_KEY = "ui-state.json";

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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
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
    if (!isPlainRecord(raw)) {
        return {};
    }
    const normalized: DetailColumnWidths = {};
    for (const key of Object.keys(DETAIL_COLUMN_LIMITS) as DetailColumnKey[]) {
        const val = raw[key];
        if (typeof val === "number" && Number.isFinite(val)) {
            normalized[key] = clampDetailColumnWidth(key, val);
        }
    }
    return normalized;
}

export const DEFAULT_UI_STATE: ExplorerUiState = {
    navPaneWidth: 236,
    detailsPaneWidth: 300,
    detailColumnWidths: {},
    pinnedItems: [],
};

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
    navPaneWidth: DEFAULT_UI_STATE.navPaneWidth,
    detailsPaneWidth: DEFAULT_UI_STATE.detailsPaneWidth,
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

function cloneUiState(state: ExplorerUiState): ExplorerUiState {
    return {
        navPaneWidth: state.navPaneWidth,
        detailsPaneWidth: state.detailsPaneWidth,
        detailColumnWidths: {...state.detailColumnWidths},
        pinnedItems: state.pinnedItems.map((item) => ({...item})),
    };
}

/** 归一化独立存储的界面交互持久状态（固定项、侧栏与列宽）。 */
export function normalizeUiState(raw: unknown): ExplorerUiState {
    const source = isPlainRecord(raw) ? raw : {};
    return {
        navPaneWidth: clampInt(source.navPaneWidth, DEFAULT_UI_STATE.navPaneWidth, 160, 480),
        detailsPaneWidth: clampInt(source.detailsPaneWidth, DEFAULT_UI_STATE.detailsPaneWidth, 220, 560),
        detailColumnWidths: normalizeDetailColumnWidths(source.detailColumnWidths),
        pinnedItems: normalizePinnedItems(source.pinnedItems),
    };
}

/** 归一化并校验配置对象，非法值回退默认值并剔除未知废弃字段。 */
export function normalizeSettings(raw: unknown): PluginSettings {
    const source = isPlainRecord(raw) ? raw : {};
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
    const uiState = normalizeUiState(source);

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
        navPaneWidth: uiState.navPaneWidth,
        detailsPaneWidth: uiState.detailsPaneWidth,
        recentLimit: clampInt(source.recentLimit, DEFAULT_SETTINGS.recentLimit, 8, 100),
        detailColumnWidths: uiState.detailColumnWidths,
        pinnedItems: uiState.pinnedItems,
    };
}

/**
 * 归一化导入的配置 JSON：同时支持新版单文件分组格式与旧版扁平 settings.json 格式。
 * 无效根结构抛出错误。
 */
export function normalizeImportedSettingsPayload(raw: unknown): Record<string, ItemConfig> {
    if (!isPlainRecord(raw)) {
        throw new Error("invalid settings payload");
    }
    if (isLegacyFlatSettings(raw)) {
        return pluginSettingsToItemConfigs(normalizeSettings(raw));
    }
    const validIds = new Set<string>(PERSISTED_SETTING_ITEM_IDS);
    const out: Record<string, ItemConfig> = {};
    let matchedCount = 0;
    for (const [key, value] of Object.entries(raw)) {
        if (!validIds.has(key) || !isPlainRecord(value)) {
            continue;
        }
        out[key] = {...value};
        matchedCount += 1;
    }
    if (matchedCount === 0) {
        throw new Error("no recognized settings entries found");
    }
    // 借由归一化校验所有枚举与数值范围，避免非法值写入
    const merged = normalizeSettings(
        itemConfigsToRawPluginSettings(
            (id) => out[id] ?? {},
            DEFAULT_UI_STATE,
        ),
    );
    const normalizedAll = pluginSettingsToItemConfigs(merged);
    const filtered: Record<string, ItemConfig> = {};
    for (const key of Object.keys(out)) {
        if (normalizedAll[key]) {
            filtered[key] = normalizedAll[key];
        }
    }
    return filtered;
}

export interface SettingsHost {
    name?: string;
    data: Record<string, unknown>;
    loadData(storageName: string): Promise<unknown>;
    saveData(storageName: string, content: unknown): Promise<unknown>;
    removeData?(storageName: string): Promise<unknown>;
    onSaveFailed?(error: Error): void;
}

/** 适配到插件集中日志模块的 PanelLogger（仅记录 warn/error）。 */
export const settingsPanelLogger: PanelLogger = {
    info: () => {},
    warn: (message, detail) => {
        if (detail !== undefined) {
            logger.warn(message, detail);
        } else {
            logger.warn(message);
        }
    },
    error: (message, detail) => {
        if (detail !== undefined) {
            logger.error(message, detail);
        } else {
            logger.error(message);
        }
    },
};

function createStoragePluginAdapter(host: SettingsHost): Plugin {
    return {
        name: host.name || "docs-explorer-siyuan",
        data: host.data,
        loadData: async (storageName: string) => {
            delete host.data[storageName];
            return withStorageTimeout(host.loadData(storageName), `loadData(${storageName})`);
        },
        saveData: async (storageName: string, content: unknown) =>
            withStorageTimeout(host.saveData(storageName, content), `saveData(${storageName})`),
        removeData: async (storageName: string) => {
            delete host.data[storageName];
            if (typeof host.removeData === "function") {
                return withStorageTimeout(host.removeData(storageName), `removeData(${storageName})`);
            }
            return withStorageTimeout(host.saveData(storageName, {}), `clearData(${storageName})`);
        },
    } as unknown as Plugin;
}

/**
 * 基于 `@wmy2981/plugin-settings-panel-siyuan` 单文件存储引擎的配置仓库：
 * - 用户设置由 `SingleFileConfigStore` 统一管理于 `settings.json`（含写后读回校验、回滚、导入导出与重置）；
 * - 固定项、侧栏宽度与明细列宽独立存储于 `ui-state.json`，重置设置时不会误删；
 * - 首次加载时自动识别旧版扁平 `settings.json` 并执行无损迁移。
 */
export class SettingsStore {
    public readonly panelStore: SingleFileConfigStore;
    private readonly storagePlugin: Plugin;
    private readonly schemaItems: SettingsItemInput[];
    private readonly host: SettingsHost;
    private readonly listeners = new Set<(next: PluginSettings) => void>();
    private readonly unsubscribePanelStore: () => void;
    private uiState: ExplorerUiState = cloneUiState(DEFAULT_UI_STATE);
    private legacyFallbackItems: Record<string, ItemConfig> | null = null;
    private hasLoaded = false;
    private writeQueue: Promise<unknown> = Promise.resolve();

    public constructor(host: SettingsHost) {
        this.host = host;
        this.storagePlugin = createStoragePluginAdapter(host);
        this.schemaItems = buildSettingsItems({forPanel: false});
        this.panelStore = new SingleFileConfigStore(this.storagePlugin, {
            storageName: SETTINGS_STORAGE_KEY,
            verifyWrite: true,
            logger: settingsPanelLogger,
        });
        for (const item of this.schemaItems) {
            this.panelStore.register(item);
        }
        this.unsubscribePanelStore = this.panelStore.subscribe("*", () => {
            this.legacyFallbackItems = null;
            this.notifyListeners();
        });
    }

    /** 订阅配置变化（包含设置面板直接修改、导入、重置与程序化更新）。 */
    public subscribe(listener: (next: PluginSettings) => void): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    public get(): PluginSettings {
        const readItem = (itemId: string): ItemConfig =>
            this.legacyFallbackItems?.[itemId] ?? this.panelStore.get(itemId);
        return normalizeSettings(itemConfigsToRawPluginSettings(readItem, this.uiState));
    }

    public async load(options?: {preserveOnEmpty?: boolean}): Promise<PluginSettings> {
        const nextPromise = this.writeQueue.catch(() => undefined).then(async () => {
            const rawSettings = await readStoredFile(this.storagePlugin, SETTINGS_STORAGE_KEY, settingsPanelLogger);
            const rawUiState = await readStoredFile(this.storagePlugin, UI_STATE_STORAGE_KEY, settingsPanelLogger);

            if (isLegacyFlatSettings(rawSettings)) {
                await this.migrateLegacyFlatSettings(rawSettings, rawUiState);
                this.hasLoaded = true;
                return this.get();
            }

            const settingsEmpty = !isPlainRecord(rawSettings) || Object.keys(rawSettings).length === 0;
            const uiStateEmpty = !isPlainRecord(rawUiState) || Object.keys(rawUiState).length === 0;

            if (!(options?.preserveOnEmpty && this.hasLoaded && settingsEmpty)) {
                this.legacyFallbackItems = null;
                await this.panelStore.load(this.schemaItems);
            }

            if (!uiStateEmpty) {
                this.uiState = normalizeUiState(rawUiState);
            } else if (!(options?.preserveOnEmpty && this.hasLoaded)) {
                this.uiState = cloneUiState(DEFAULT_UI_STATE);
            }

            this.hasLoaded = true;
            return this.get();
        });
        this.writeQueue = nextPromise.catch(() => undefined);
        return nextPromise;
    }

    public async update(patch: Partial<PluginSettings>): Promise<PluginSettings> {
        const nextPromise = this.writeQueue.catch(() => undefined).then(async () => {
            const {itemPatches, uiPatch} = splitSettingsPatch(patch);
            const itemEntries = Object.entries(itemPatches);
            const hasUiPatch = Object.keys(uiPatch).length > 0;
            const prevUi = cloneUiState(this.uiState);
            const prevItems = new Map<string, ItemConfig>();
            for (const [itemId] of itemEntries) {
                prevItems.set(itemId, {...this.panelStore.get(itemId)});
            }

            try {
                for (const [itemId, itemPatch] of itemEntries) {
                    await this.panelStore.patch(itemId, itemPatch);
                }
                if (hasUiPatch) {
                    await this.persistUiState(normalizeUiState({...prevUi, ...uiPatch}));
                    this.notifyListeners();
                }
                return this.get();
            } catch (error) {
                this.uiState = prevUi;
                const err = error instanceof Error ? error : new Error(String(error));
                logger.error("Failed to save settings:", err);
                this.host.onSaveFailed?.(err);
                throw err;
            }
        });
        this.writeQueue = nextPromise.catch(() => undefined);
        return nextPromise;
    }

    public dispose(): void {
        this.unsubscribePanelStore();
        this.listeners.clear();
        this.panelStore.dispose();
    }

    private notifyListeners(): void {
        if (this.listeners.size === 0) {
            return;
        }
        const snapshot = this.get();
        for (const listener of [...this.listeners]) {
            listener(snapshot);
        }
    }

    private async persistUiState(nextUi: ExplorerUiState): Promise<void> {
        const status = await writeStoredFile(this.storagePlugin, UI_STATE_STORAGE_KEY, nextUi, settingsPanelLogger);
        if (!status.ok) {
            throw new Error(status.detail || "failed to save ui-state.json");
        }
        const readBack = await readStoredFile(this.storagePlugin, UI_STATE_STORAGE_KEY, settingsPanelLogger);
        if (!isPlainRecord(readBack)) {
            throw new Error("ui-state read-back verification failed");
        }
        const verified = normalizeUiState(readBack);
        if (JSON.stringify(verified) !== JSON.stringify(nextUi)) {
            throw new Error("ui-state read-back verification failed: persisted content mismatch");
        }
        this.uiState = verified;
    }

    private async migrateLegacyFlatSettings(
        rawLegacy: Record<string, unknown>,
        rawExistingUiState: unknown,
    ): Promise<void> {
        const normalized = normalizeSettings(rawLegacy);
        const migratedUi = normalizeUiState(normalized);
        const migratedDoc = pluginSettingsToItemConfigs(normalized);
        const hasExistingUi = isPlainRecord(rawExistingUiState) && Object.keys(rawExistingUiState).length > 0;

        try {
            if (hasExistingUi) {
                this.uiState = normalizeUiState(rawExistingUiState);
            } else {
                await this.persistUiState(migratedUi);
            }

            const status = await writeStoredFile(
                this.storagePlugin,
                SETTINGS_STORAGE_KEY,
                migratedDoc,
                settingsPanelLogger,
            );
            if (!status.ok) {
                throw new Error(status.detail || "failed to write migrated settings.json");
            }
            const readBack = await readStoredFile(this.storagePlugin, SETTINGS_STORAGE_KEY, settingsPanelLogger);
            if (!isPlainRecord(readBack) || isLegacyFlatSettings(readBack)) {
                throw new Error("migrated settings read-back verification failed");
            }

            this.legacyFallbackItems = null;
            await this.panelStore.load(this.schemaItems);
            logger.info("Migrated legacy flat settings.json to structured settings store");
        } catch (error) {
            // 只读或写盘异常时不丢失内存配置，保留旧数据供本次会话使用
            logger.warn("Legacy settings migration could not persist to disk, using in-memory fallback:", error);
            this.uiState = hasExistingUi ? normalizeUiState(rawExistingUiState) : migratedUi;
            this.legacyFallbackItems = migratedDoc;
        }
    }
}
