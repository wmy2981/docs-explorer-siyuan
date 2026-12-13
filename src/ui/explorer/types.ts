import type {Plugin} from "siyuan";
import type {SettingsStore} from "../../state/settings";
import type {
    DocOpenMode,
    ExpandedDocNodeRef,
    ExplorerEntry,
    ExplorerLocation,
    ExplorerSessionState,
    SortField,
} from "../../types";
import type {NativeTitleBarMode} from "../../utils/nativeWindow";
import type {I18nMap} from "../settingsDialog";

export const HELP_NOTEBOOK_IDS = new Set([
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

export interface NavTreeNodeState {
    expanded: boolean;
    loading: boolean;
    children: ExplorerEntry[] | null;
    meta?: ExpandedDocNodeRef;
}

export const DEFAULT_DETAIL_COL_ORDER: Array<{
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
export interface SiyuanDockLike {
    data?: Record<string, unknown>;
    toggleModel?: (type: string, show?: boolean, close?: boolean) => void;
    togglePanel?: (visible?: boolean) => void;
    showDock?: (reset?: boolean) => void;
}

export interface SiyuanLayoutWindow {
    siyuan?: {
        layout?: {
            leftDock?: SiyuanDockLike;
            rightDock?: SiyuanDockLike;
            bottomDock?: SiyuanDockLike;
        };
    };
}
