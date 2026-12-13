import type {IMenu} from "siyuan";
import type {
    DocOpenMode,
    ExplorerEntry,
    ExplorerLocation,
    GroupBy,
    SortField,
    SortOrder,
    ViewMode,
} from "../../types";

export type {DocOpenMode} from "../../types";

export type CopyTextFormat =
    | "ref"
    | "blockEmbed"
    | "protocol"
    | "protocolMd"
    | "webUrl"
    | "hPath"
    | "id"
    | "markdown";

export type ImportZipFormat = "sy-zip" | "md-zip";

export type ExportActionKind =
    | "template"
    | "sy-zip"
    | "md-zip"
    | "rst"
    | "asciidoc"
    | "textile"
    | "opml"
    | "org"
    | "mediawiki"
    | "odt"
    | "rtf"
    | "epub";

export interface ContextMenuActions {
    t(key: string): string;
    canCreateDoc(): boolean;
    canPaste(): boolean;
    canUndo(): boolean;
    canOpenWindow(): boolean;
    canChangeIcon(): boolean;
    getPrimaryOpenMode?(): DocOpenMode;
    getSecondaryOpenMode(): DocOpenMode;
    isHelpNotebook(notebookId: string): boolean;
    isEncrypted?(entry: ExplorerEntry): boolean;
    getNotebookSortMode(notebookId: string): number;
    getUndoLabel(): string;
    isPinned(entry: ExplorerEntry): boolean;
    onOpenDoc(entries: ExplorerEntry[], mode: DocOpenMode): void;
    onEnterFolder(entry: ExplorerEntry): void;
    onCreateDoc(asChildOf?: ExplorerEntry): void;
    onCreateSiblingDoc(entry: ExplorerEntry): void;
    onCreateDailyNote(entry: ExplorerEntry): void;
    onCreateNotebook(): void;
    onCut(entries: ExplorerEntry[]): void;
    onCopy(entries: ExplorerEntry[]): void;
    onPaste(target?: ExplorerEntry): void;
    onRename(entry: ExplorerEntry): void;
    onDelete(entries: ExplorerEntry[]): void;
    onDeleteNotebooks(entries: ExplorerEntry[]): void;
    onDuplicate(entries: ExplorerEntry[], withSubTree: boolean): void;
    onMoveTo(entries: ExplorerEntry[]): void;
    onChangeIcon(entry: ExplorerEntry, position: {x: number; y: number}): void;
    onCopyAs(entries: ExplorerEntry[], format: CopyTextFormat): void;
    onStartFlashcard(entry: ExplorerEntry): void;
    onSearchInScope(entries: ExplorerEntry[], hasReplace: boolean): void;
    onTogglePin(entry: ExplorerEntry): void;
    onRevealInTree(entry: ExplorerEntry): void;
    onOpenNotebook(entries: ExplorerEntry[]): void;
    onCloseNotebook(entries: ExplorerEntry[]): void;
    onOpenNotebookConfig(entry: ExplorerEntry): void;
    onSetNotebookSortMode(entry: ExplorerEntry, sortMode: number): void;
    onSetNotebooksSortMode?(entries: ExplorerEntry[], sortMode: number): void;
    onSetDocSortMode?(entry: ExplorerEntry, sortMode: number | null): void;
    onAddToDatabase?(entries: ExplorerEntry[]): void;
    onOpenDocHistory?(entry: ExplorerEntry): void;
    onAddFlashcard?(entries: ExplorerEntry[]): void;
    onRemoveFlashcard?(entries: ExplorerEntry[]): void;
    onPinEntries?(entries: ExplorerEntry[], pin: boolean): void;
    collectPluginMenus?(entries: ExplorerEntry[]): IMenu[];
    onImportZip(target: ExplorerEntry, format: ImportZipFormat): void;
    onExportEntries(entries: ExplorerEntry[], kind: ExportActionKind): void;
    onRefresh(): void;
    onUndo(): void;
    onSelectAll(): void;
    onInvertSelection(): void;
    onSetViewMode(mode: ViewMode): void;
    onToggleCompact(): void;
    onSetSort(field: SortField, order: SortOrder): void;
    onSetGroupBy(groupBy: GroupBy): void;
    onShowProperties(target: ExplorerEntry | ExplorerLocation): void;
    onOpenSettings(): void;
}

export interface QuickActionDef {
    icon: string;
    label: string;
    danger?: boolean;
    disabled?: boolean;
    run: () => void;
}
