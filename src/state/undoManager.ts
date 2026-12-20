import type {PinnedItem} from "../types";
import {normalizeDocPath} from "../utils/format";

/** 资源管理器支持撤销的操作类型。 */
export type ExplorerUndoAction =
    | {
        kind: "rename-doc";
        docId: string;
        notebookId: string;
        docPath: string;
        oldTitle: string;
        newTitle: string;
        label: string;
    }
    | {
        kind: "rename-notebook";
        notebookId: string;
        oldName: string;
        newName: string;
        label: string;
    }
    | {
        kind: "move-docs";
        items: Array<{docId: string; name: string; originalParentId: string}>;
        targetId: string;
        label: string;
    }
    | {
        kind: "create-doc";
        docId: string;
        notebookId: string;
        title: string;
        label: string;
    }
    | {
        kind: "paste-copy-docs";
        createdIds: string[];
        label: string;
    }
    | {
        kind: "delete-docs";
        docs: Array<{docId: string; notebookId: string; docPath: string; name: string}>;
        deletedAtMs: number;
        label: string;
    }
    | {
        kind: "toggle-pin";
        previousPinnedItems: PinnedItem[];
        label: string;
    }
    | {
        kind: "close-notebook";
        notebookId: string;
        notebookName: string;
        label: string;
    }
    | {
        kind: "open-notebook";
        notebookId: string;
        notebookName: string;
        label: string;
    }
    | {
        kind: "duplicate-docs";
        createdIds: string[];
        label: string;
    }
    | {
        kind: "change-doc-icon";
        docId: string;
        previousIcon: string;
        label: string;
    }
    | {
        kind: "change-notebook-icon";
        notebookId: string;
        previousIcon: string;
        label: string;
    }
    | {
        kind: "reorder-docs";
        notebookId: string;
        previousPaths: string[];
        label: string;
    }
    | {
        kind: "reorder-notebooks";
        previousNotebookIds: string[];
        label: string;
    };

/**
 * 从文档路径推断其直接父目标 ID（用于移动文档撤销时还原位置）。
 * 若位于笔记本根目录则返回 notebookId。
 */
export function extractParentTargetId(notebookId: string, docPath: string): string {
    const normalized = normalizeDocPath(docPath);
    if (normalized === "/") {
        return notebookId;
    }
    const stem = normalized.replace(/\.sy$/i, "");
    const segments = stem.split("/").filter(Boolean);
    if (segments.length >= 2) {
        return segments[segments.length - 2];
    }
    return notebookId;
}

/**
 * 按路径深度升序（同深度按字典序）排序待回滚的历史路径，
 * 确保父文档始终先于子文档还原。
 */
export function sortHistoryPathsForRollback(paths: readonly string[]): string[] {
    const unique = [...new Set(paths.map((item) => item.trim()).filter(Boolean))];
    return unique.sort((a, b) => {
        const depthA = a.split(/[/\\]+/).filter(Boolean).length;
        const depthB = b.split(/[/\\]+/).filter(Boolean).length;
        if (depthA !== depthB) {
            return depthA - depthB;
        }
        return a.localeCompare(b);
    });
}

/** 有界历史撤销栈（默认上限 30 步）。 */
export class UndoManager {
    private readonly stack: ExplorerUndoAction[] = [];
    private readonly maxSize: number;

    public constructor(maxSize = 30) {
        const safeMax = Number.isFinite(maxSize) ? maxSize : 30;
        this.maxSize = Math.max(1, Math.floor(safeMax));
    }

    public push(action: ExplorerUndoAction): void {
        this.stack.push(action);
        if (this.stack.length > this.maxSize) {
            this.stack.splice(0, this.stack.length - this.maxSize);
        }
    }

    public peek(): ExplorerUndoAction | null {
        return this.stack.length > 0 ? this.stack[this.stack.length - 1] : null;
    }

    public pop(): ExplorerUndoAction | null {
        return this.stack.pop() ?? null;
    }

    public canUndo(): boolean {
        return this.stack.length > 0;
    }

    public size(): number {
        return this.stack.length;
    }

    public clear(): void {
        this.stack.length = 0;
    }
}
