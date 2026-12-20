import type {FileTreeFile} from "siyuan";
import {pruneDescendantEntries} from "../state/explorerLogic";
import {sortHistoryPathsForRollback} from "../state/undoManager";
import type {ExplorerEntry} from "../types";
import {normalizeDocPath, stripSyExt} from "../utils/format";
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
): Promise<{entries: ExplorerEntry[]; parentHPath: string; effectiveSortMode?: number}> {
    const normalizedPath = normalizeDocPath(docPath);
    const [listData, parentHPath] = await Promise.all([
        postApi<{files?: Array<FileTreeFile | null> | null; effectiveSortMode?: number}>("/api/filetree/listDocsByPath", {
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
    const effectiveSortMode = typeof listData?.effectiveSortMode === "number"
        ? listData.effectiveSortMode
        : undefined;
    return {entries, parentHPath, effectiveSortMode};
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
        if (!cleanParent) {
            throw new Error(`Failed to resolve parent hPath for ${normalizedParent}`);
        }
        targetHPath = `${cleanParent}/${safeTitle}`;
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

    const toSlash = (p: string): string => p.replaceAll("\\", "/");
    const targetPaths: string[] = [];
    const exactMatch = mainItems.find((it) => it.path && toSlash(it.path).endsWith(`/${docId}.sy`));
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
                if (item?.path) {
                    const slashPath = toSlash(item.path);
                    if (slashPath.endsWith(".sy") && slashPath.includes(subPrefix)) {
                        targetPaths.push(item.path);
                    }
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
export async function hasChildDocs(notebookId: string, docPath: string): Promise<boolean> {
    try {
        const data = await postApi<{files?: Array<FileTreeFile | null>}>(
            "/api/filetree/listDocsByPath",
            {
                notebook: notebookId,
                path: normalizeDocPath(docPath),
                showHidden: true,
            },
            {silent: true},
        );
        return (data?.files ?? []).some((file) => Boolean(file?.id));
    } catch {
        return false;
    }
}

interface DocSubtreeSnapshot {
    id: string;
    name: string;
    path: string;
    children: DocSubtreeSnapshot[];
}

/** 列出指定目录（笔记本根目录或父文档）当前已有的直接子文档标题集合。 */
async function listDirectChildTitles(notebookId: string, parentPath: string): Promise<Set<string> | null> {
    try {
        const data = await postApi<{files?: Array<FileTreeFile | null>}>(
            "/api/filetree/listDocsByPath",
            {
                notebook: notebookId,
                path: normalizeDocPath(parentPath),
                ignoreMaxListHint: true,
                showHidden: true,
            },
            {silent: true},
        );
        if (!data || !Array.isArray(data.files)) {
            return null;
        }
        const names = new Set<string>();
        for (const file of data.files) {
            if (file?.name) {
                names.add(stripSyExt(file.name));
            }
        }
        return names;
    } catch {
        return null;
    }
}

/** 预先快照源文档下的完整子文档树（防止复制到自身子树时产生递归污染）。 */
async function collectDocSubtree(
    notebookId: string,
    parentPath: string,
    depth = 0,
    visited = new Set<string>(),
): Promise<DocSubtreeSnapshot[]> {
    if (depth >= 64) {
        return [];
    }
    const normalized = normalizeDocPath(parentPath);
    const data = await postApi<{files?: Array<FileTreeFile | null>}>("/api/filetree/listDocsByPath", {
        notebook: notebookId,
        path: normalized,
        ignoreMaxListHint: true,
        showHidden: true,
    });
    const files = (data?.files ?? []).filter((file): file is FileTreeFile => Boolean(file?.id && file?.path));
    const result: DocSubtreeSnapshot[] = [];
    for (const file of files) {
        if (visited.has(file.id)) {
            continue;
        }
        visited.add(file.id);
        const childPath = normalizeDocPath(file.path);
        const children = file.subFileCount > 0
            ? await collectDocSubtree(notebookId, childPath, depth + 1, visited)
            : [];
        result.push({
            id: file.id,
            name: stripSyExt(file.name || file.id),
            path: childPath,
            children,
        });
    }
    return result;
}

/** 递归将子文档快照复制到新父文档下，同级无重名时保留原始文档名。 */
async function duplicateSubtreeNodes(
    nodes: readonly DocSubtreeSnapshot[],
    targetParentId: string,
): Promise<boolean> {
    let anySkipped = false;
    const usedNames = new Set<string>();
    for (const node of nodes) {
        try {
            const childDup = assertDuplicateDocPayload(
                await postApi<DuplicateDocPayload | null>("/api/filetree/duplicateDoc", {id: node.id}),
                "/api/filetree/duplicateDoc",
            );
            try {
                await moveDocsByID([childDup.id], targetParentId);
            } catch (moveErr) {
                await removeDocByID(childDup.id).catch(() => {});
                throw moveErr;
            }
            if (node.name && !usedNames.has(node.name)) {
                try {
                    await renameDocByID(childDup.id, node.name);
                    usedNames.add(node.name);
                } catch (renameErr) {
                    logger.warn("Failed to restore duplicated child doc name:", renameErr);
                }
            }
            if (node.children.length > 0) {
                const nestedSkipped = await duplicateSubtreeNodes(node.children, childDup.id);
                if (nestedSkipped) {
                    anySkipped = true;
                }
            }
        } catch (error) {
            logger.warn("Failed to duplicate child doc node:", error);
            anySkipped = true;
        }
    }
    return anySkipped;
}

/** 复制单篇文档或文档树；不支持 duplicateDocTree 时按源树快照递归复制全部子文档层级。 */
export async function duplicateDoc(
    id: string,
    hasChildren: boolean,
    sourceMeta?: {notebookId: string; path: string},
): Promise<{id: string; notebook: string; path: string; hPath: string; childrenSkipped: boolean}> {
    if (hasChildren) {
        try {
            // 静默尝试 duplicateDocTree，避免内核校验报 invalid or duplicate source block ID 时触发宿主全局报错弹窗
            const treeData = assertDuplicateDocPayload(
                await postApi<DuplicateDocPayload | null>("/api/filetree/duplicateDocTree", {id}, {silent: true}),
                "/api/filetree/duplicateDocTree",
            );
            return {...treeData, childrenSkipped: false};
        } catch (error) {
            logger.warn("duplicateDocTree failed, falling back to duplicateDoc:", error);
            let subtreeSnapshot: DocSubtreeSnapshot[] | null = null;
            if (sourceMeta?.notebookId && sourceMeta?.path) {
                try {
                    subtreeSnapshot = await collectDocSubtree(
                        sourceMeta.notebookId,
                        sourceMeta.path,
                        0,
                        new Set([id]),
                    );
                } catch (snapshotErr) {
                    logger.warn("Failed to snapshot child docs before fallback duplicate:", snapshotErr);
                }
            }
            const single = assertDuplicateDocPayload(
                await postApi<DuplicateDocPayload | null>("/api/filetree/duplicateDoc", {id}),
                "/api/filetree/duplicateDoc",
            );
            if (subtreeSnapshot === null) {
                return {...single, childrenSkipped: true};
            }
            if (subtreeSnapshot.length === 0) {
                return {...single, childrenSkipped: false};
            }
            const nestedSkipped = await duplicateSubtreeNodes(subtreeSnapshot, single.id);
            return {...single, childrenSkipped: nestedSkipped};
        }
    }
    const single = assertDuplicateDocPayload(
        await postApi<DuplicateDocPayload | null>("/api/filetree/duplicateDoc", {id}),
        "/api/filetree/duplicateDoc",
    );
    return {...single, childrenSkipped: false};
}

/** 将剪贴板复制的文档（含完整子文档层级）粘贴到目标笔记本或目标父文档下；目标无重名时保留原始名。 */
export async function pasteCopiedDocs(
    items: readonly ExplorerEntry[],
    targetNotebookId: string,
    targetParentPath: string,
    targetDocId?: string,
): Promise<{createdIds: string[]; childrenSkipped: boolean}> {
    const createdIds: string[] = [];
    let childrenSkipped = false;
    const normalizedTargetParent = normalizeDocPath(targetParentPath);
    const topDocs = pruneDescendantEntries(items.filter((item) => item.kind === "doc"));
    if (topDocs.length === 0) {
        return {createdIds, childrenSkipped};
    }

    const existingNames = await listDirectChildTitles(targetNotebookId, normalizedTargetParent);

    for (const item of topDocs) {
        const itemHasChildren = item.subFileCount > 0 || await hasChildDocs(item.notebookId, item.path);
        const dup = await duplicateDoc(item.id, itemHasChildren, {
            notebookId: item.notebookId,
            path: item.path,
        });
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
            const fallbackTargetDocId = normalizedTargetParent === "/"
                ? ""
                : stripSyExt(normalizedTargetParent.split("/").filter(Boolean).pop() ?? "");
            const destinationId = normalizedTargetParent === "/"
                ? targetNotebookId
                : targetDocId || fallbackTargetDocId;
            if (!destinationId) {
                await removeDocByID(dup.id).catch(() => {});
                createdIds.pop();
                throw new Error(`Unable to resolve destination document ID for ${normalizedTargetParent}`);
            }
            try {
                await moveDocsByID([dup.id], destinationId);
            } catch (moveErr) {
                await removeDocByID(dup.id).catch(() => {});
                createdIds.pop();
                throw moveErr;
            }
        }

        // 目标位置无重名文档时，去掉内核追加的副本后缀并恢复原始文档名
        if (existingNames !== null && item.name && !existingNames.has(item.name)) {
            try {
                await renameDocByID(dup.id, item.name);
                existingNames.add(item.name);
            } catch (renameErr) {
                logger.warn("Failed to restore original doc name after paste:", renameErr);
            }
        } else if (existingNames !== null) {
            const dupTitle = stripSyExt(dup.hPath.split("/").filter(Boolean).pop() || "");
            if (dupTitle) {
                existingNames.add(dupTitle);
            }
        }
    }
    return {createdIds, childrenSkipped};
}

/** 设置文档的子文档排序方式（传 null 表示继承上级排序）。 */
export async function setDocSortMode(id: string, sortMode: number | null): Promise<void> {
    await postApi("/api/filetree/setDocSortMode", {id, sortMode});
}

/** 更新指定笔记本下同级文档的自定义排序顺序并同步至思源文档树。 */
export async function changeFileTreeSort(notebookId: string, paths: string[]): Promise<void> {
    if (paths.length === 0) {
        return;
    }
    await postApi("/api/filetree/changeSort", {
        notebook: notebookId,
        paths: paths.map((p) => normalizeDocPath(p)),
    });
}

export interface AttributeViewCandidate {
    avID: string;
    avName: string;
    blockID: string;
    hPath: string;
}

/** 搜索工作空间中的数据库（Attribute View），用于将文档添加到数据库。 */
export async function searchAttributeViews(keyword = ""): Promise<AttributeViewCandidate[]> {
    const data = await postApi<{results?: Array<Record<string, unknown> | null> | null}>(
        "/api/av/searchAttributeView",
        {keyword},
    );
    const list = data?.results ?? [];
    const results: AttributeViewCandidate[] = [];
    for (const item of list) {
        if (!item) {
            continue;
        }
        const avID = String(item.avID ?? "");
        if (!avID) {
            continue;
        }
        results.push({
            avID,
            avName: String(item.avName ?? "") || avID,
            blockID: String(item.blockID ?? ""),
            hPath: String(item.hPath ?? ""),
        });
    }
    return results;
}

/** 将文档块列表添加到指定数据库。 */
export async function addDocsToAttributeView(avID: string, docIds: readonly string[]): Promise<void> {
    const unique = [...new Set(docIds.filter(Boolean))];
    if (!avID || unique.length === 0) {
        return;
    }
    await postApi("/api/av/addAttributeViewBlocks", {
        avID,
        srcs: unique.map((id) => ({id, isDetached: false})),
    });
}

const DEFAULT_RIFF_DECK_ID = "20230218211946-2kw8jgx";

/** 将文档加入思源默认闪卡卡包。 */
export async function addDocsToFlashcard(docIds: readonly string[]): Promise<void> {
    const unique = [...new Set(docIds.filter(Boolean))];
    if (unique.length === 0) {
        return;
    }
    await postApi("/api/riff/addRiffCards", {
        deckID: DEFAULT_RIFF_DECK_ID,
        blockIDs: unique,
    });
}

/** 从所有闪卡卡包中移除指定文档的闪卡。 */
export async function removeDocsFromFlashcard(docIds: readonly string[]): Promise<void> {
    const unique = [...new Set(docIds.filter(Boolean))];
    if (unique.length === 0) {
        return;
    }
    await postApi("/api/riff/removeRiffCards", {
        deckID: "",
        blockIDs: unique,
    });
}

export interface DocHistorySnapshot {
    created: string;
    path: string;
    title: string;
}

/** 查询单篇文档的历史快照列表（按时间倒序）。 */
export async function listDocHistorySnapshots(
    docId: string,
    notebookId: string,
    limit = 20,
): Promise<DocHistorySnapshot[]> {
    const searchData = await postApi<SearchHistoryResult>("/api/history/searchHistory", {
        query: docId,
        notebook: notebookId,
        op: "all",
        type: 3,
        page: 1,
    });
    const groups = (searchData?.histories ?? [])
        .filter((g): g is string => Boolean(g))
        .sort((a, b) => Number(b) - Number(a))
        .slice(0, limit);
    const snapshots: DocHistorySnapshot[] = [];
    for (const created of groups) {
        const itemsRes = await postApi<HistoryItemsResult>("/api/history/getHistoryItems", {
            created,
            query: docId,
            notebook: notebookId,
            op: "all",
            type: 3,
            page: 1,
        });
        const items = (itemsRes?.items ?? []).filter((it): it is HistoryItemPayload => Boolean(it?.path));
        const match = items.find((it) => it.path?.replaceAll("\\", "/").endsWith(`/${docId}.sy`)) ?? items[0];
        if (match?.path) {
            snapshots.push({
                created,
                path: match.path,
                title: match.title || docId,
            });
        }
    }
    return snapshots;
}

/** 读取指定文档历史快照的纯文本/正文预览。 */
export async function getDocHistoryContent(historyPath: string): Promise<string> {
    const data = await postApi<{content?: string; isLargeDoc?: boolean} | null>(
        "/api/history/getDocHistoryContent",
        {historyPath},
    );
    return typeof data?.content === "string" ? data.content : "";
}

/** 回滚指定路径的文档历史快照。 */
export async function rollbackDocHistoryPath(historyPath: string): Promise<void> {
    await postApi("/api/history/rollbackDocHistory", {historyPath});
}
