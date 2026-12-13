import type {FileTreeFile} from "siyuan";
import {sortHistoryPathsForRollback} from "../state/undoManager";
import type {ExplorerEntry} from "../types";
import {normalizeDocPath} from "../utils/format";
import {logger} from "../utils/logger";
import {mapFileTreeFile, postApi} from "./client";

/** 设置文档/块属性中的图标。 */
export async function setBlockIcon(id: string, icon: string): Promise<void> {
    await postApi("/api/attr/setBlockAttrs", {id, attrs: {icon}});
}

/** 获取文档或块的引用展示文本（用于复制块引用与协议链接）。 */
export async function getRefText(id: string): Promise<string> {
    const data = await postApi<string>("/api/block/getRefText", {id});
    return typeof data === "string" ? data : "";
}

/** 读取指定路径的人类可读路径。 */
export async function getHPathByPath(notebook: string, docPath: string): Promise<string> {
    const data = await postApi<string>("/api/filetree/getHPathByPath", {
        notebook,
        path: normalizeDocPath(docPath),
    });
    return typeof data === "string" ? data : "/";
}

/** 按文档 ID 读取人类可读路径。 */
export async function getHPathByID(id: string): Promise<string> {
    const data = await postApi<string>("/api/filetree/getHPathByID", {id});
    return typeof data === "string" ? data : "";
}

/** 列出指定笔记本或父文档下的直接子文档。 */
export async function listDocsByPath(
    notebookId: string,
    notebookName: string,
    docPath: string,
    showHidden = false,
): Promise<{entries: ExplorerEntry[]; parentHPath: string}> {
    const normalizedPath = normalizeDocPath(docPath);
    const [listData, parentHPath] = await Promise.all([
        postApi<{files?: Array<FileTreeFile | null> | null}>("/api/filetree/listDocsByPath", {
            notebook: notebookId,
            path: normalizedPath,
            ignoreMaxListHint: true,
            showHidden,
        }),
        normalizedPath === "/" ? Promise.resolve("") : getHPathByPath(notebookId, normalizedPath).catch(() => ""),
    ]);

    const files = (listData?.files ?? []).filter((f): f is FileTreeFile => Boolean(f));
    const entries = files.map((file) =>
        mapFileTreeFile(file, notebookId, notebookName, parentHPath, normalizedPath),
    );
    return {entries, parentHPath};
}

/** 在指定笔记本与父文档路径下新建空白文档。 */
export async function createDoc(
    notebookId: string,
    parentPath: string,
    title: string,
    markdown = "",
): Promise<string> {
    const safeTitle = title.trim().replace(/[\\/]/g, " ").trim() || "Untitled";
    const normalizedParent = normalizeDocPath(parentPath);
    let targetHPath = `/${safeTitle}`;
    if (normalizedParent !== "/") {
        const parentHPath = await getHPathByPath(notebookId, normalizedParent);
        const cleanParent = parentHPath.replace(/\/+$/, "");
        targetHPath = cleanParent ? `${cleanParent}/${safeTitle}` : `/${safeTitle}`;
    }
    const result = await postApi<string | {reason?: string}>("/api/filetree/createDocWithMd", {
        notebook: notebookId,
        path: targetHPath,
        markdown,
    });
    if (typeof result !== "string") {
        throw new Error(result?.reason || "createDocWithMd returned unsupported target");
    }
    return result;
}

/** 重命名文档。 */
export async function renameDoc(notebookId: string, docPath: string, title: string): Promise<void> {
    await postApi("/api/filetree/renameDoc", {
        notebook: notebookId,
        path: normalizeDocPath(docPath),
        title,
    });
}

/** 通过文档 ID 重命名文档。 */
export async function renameDocByID(id: string, title: string): Promise<void> {
    await postApi("/api/filetree/renameDocByID", {id, title});
}

/** 删除文档（及子文档，由调用方负责前置二次确认）。 */
export async function removeDoc(notebookId: string, docPath: string): Promise<void> {
    await postApi("/api/filetree/removeDoc", {
        notebook: notebookId,
        path: normalizeDocPath(docPath),
    });
}

/** 通过文档 ID 删除文档（用于撤销新建/粘贴生成的文档）。 */
export async function removeDocByID(id: string): Promise<void> {
    await postApi("/api/filetree/removeDocByID", {id});
}

interface SearchHistoryResult {
    histories?: string[] | null;
}

interface HistoryItemPayload {
    id?: string;
    title?: string;
    path?: string;
    op?: string;
    notebook?: string;
}

interface HistoryItemsResult {
    items?: Array<HistoryItemPayload | null> | null;
    pageCount?: number;
}

/**
 * 从思源删除历史中回滚已删除的文档及其子文档。
 * 找不到匹配删除快照时抛出 `NO_DELETE_HISTORY`。
 */
export async function rollbackDeletedDoc(
    docId: string,
    notebookId: string,
    docPath: string,
    deletedAtMs: number,
): Promise<{restoredCount: number}> {
    const searchData = await postApi<SearchHistoryResult>("/api/history/searchHistory", {
        query: docId,
        notebook: notebookId,
        op: "delete",
        type: 3,
        page: 1,
    });
    const groups = (searchData?.histories ?? []).filter((g): g is string => Boolean(g));
    if (groups.length === 0) {
        throw new Error("NO_DELETE_HISTORY");
    }

    const thresholdSec = Math.floor(deletedAtMs / 1000) - 10;
    const recentGroups = groups.filter((g) => {
        const ts = Number(g);
        return Number.isFinite(ts) && ts >= thresholdSec;
    });
    const selectedCreated = (recentGroups.length > 0 ? recentGroups : groups)
        .slice()
        .sort((a, b) => Number(b) - Number(a))[0];

    const mainItemsRes = await postApi<HistoryItemsResult>("/api/history/getHistoryItems", {
        created: selectedCreated,
        query: docId,
        notebook: notebookId,
        op: "delete",
        type: 3,
        page: 1,
    });
    const mainItems = (mainItemsRes?.items ?? []).filter((it): it is HistoryItemPayload => Boolean(it?.path));
    if (mainItems.length === 0) {
        throw new Error("NO_DELETE_HISTORY");
    }

    const targetPaths: string[] = [];
    const exactMatch = mainItems.find((it) => it.path?.endsWith(`/${docId}.sy`));
    targetPaths.push((exactMatch?.path || mainItems[0].path)!);

    // 若原文档路径下可能存在子文档，尝试收集同一删除快照中的子文档历史并一并回滚
    const normDocPath = normalizeDocPath(docPath);
    const parentStem = normDocPath.replace(/\.sy$/i, "");
    const normalizedPrefix = parentStem.startsWith("/") ? parentStem : `/${parentStem}`;
    const subPrefix = `/${notebookId}${normalizedPrefix}/`;
    try {
        const maxPages = 50;
        let page = 1;
        let pageCount = 1;
        while (page <= pageCount && page <= maxPages) {
            const groupItemsRes = await postApi<HistoryItemsResult>("/api/history/getHistoryItems", {
                created: selectedCreated,
                query: "",
                notebook: notebookId,
                op: "delete",
                type: 1,
                page,
            });
            for (const item of groupItemsRes?.items ?? []) {
                if (item?.path && item.path.endsWith(".sy") && item.path.includes(subPrefix)) {
                    targetPaths.push(item.path);
                }
            }
            if (typeof groupItemsRes?.pageCount === "number" && groupItemsRes.pageCount > pageCount) {
                pageCount = groupItemsRes.pageCount;
            }
            page += 1;
        }
    } catch (error) {
        logger.warn("Collect deleted child history items failed, rolling back main doc only:", error);
    }

    const orderedPaths = sortHistoryPathsForRollback(targetPaths);
    for (const historyPath of orderedPaths) {
        await postApi("/api/history/rollbackDocHistory", {historyPath});
    }
    return {restoredCount: orderedPaths.length};
}

/** 通过文档 ID 移动文档到目标文档或目标笔记本根目录。 */
export async function moveDocsByID(fromIDs: string[], toID: string): Promise<void> {
    if (fromIDs.length === 0) {
        return;
    }
    await postApi("/api/filetree/moveDocsByID", {fromIDs, toID});
}

interface DuplicateDocPayload {
    id: string;
    notebook: string;
    path: string;
    hPath: string;
}

function assertDuplicateDocPayload(data: DuplicateDocPayload | null | undefined, endpoint: string): DuplicateDocPayload {
    if (!data || typeof data !== "object" || typeof data.id !== "string" || !data.id || typeof data.path !== "string") {
        throw new Error(`${endpoint} returned empty payload`);
    }
    return data;
}

/** 检测指定文档路径下是否存在子文档（用于 SQL 视图条目缺省 `subFileCount` 时的兜底校验）。 */
async function hasChildDocs(notebookId: string, docPath: string): Promise<boolean> {
    try {
        const data = await postApi<{files?: Array<FileTreeFile | null>}>("/api/filetree/listDocsByPath", {
            notebook: notebookId,
            path: normalizeDocPath(docPath),
            showHidden: true,
        });
        return (data?.files ?? []).some((file) => Boolean(file?.id));
    } catch {
        return false;
    }
}

/** 复制单篇文档或文档树，兼容不支持 duplicateDocTree 的版本。 */
export async function duplicateDoc(
    id: string,
    hasChildren: boolean,
): Promise<{id: string; notebook: string; path: string; hPath: string; childrenSkipped: boolean}> {
    if (hasChildren) {
        try {
            const treeData = assertDuplicateDocPayload(
                await postApi<DuplicateDocPayload | null>("/api/filetree/duplicateDocTree", {id}),
                "/api/filetree/duplicateDocTree",
            );
            return {...treeData, childrenSkipped: false};
        } catch (error) {
            logger.warn("duplicateDocTree failed, falling back to duplicateDoc:", error);
            const single = assertDuplicateDocPayload(
                await postApi<DuplicateDocPayload | null>("/api/filetree/duplicateDoc", {id}),
                "/api/filetree/duplicateDoc",
            );
            return {...single, childrenSkipped: true};
        }
    }
    const single = assertDuplicateDocPayload(
        await postApi<DuplicateDocPayload | null>("/api/filetree/duplicateDoc", {id}),
        "/api/filetree/duplicateDoc",
    );
    return {...single, childrenSkipped: false};
}

/** 将剪贴板复制的文档粘贴到目标笔记本或目标父文档下。 */
export async function pasteCopiedDocs(
    items: readonly ExplorerEntry[],
    targetNotebookId: string,
    targetParentPath: string,
    targetDocId?: string,
): Promise<{createdIds: string[]; childrenSkipped: boolean}> {
    const createdIds: string[] = [];
    let childrenSkipped = false;
    const normalizedTargetParent = normalizeDocPath(targetParentPath);

    for (const item of items) {
        if (item.kind !== "doc") {
            continue;
        }
        const itemHasChildren = item.subFileCount > 0 || await hasChildDocs(item.notebookId, item.path);
        const dup = await duplicateDoc(item.id, itemHasChildren);
        if (dup.childrenSkipped) {
            childrenSkipped = true;
        }
        createdIds.push(dup.id);

        const dupParent = (() => {
            const norm = normalizeDocPath(dup.path);
            const idx = norm.lastIndexOf("/");
            return idx <= 0 ? "/" : `${norm.slice(0, idx)}.sy`;
        })();
        const needMove = dup.notebook !== targetNotebookId || dupParent !== normalizedTargetParent;
        if (needMove) {
            const destinationId = normalizedTargetParent === "/" ? targetNotebookId : targetDocId || targetNotebookId;
            await moveDocsByID([dup.id], destinationId);
        }
    }
    return {createdIds, childrenSkipped};
}
