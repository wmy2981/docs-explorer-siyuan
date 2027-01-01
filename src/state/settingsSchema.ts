import {
    defineGroupItem,
    type CustomFieldHandle,
    type CustomFieldRenderContext,
    type ItemConfig,
    type PanelActionContext,
    type PanelCategory,
    type SettingField,
    type SettingOption,
    type SettingsItemInput,
} from "@wmy2981/plugin-settings-panel-siyuan";
import type {
    ContainerDocOpenModes,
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

/** 依赖单文件存储中各设置分组的稳定条目 ID。 */
export const SETTING_ITEM_IDS = {
    entry: "entry",
    session: "session",
    panes: "panes",
    behavior: "behavior",
    docOpenModes: "doc-open-modes",
    viewAppearance: "view-appearance",
    sortingGrouping: "sorting-grouping",
    configManagement: "config-management",
} as const;

export type SettingItemId = (typeof SETTING_ITEM_IDS)[keyof typeof SETTING_ITEM_IDS];

/** 可持久化到 settings.json 的分组条目 ID 列表（不含纯动作分组）。 */
export const PERSISTED_SETTING_ITEM_IDS: readonly SettingItemId[] = [
    SETTING_ITEM_IDS.entry,
    SETTING_ITEM_IDS.session,
    SETTING_ITEM_IDS.panes,
    SETTING_ITEM_IDS.behavior,
    SETTING_ITEM_IDS.docOpenModes,
    SETTING_ITEM_IDS.viewAppearance,
    SETTING_ITEM_IDS.sortingGrouping,
];

/** 设置面板多页签分类定义。 */
export const SETTINGS_CATEGORIES: readonly PanelCategory[] = [
    {id: "general", label: "settingCategoryGeneral", icon: "iconSettings"},
    {id: "layout", label: "settingCategoryLayout", icon: "iconLayout"},
    {id: "interaction", label: "settingCategoryInteraction", icon: "iconOpenWindow"},
    {id: "view", label: "settingCategoryView", icon: "iconList"},
    {id: "data", label: "settingCategoryData", icon: "iconDatabase"},
];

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

/** 获取指定文档打开方式的图标与 i18n 文案键。 */
export function getDocOpenModeMeta(mode: DocOpenMode): DocOpenModeMeta {
    const info = DOC_OPEN_MODE_META_MAP[mode] ?? DOC_OPEN_MODE_META_MAP["new-tab"];
    return {mode, ...info};
}

/** 拆出独立存储的交互界面持久状态（不随重置全部设置清空）。 */
export interface ExplorerUiState {
    navPaneWidth: number;
    detailsPaneWidth: number;
    detailColumnWidths: DetailColumnWidths;
    pinnedItems: PinnedItem[];
}

/** 旧版扁平 settings.json 中的字段集合，用于自动识别并无损迁移。 */
const LEGACY_FLAT_KEYS = new Set<string>([
    "defaultContainer",
    "topBarPosition",
    "defaultStartLocation",
    "rememberSession",
    "defaultSearchRecursive",
    "showTabBar",
    "showNavPane",
    "showDetailsPane",
    "showStatusBar",
    "showRowQuickActions",
    "doubleClickMode",
    "closeDialogOnOpen",
    "docOpenModes",
    "defaultViewMode",
    "compactMode",
    "defaultSortField",
    "defaultSortOrder",
    "defaultGroupBy",
    "foldersFirst",
    "showHiddenDocs",
    "navPaneWidth",
    "detailsPaneWidth",
    "recentLimit",
    "detailColumnWidths",
    "pinnedItems",
]);

/** 判定磁盘原始对象是否属于旧版扁平 settings.json 格式。 */
export function isLegacyFlatSettings(raw: unknown): raw is Record<string, unknown> {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return false;
    }
    for (const key of Object.keys(raw as Record<string, unknown>)) {
        if (LEGACY_FLAT_KEYS.has(key)) {
            return true;
        }
    }
    return false;
}

/** 将文档打开方式结构转换为单文件存储中的条目配置。 */
export function docOpenModesToItemConfig(modes: DocOpenModesByContainer): ItemConfig {
    return {
        modes: cloneDocOpenModes(modes),
    };
}

/** 将完整 PluginSettings 中的用户设置项映射为 SingleFileConfigStore 文档结构。 */
export function pluginSettingsToItemConfigs(settings: PluginSettings): Record<string, ItemConfig> {
    return {
        [SETTING_ITEM_IDS.entry]: {
            defaultContainer: settings.defaultContainer,
            topBarPosition: settings.topBarPosition,
            defaultStartLocation: settings.defaultStartLocation,
        },
        [SETTING_ITEM_IDS.session]: {
            enabled: settings.rememberSession,
        },
        [SETTING_ITEM_IDS.panes]: {
            showTabBar: settings.showTabBar,
            showNavPane: settings.showNavPane,
            showDetailsPane: settings.showDetailsPane,
            showStatusBar: settings.showStatusBar,
            showRowQuickActions: settings.showRowQuickActions,
        },
        [SETTING_ITEM_IDS.behavior]: {
            doubleClickMode: settings.doubleClickMode,
            closeDialogOnOpen: settings.closeDialogOnOpen,
            defaultSearchMode: settings.defaultSearchRecursive ? "recursive" : "local",
        },
        [SETTING_ITEM_IDS.docOpenModes]: docOpenModesToItemConfig(settings.docOpenModes),
        [SETTING_ITEM_IDS.viewAppearance]: {
            defaultViewMode: settings.defaultViewMode,
            compactMode: settings.compactMode,
            showHiddenDocs: settings.showHiddenDocs,
            recentLimit: settings.recentLimit,
        },
        [SETTING_ITEM_IDS.sortingGrouping]: {
            defaultSortField: settings.defaultSortField,
            defaultSortOrder: settings.defaultSortOrder,
            defaultGroupBy: settings.defaultGroupBy,
            foldersFirst: settings.foldersFirst,
        },
    };
}

/** 将分散在 SingleFileConfigStore 各条目与独立 UI 状态中的值组装为原始扁平对象供归一化。 */
export function itemConfigsToRawPluginSettings(
    readItem: (itemId: string) => ItemConfig,
    uiState: ExplorerUiState,
): Record<string, unknown> {
    const entry = readItem(SETTING_ITEM_IDS.entry);
    const session = readItem(SETTING_ITEM_IDS.session);
    const panes = readItem(SETTING_ITEM_IDS.panes);
    const behavior = readItem(SETTING_ITEM_IDS.behavior);
    const openModes = readItem(SETTING_ITEM_IDS.docOpenModes);
    const viewAppearance = readItem(SETTING_ITEM_IDS.viewAppearance);
    const sorting = readItem(SETTING_ITEM_IDS.sortingGrouping);

    const rawDocOpenModes = openModes.modes !== undefined
        ? openModes.modes
        : {
            tab: {primary: openModes.tabPrimary, secondary: openModes.tabSecondary},
            dialog: {primary: openModes.dialogPrimary, secondary: openModes.dialogSecondary},
            window: {primary: openModes.windowPrimary, secondary: openModes.windowSecondary},
        };

    return {
        defaultContainer: entry.defaultContainer,
        topBarPosition: entry.topBarPosition,
        defaultStartLocation: entry.defaultStartLocation,
        rememberSession: session.enabled,
        showTabBar: panes.showTabBar,
        showNavPane: panes.showNavPane,
        showDetailsPane: panes.showDetailsPane,
        showStatusBar: panes.showStatusBar,
        showRowQuickActions: panes.showRowQuickActions,
        doubleClickMode: behavior.doubleClickMode,
        closeDialogOnOpen: behavior.closeDialogOnOpen,
        defaultSearchRecursive:
            behavior.defaultSearchMode === "local"
                ? false
                : behavior.defaultSearchMode === "recursive"
                    ? true
                    : undefined,
        docOpenModes: rawDocOpenModes,
        defaultViewMode: viewAppearance.defaultViewMode,
        compactMode: viewAppearance.compactMode,
        showHiddenDocs: viewAppearance.showHiddenDocs,
        recentLimit: viewAppearance.recentLimit,
        defaultSortField: sorting.defaultSortField,
        defaultSortOrder: sorting.defaultSortOrder,
        defaultGroupBy: sorting.defaultGroupBy,
        foldersFirst: sorting.foldersFirst,
        navPaneWidth: uiState.navPaneWidth,
        detailsPaneWidth: uiState.detailsPaneWidth,
        detailColumnWidths: uiState.detailColumnWidths,
        pinnedItems: uiState.pinnedItems,
    };
}

/** 将扁平 Partial<PluginSettings> 拆分为各配置条目 patch 与独立 UI 状态 patch。 */
export function splitSettingsPatch(patch: Partial<PluginSettings>): {
    itemPatches: Record<string, ItemConfig>;
    uiPatch: Partial<ExplorerUiState>;
} {
    const itemPatches: Record<string, ItemConfig> = {};
    const uiPatch: Partial<ExplorerUiState> = {};

    const put = (itemId: SettingItemId, key: string, value: unknown): void => {
        if (!itemPatches[itemId]) {
            itemPatches[itemId] = {};
        }
        itemPatches[itemId][key] = value;
    };

    if (patch.defaultContainer !== undefined) {
        put(SETTING_ITEM_IDS.entry, "defaultContainer", patch.defaultContainer);
    }
    if (patch.topBarPosition !== undefined) {
        put(SETTING_ITEM_IDS.entry, "topBarPosition", patch.topBarPosition);
    }
    if (patch.defaultStartLocation !== undefined) {
        put(SETTING_ITEM_IDS.entry, "defaultStartLocation", patch.defaultStartLocation);
    }
    if (patch.rememberSession !== undefined) {
        put(SETTING_ITEM_IDS.session, "enabled", patch.rememberSession);
    }
    if (patch.showTabBar !== undefined) {
        put(SETTING_ITEM_IDS.panes, "showTabBar", patch.showTabBar);
    }
    if (patch.showNavPane !== undefined) {
        put(SETTING_ITEM_IDS.panes, "showNavPane", patch.showNavPane);
    }
    if (patch.showDetailsPane !== undefined) {
        put(SETTING_ITEM_IDS.panes, "showDetailsPane", patch.showDetailsPane);
    }
    if (patch.showStatusBar !== undefined) {
        put(SETTING_ITEM_IDS.panes, "showStatusBar", patch.showStatusBar);
    }
    if (patch.showRowQuickActions !== undefined) {
        put(SETTING_ITEM_IDS.panes, "showRowQuickActions", patch.showRowQuickActions);
    }
    if (patch.doubleClickMode !== undefined) {
        put(SETTING_ITEM_IDS.behavior, "doubleClickMode", patch.doubleClickMode);
    }
    if (patch.closeDialogOnOpen !== undefined) {
        put(SETTING_ITEM_IDS.behavior, "closeDialogOnOpen", patch.closeDialogOnOpen);
    }
    if (patch.defaultSearchRecursive !== undefined) {
        put(SETTING_ITEM_IDS.behavior, "defaultSearchMode", patch.defaultSearchRecursive ? "recursive" : "local");
    }
    if (patch.docOpenModes !== undefined) {
        itemPatches[SETTING_ITEM_IDS.docOpenModes] = docOpenModesToItemConfig(patch.docOpenModes);
    }
    if (patch.defaultViewMode !== undefined) {
        put(SETTING_ITEM_IDS.viewAppearance, "defaultViewMode", patch.defaultViewMode);
    }
    if (patch.compactMode !== undefined) {
        put(SETTING_ITEM_IDS.viewAppearance, "compactMode", patch.compactMode);
    }
    if (patch.showHiddenDocs !== undefined) {
        put(SETTING_ITEM_IDS.viewAppearance, "showHiddenDocs", patch.showHiddenDocs);
    }
    if (patch.recentLimit !== undefined) {
        put(SETTING_ITEM_IDS.viewAppearance, "recentLimit", patch.recentLimit);
    }
    if (patch.defaultSortField !== undefined) {
        put(SETTING_ITEM_IDS.sortingGrouping, "defaultSortField", patch.defaultSortField);
    }
    if (patch.defaultSortOrder !== undefined) {
        put(SETTING_ITEM_IDS.sortingGrouping, "defaultSortOrder", patch.defaultSortOrder);
    }
    if (patch.defaultGroupBy !== undefined) {
        put(SETTING_ITEM_IDS.sortingGrouping, "defaultGroupBy", patch.defaultGroupBy);
    }
    if (patch.foldersFirst !== undefined) {
        put(SETTING_ITEM_IDS.sortingGrouping, "foldersFirst", patch.foldersFirst);
    }

    if (patch.navPaneWidth !== undefined) {
        uiPatch.navPaneWidth = patch.navPaneWidth;
    }
    if (patch.detailsPaneWidth !== undefined) {
        uiPatch.detailsPaneWidth = patch.detailsPaneWidth;
    }
    if (patch.detailColumnWidths !== undefined) {
        uiPatch.detailColumnWidths = patch.detailColumnWidths;
    }
    if (patch.pinnedItems !== undefined) {
        uiPatch.pinnedItems = patch.pinnedItems;
    }

    return {itemPatches, uiPatch};
}

export interface SettingsSchemaOptions {
    /** 当前环境是否支持独立原生窗口（默认 true）。 */
    nativeWindowSupported?: boolean;
    /** 动态读取当前 defaultContainer，用于在不支持独立窗口的环境保留已选值。 */
    getCurrentContainer?: () => OpenContainerMode;
    /** 自绘文档打开方式卡片渲染器（仅面板模式使用）。 */
    renderDocOpenModes?: (ctx: CustomFieldRenderContext) => CustomFieldHandle | void;
    /** 文档打开方式自绘区的额外多语言搜索关键词。 */
    docOpenModesSearchText?: string;
    /** 重置已记忆会话状态回调；省略时不展示该动作按钮。 */
    onResetSession?: (ctx: PanelActionContext) => void | Promise<void>;
    /** 导出设置回调。 */
    onExportSettings?: (ctx: PanelActionContext) => void | Promise<void>;
    /** 导入设置回调。 */
    onImportSettings?: (ctx: PanelActionContext) => void | Promise<void>;
    /** 恢复全部默认设置回调。 */
    onResetAllSettings?: (ctx: PanelActionContext) => void | Promise<void>;
    /** 是否为面板渲染模式（false 时仅输出纯存储 schema，不附带动态 optionsProvider 以保证严格枚举校验）。 */
    forPanel?: boolean;
}

const CONTAINER_OPTIONS: SettingOption[] = [
    {value: "tab" satisfies OpenContainerMode, label: "settingContainerTab"},
    {value: "dialog" satisfies OpenContainerMode, label: "settingContainerDialog"},
    {value: "window" satisfies OpenContainerMode, label: "settingContainerWindow"},
];

const TOP_BAR_OPTIONS: SettingOption[] = [
    {value: "left" satisfies TopBarPosition, label: "settingTopBarLeft"},
    {value: "right" satisfies TopBarPosition, label: "settingTopBarRight"},
];

const START_LOCATION_OPTIONS: SettingOption[] = [
    {value: "home" satisfies StartLocationMode, label: "home"},
    {value: "workspace" satisfies StartLocationMode, label: "thisWorkspace"},
];

const DOUBLE_CLICK_OPTIONS: SettingOption[] = [
    {value: "enter-folder" satisfies DoubleClickMode, label: "settingDoubleClickEnter"},
    {value: "open-doc" satisfies DoubleClickMode, label: "settingDoubleClickOpen"},
];

const SEARCH_MODE_OPTIONS: SettingOption[] = [
    {value: "recursive", label: "settingSearchModeRecursiveOption"},
    {value: "local", label: "settingSearchModeLocalOption"},
];

const VIEW_MODE_OPTIONS: SettingOption[] = [
    {value: "details" satisfies ViewMode, label: "viewDetails"},
    {value: "extra-large-icons" satisfies ViewMode, label: "viewExtraLargeIcons"},
    {value: "large-icons" satisfies ViewMode, label: "viewLargeIcons"},
    {value: "medium-icons" satisfies ViewMode, label: "viewMediumIcons"},
    {value: "small-icons" satisfies ViewMode, label: "viewSmallIcons"},
    {value: "list" satisfies ViewMode, label: "viewList"},
    {value: "tiles" satisfies ViewMode, label: "viewTiles"},
    {value: "content" satisfies ViewMode, label: "viewContent"},
];

const SORT_FIELD_OPTIONS: SettingOption[] = [
    {value: "sort" satisfies SortField, label: "sortFieldSort"},
    {value: "name" satisfies SortField, label: "sortFieldName"},
    {value: "mtime" satisfies SortField, label: "sortFieldMtime"},
    {value: "ctime" satisfies SortField, label: "sortFieldCtime"},
    {value: "size" satisfies SortField, label: "sortFieldSize"},
    {value: "subFileCount" satisfies SortField, label: "sortFieldSubFileCount"},
];

const SORT_ORDER_OPTIONS: SettingOption[] = [
    {value: "asc" satisfies SortOrder, label: "sortAsc"},
    {value: "desc" satisfies SortOrder, label: "sortDesc"},
];

const GROUP_BY_OPTIONS: SettingOption[] = [
    {value: "none" satisfies GroupBy, label: "groupNone"},
    {value: "kind" satisfies GroupBy, label: "groupKind"},
    {value: "mtime" satisfies GroupBy, label: "groupMtime"},
];

/** 构造可供 SingleFileConfigStore 与 SettingsPanel 共用的设置条目声明。 */
export function buildSettingsItems(options: SettingsSchemaOptions = {}): SettingsItemInput[] {
    const forPanel = options.forPanel === true;
    const nativeWindowSupported = options.nativeWindowSupported ?? true;

    const containerField: SettingField = forPanel
        ? {
            kind: "select",
            key: "defaultContainer",
            title: "settingDefaultContainerTitle",
            description: "settingDefaultContainerDesc",
            default: "tab",
            optionsProvider: () => {
                const current = options.getCurrentContainer?.();
                if (nativeWindowSupported || current === "window") {
                    return CONTAINER_OPTIONS;
                }
                return CONTAINER_OPTIONS.filter((opt) => opt.value !== "window");
            },
        }
        : {
            kind: "select",
            key: "defaultContainer",
            title: "settingDefaultContainerTitle",
            description: "settingDefaultContainerDesc",
            default: "tab",
            options: CONTAINER_OPTIONS,
        };

    const sessionFields: SettingField[] = [
        {
            kind: "switch",
            key: "enabled",
            title: "settingRememberSessionTitle",
            default: true,
        },
    ];
    if (forPanel && options.onResetSession) {
        const handleResetSession = options.onResetSession;
        sessionFields.push({
            kind: "button",
            key: "resetSession",
            title: "settingResetSessionTitle",
            description: "settingResetSessionDesc",
            label: "settingResetSessionBtn",
            appearance: "outline",
            onClick: (ctx) => handleResetSession(ctx),
        });
    }

    const docOpenModesField: SettingField = {
        kind: "custom",
        key: "modes",
        layout: "block",
        default: cloneDocOpenModes(DEFAULT_DOC_OPEN_MODES),
        normalize: (raw) => normalizeDocOpenModes(raw),
        searchText: options.docOpenModesSearchText,
        render: (ctx) => options.renderDocOpenModes?.(ctx),
    };

    const items: SettingsItemInput[] = [
        defineGroupItem({
            id: SETTING_ITEM_IDS.entry,
            category: "general",
            title: "settingGroupEntryTitle",
            description: "settingGroupEntryDesc",
            inlineControl: "none",
            settings: [
                containerField,
                {
                    kind: "select",
                    key: "topBarPosition",
                    title: "settingTopBarPositionTitle",
                    description: "settingTopBarPositionDesc",
                    default: "left",
                    options: TOP_BAR_OPTIONS,
                },
                {
                    kind: "select",
                    key: "defaultStartLocation",
                    title: "settingDefaultStartTitle",
                    description: "settingDefaultStartDesc",
                    default: "home",
                    options: START_LOCATION_OPTIONS,
                },
            ],
        }),
        defineGroupItem({
            id: SETTING_ITEM_IDS.session,
            category: "general",
            title: "settingRememberSessionTitle",
            description: "settingRememberSessionDesc",
            inlineControl: "auto",
            settings: sessionFields,
        }),
        defineGroupItem({
            id: SETTING_ITEM_IDS.panes,
            category: "layout",
            title: "settingGroupPanesTitle",
            description: "settingGroupPanesDesc",
            inlineControl: "none",
            settings: [
                {
                    kind: "switch",
                    key: "showTabBar",
                    title: "settingShowTabBarTitle",
                    description: "settingShowTabBarDesc",
                    default: true,
                },
                {
                    kind: "switch",
                    key: "showNavPane",
                    title: "settingShowNavPaneTitle",
                    description: "settingShowNavPaneDesc",
                    default: true,
                },
                {
                    kind: "switch",
                    key: "showDetailsPane",
                    title: "settingShowDetailsPaneTitle",
                    description: "settingShowDetailsPaneDesc",
                    default: true,
                },
                {
                    kind: "switch",
                    key: "showStatusBar",
                    title: "settingShowStatusBarTitle",
                    description: "settingShowStatusBarDesc",
                    default: true,
                },
                {
                    kind: "switch",
                    key: "showRowQuickActions",
                    title: "settingShowRowActionsTitle",
                    description: "settingShowRowActionsDesc",
                    default: true,
                },
            ],
        }),
        defineGroupItem({
            id: SETTING_ITEM_IDS.behavior,
            category: "interaction",
            title: "settingGroupBehaviorTitle",
            description: "settingGroupBehaviorDesc",
            inlineControl: "none",
            settings: [
                {
                    kind: "select",
                    key: "doubleClickMode",
                    title: "settingDoubleClickTitle",
                    description: "settingDoubleClickDesc",
                    default: "enter-folder",
                    options: DOUBLE_CLICK_OPTIONS,
                },
                {
                    kind: "switch",
                    key: "closeDialogOnOpen",
                    title: "settingCloseDialogOnOpenTitle",
                    description: "settingCloseDialogOnOpenDesc",
                    default: true,
                },
                {
                    kind: "select",
                    key: "defaultSearchMode",
                    title: "settingDefaultSearchModeTitle",
                    description: "settingDefaultSearchModeDesc",
                    default: "recursive",
                    options: SEARCH_MODE_OPTIONS,
                },
            ],
        }),
        defineGroupItem({
            id: SETTING_ITEM_IDS.docOpenModes,
            category: "interaction",
            title: "settingDocOpenModesTitle",
            description: "settingDocOpenModesDesc",
            inlineControl: "none",
            settings: [docOpenModesField],
        }),
        defineGroupItem({
            id: SETTING_ITEM_IDS.viewAppearance,
            category: "view",
            title: "settingGroupViewTitle",
            description: "settingGroupViewDesc",
            inlineControl: "none",
            settings: [
                {
                    kind: "select",
                    key: "defaultViewMode",
                    title: "settingDefaultViewTitle",
                    description: "settingDefaultViewDesc",
                    default: "details",
                    options: VIEW_MODE_OPTIONS,
                },
                {
                    kind: "switch",
                    key: "compactMode",
                    title: "settingCompactModeTitle",
                    description: "settingCompactModeDesc",
                    default: false,
                },
                {
                    kind: "switch",
                    key: "showHiddenDocs",
                    title: "settingShowHiddenTitle",
                    description: "settingShowHiddenDesc",
                    default: false,
                },
                {
                    kind: "number",
                    key: "recentLimit",
                    title: "settingRecentLimitTitle",
                    description: "settingRecentLimitDesc",
                    default: 24,
                    min: 8,
                    max: 100,
                    step: 4,
                },
            ],
        }),
        defineGroupItem({
            id: SETTING_ITEM_IDS.sortingGrouping,
            category: "view",
            title: "settingGroupSortTitle",
            description: "settingGroupSortDesc",
            inlineControl: "none",
            settings: [
                {
                    kind: "select",
                    key: "defaultSortField",
                    title: "settingDefaultSortFieldTitle",
                    description: "settingDefaultSortFieldDesc",
                    default: "sort",
                    options: SORT_FIELD_OPTIONS,
                },
                {
                    kind: "select",
                    key: "defaultSortOrder",
                    title: "settingDefaultSortOrderTitle",
                    description: "settingDefaultSortOrderDesc",
                    default: "asc",
                    options: SORT_ORDER_OPTIONS,
                },
                {
                    kind: "select",
                    key: "defaultGroupBy",
                    title: "settingDefaultGroupByTitle",
                    description: "settingDefaultGroupByDesc",
                    default: "none",
                    options: GROUP_BY_OPTIONS,
                },
                {
                    kind: "switch",
                    key: "foldersFirst",
                    title: "settingFoldersFirstTitle",
                    description: "settingFoldersFirstDesc",
                    default: true,
                },
            ],
        }),
    ];

    if (forPanel) {
        const dataFields: SettingField[] = [];
        if (options.onExportSettings) {
            const handleExport = options.onExportSettings;
            dataFields.push({
                kind: "button",
                key: "exportSettings",
                title: "settingExportSettingsTitle",
                description: "settingExportSettingsDesc",
                label: "settingExportSettingsBtn",
                appearance: "outline",
                icon: "iconUpload",
                onClick: (ctx) => handleExport(ctx),
            });
        }
        if (options.onImportSettings) {
            const handleImport = options.onImportSettings;
            dataFields.push({
                kind: "button",
                key: "importSettings",
                title: "settingImportSettingsTitle",
                description: "settingImportSettingsDesc",
                label: "settingImportSettingsBtn",
                appearance: "outline",
                icon: "iconDownload",
                onClick: (ctx) => handleImport(ctx),
            });
        }
        if (options.onResetAllSettings) {
            const handleResetAll = options.onResetAllSettings;
            dataFields.push({
                kind: "button",
                key: "resetAllSettings",
                title: "settingResetAllTitle",
                description: "settingResetAllDesc",
                label: "settingResetAllBtn",
                appearance: "outline",
                icon: "iconRefresh",
                onClick: (ctx) => handleResetAll(ctx),
            });
        }
        if (dataFields.length > 0) {
            items.push(
                defineGroupItem({
                    id: SETTING_ITEM_IDS.configManagement,
                    category: "data",
                    title: "settingGroupDataTitle",
                    description: "settingGroupDataDesc",
                    inlineControl: "none",
                    settings: dataFields,
                }),
            );
        }
    }

    return items;
}
