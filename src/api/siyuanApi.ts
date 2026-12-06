import {
    fetchSyncPost,
    hideMessage,
    saveExportFile,
    type Bookmark,
    type FileTreeFile,
    type Notebook,
    type SearchBlock,
} from "siyuan";
import {buildRecursiveSearchSql} from "../state/explorerLogic";
import {sortHistoryPathsForRollback} from "../state/undoManager";
import type {
    DocDetailData,
    ExplorerEntry,
    ExplorerLocation,
    NotebookSummary,
} from "../types";
import {
    escapeSqlString,
    extractMarkdownSummary,
    formatBytes,
    formatTimestamp,
    normalizeDocPath,
    parseIalAttributes,
    parseSiyuanTime,
    parseTagList,
    stripSyExt,
} from "../utils/format";
import {logger} from "../utils/logger";

type ApiResponse<T> = {
    code: number;
    msg: string;
    data: T;
};

async function postApi<T>(url: string, data?: Record<string, unknown>): Promise<T> {
    const syncPost = fetchSyncPost as unknown as (
        endpoint: string,
        payload?: Record<string, unknown>,
    ) => Promise<ApiResponse<T> | undefined>;
    const res = await syncPost(url, data ?? {});
    if (!res || typeof res.code !== "number") {
        throw new Error(`Invalid response from ${url}`);
    }
    if (res.code !== 0) {
        throw new Error(res.msg || `API ${url} failed with code ${res.code}`);
    }
    return res.data;
}

function mapNotebook(nb: Notebook): NotebookSummary {
    return {
        id: nb.id,
        name: nb.name,
        icon: nb.icon || "",
        closed: Boolean(nb.closed),
        encrypted: Boolean(nb.encrypted),
        sort: nb.sort ?? 0,
        sortMode: nb.sortMode ?? 0,
    };
}

export function notebookToEntry(nb: NotebookSummary): ExplorerEntry {
    return {
        id: nb.id,
        kind: "notebook",
        notebookId: nb.id,
        notebookName: nb.name,
        name: nb.name,
        path: "/",
        hPath: `/${nb.name}`,
        icon: nb.icon || "",
        subFileCount: 0,
        size: 0,
        hSize: "",
        mtime: 0,
        ctime: 0,
        hMtime: "",
        hCtime: "",
        sort: nb.sort,
        alias: "",
        memo: "",
        bookmark: "",
        tags: [],
        closed: nb.closed,
        encrypted: nb.encrypted,
    };
}

function mapFileTreeFile(
    file: FileTreeFile,
    notebookId: string,
    notebookName: string,
    parentHPath: string,
    parentPath: string,
): ExplorerEntry {
    const cleanName = stripSyExt(file.name || "") || file.id;
    const prefix = parentHPath && parentHPath !== "/" ? parentHPath : "";
    const hPath = `${prefix}/${cleanName}`;
    return {
        id: file.id,
        kind: "doc",
        notebookId,
        notebookName,
        name: cleanName,
        path: normalizeDocPath(file.path),
        hPath,
        icon: file.icon || "",
        subFileCount: file.subFileCount ?? 0,
        size: file.size ?? 0,
        hSize: file.hSize || formatBytes(file.size ?? 0),
        mtime: parseSiyuanTime(file.mtime),
        ctime: parseSiyuanTime(file.ctime),
        hMtime: file.hMtime || formatTimestamp(file.mtime),
        hCtime: file.hCtime || formatTimestamp(file.ctime),
        sort: file.sort ?? 0,
        alias: file.alias || "",
        memo: file.memo || "",
        bookmark: file.bookmark || "",
        tags: [],
        parentPath: normalizeDocPath(parentPath),
    };
}

function mapSqlDocRow(
    row: Record<string, unknown>,
    notebookNames: Map<string, string>,
): ExplorerEntry {
    const id = String(row.id ?? "");
    const notebookId = String(row.box ?? "");
    const docPath = normalizeDocPath(String(row.path ?? "/"));
    const hPath = String(row.hpath ?? "");
    const titleFromHPath = hPath.split("/").filter(Boolean).pop() || "";
    const name = stripSyExt(String(row.content ?? "") || titleFromHPath || id);
    const ial = parseIalAttributes(typeof row.ial === "string" ? row.ial : "");
    const updatedRaw = typeof row.updated === "string" || typeof row.updated === "number" ? row.updated : "";
    const createdRaw = typeof row.created === "string" || typeof row.created === "number" ? row.created : "";
    const tagStr = String(row.tag ?? ial.tags ?? "");
    const tags = parseTagList(tagStr);
    const slashIdx = docPath.lastIndexOf("/");
    const parentStem = slashIdx > 0 ? docPath.slice(0, slashIdx) : "/";
    const parentPath = parentStem === "/" ? "/" : `${parentStem}.sy`;

    return {
        id,
        kind: "doc",
        notebookId,
        notebookName: notebookNames.get(notebookId) || notebookId,
        name,
        path: docPath,
        hPath: hPath || `/${name}`,
        icon: ial.icon || "",
        subFileCount: 0,
        size: 0,
        hSize: "",
        mtime: parseSiyuanTime(updatedRaw),
        ctime: parseSiyuanTime(createdRaw),
        hMtime: formatTimestamp(updatedRaw),
        hCtime: formatTimestamp(createdRaw),
        sort: 0,
        alias: String(row.alias ?? ""),
        memo: String(row.memo ?? ""),
        bookmark: ial.bookmark || "",
        tags,
        parentPath,
    };
}

/** 列出工作空间内所有笔记本。 */
export async function listNotebooks(): Promise<NotebookSummary[]> {
    const data = await postApi<{notebooks?: Array<Notebook | null> | null}>("/api/notebook/lsNotebooks");
    const list = (data?.notebooks ?? []).filter((nb): nb is Notebook => Boolean(nb));
    return list.map(mapNotebook);
}

/** 创建新笔记本（安全笔记本管理）。 */
export async function createNotebook(name: string): Promise<NotebookSummary> {
    const data = await postApi<{notebook?: Notebook | null}>("/api/notebook/createNotebook", {name});
    if (!data?.notebook) {
        throw new Error("Notebook creation returned empty payload");
    }
    return mapNotebook(data.notebook);
}

/** 重命名笔记本。 */
export async function renameNotebook(notebook: string, name: string): Promise<void> {
    await postApi("/api/notebook/renameNotebook", {notebook, name});
}

/** 打开已关闭的笔记本。 */
export async function openNotebook(notebook: string): Promise<void> {
    await postApi("/api/notebook/openNotebook", {notebook});
}

/** 关闭笔记本（不删除数据）。 */
export async function closeNotebook(notebook: string): Promise<void> {
    await postApi("/api/notebook/closeNotebook", {notebook});
}

/** 永久删除笔记本。 */
export async function removeNotebook(notebook: string): Promise<void> {
    await postApi("/api/notebook/removeNotebook", {notebook});
}

/** 设置笔记本图标。 */
export async function setNotebookIcon(notebook: string, icon: string): Promise<void> {
    await postApi("/api/notebook/setNotebookIcon", {notebook, icon});
}

/** 设置文档/块属性中的图标。 */
export async function setBlockIcon(id: string, icon: string): Promise<void> {
    await postApi("/api/attr/setBlockAttrs", {id, attrs: {icon}});
}

/** 获取文档或块的引用展示文本（用于复制块引用与协议链接）。 */
export async function getRefText(id: string): Promise<string> {
    const data = await postApi<string>("/api/block/getRefText", {id});
    return typeof data === "string" ? data : "";
}

/** 创建指定笔记本的今日日记并返回其文档 ID。 */
export async function createDailyNote(notebook: string): Promise<{id: string}> {
    const data = await postApi<{id?: string} | null>("/api/filetree/createDailyNote", {notebook});
    if (!data?.id) {
        throw new Error("createDailyNote returned empty id");
    }
    return {id: data.id};
}

/** 导出单篇文档的标准 Markdown 正文。 */
export async function exportDocMdContent(id: string): Promise<string> {
    const data = await postApi<{content?: string} | null>("/api/export/exportMdContent", {
        id,
        refMode: 3,
        embedMode: 1,
        yfm: false,
        preserveTaskMarkers: true,
        fillCSSVar: false,
        adjustHeadingLevel: false,
    });
    return typeof data?.content === "string" ? data.content : "";
}

export type OtherExportFormat =
    | "exportReStructuredText"
    | "exportAsciiDoc"
    | "exportTextile"
    | "exportOPML"
    | "exportOrgMode"
    | "exportMediaWiki"
    | "exportODT"
    | "exportRTF"
    | "exportEPUB";

export async function exportDocSY(id: string): Promise<{zip: string}> {
    return postApi<{zip: string}>("/api/export/exportSY", {id});
}

export async function exportDocsSY(ids: string[]): Promise<{zip: string}> {
    return postApi<{zip: string}>("/api/export/exportSYs", {ids});
}

export async function exportDocMd(id: string): Promise<{zip: string}> {
    return postApi<{zip: string}>("/api/export/exportMd", {id});
}

export async function exportDocsMd(ids: string[]): Promise<{zip: string}> {
    return postApi<{zip: string}>("/api/export/exportMds", {ids});
}

export async function exportNotebookSY(notebook: string): Promise<{zip: string}> {
    return postApi<{zip: string}>("/api/export/exportNotebookSY", {id: notebook});
}

export async function exportNotebookMd(notebook: string): Promise<{zip: string}> {
    return postApi<{zip: string}>("/api/export/exportNotebookMd", {notebook});
}

export async function exportNotebooksSY(notebooks: string[]): Promise<{zip: string}> {
    return postApi<{zip: string}>("/api/export/exportNotebooksSY", {notebooks});
}

export async function exportNotebooksMd(notebooks: string[]): Promise<{zip: string}> {
    return postApi<{zip: string}>("/api/export/exportNotebooksMd", {notebooks});
}

export async function exportDocOtherFormat(format: OtherExportFormat, id: string): Promise<{zip: string}> {
    return postApi<{zip: string}>(`/api/export/${format}`, {id});
}

/** 将内核生成的导出文件保存/触发下载。 */
export async function saveExportZip(zipPath: string, msgId?: string): Promise<void> {
    if (typeof saveExportFile === "function") {
        await saveExportFile(zipPath, msgId);
        return;
    }
    if (typeof hideMessage === "function" && msgId) {
        hideMessage(msgId);
    }
    if (typeof document !== "undefined" && zipPath) {
        const clean = zipPath.replace(/^\/+/, "");
        const a = document.createElement("a");
        a.href = `/${clean}`;
        a.download = clean.split("/").pop() || "export.zip";
        document.body.appendChild(a);
        a.click();
        a.remove();
    }
}

/** 将文档另存为模板；若存在同名模板则不抛异常并返回 `{conflict: true}` 供 UI 询问覆盖。 */
export async function docSaveAsTemplate(
    id: string,
    name: string,
    overwrite = false,
): Promise<{conflict: boolean}> {
    const syncPost = fetchSyncPost as unknown as (
        endpoint: string,
        payload?: Record<string, unknown>,
    ) => Promise<ApiResponse<unknown> | undefined>;
    const res = await syncPost("/api/template/docSaveAsTemplate", {
        id,
        name,
        directory: "",
        overwrite,
        databaseMode: "copy",
    });
    if (!res || typeof res.code !== "number") {
        throw new Error("Invalid response from /api/template/docSaveAsTemplate");
    }
    if (res.code === 1) {
        return {conflict: true};
    }
    if (res.code !== 0) {
        throw new Error(res.msg || `docSaveAsTemplate failed with code ${res.code}`);
    }
    return {conflict: false};
}

async function uploadImportFormData(url: string, file: File, notebook: string, toPath: string): Promise<void> {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("notebook", notebook);
    formData.append("toPath", toPath || "/");
    const response = await fetch(url, {
        method: "POST",
        body: formData,
        credentials: "same-origin",
    });
    if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${url}`);
    }
    const payload = (await response.json()) as ApiResponse<unknown>;
    if (!payload || typeof payload.code !== "number") {
        throw new Error(`Invalid JSON response from ${url}`);
    }
    if (payload.code !== 0) {
        throw new Error(payload.msg || `API ${url} failed with code ${payload.code}`);
    }
}

export async function importSYZip(file: File, notebook: string, toPath: string): Promise<void> {
    await uploadImportFormData("/api/import/importSY", file, notebook, toPath);
}

export async function importMarkdownZip(file: File, notebook: string, toPath: string): Promise<void> {
    await uploadImportFormData("/api/import/importZipMd", file, notebook, toPath);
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
    const safeTitle = title.trim().replace(/[\\/]/g, " ") || "Untitled";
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
        const groupItemsRes = await postApi<HistoryItemsResult>("/api/history/getHistoryItems", {
            created: selectedCreated,
            query: "",
            notebook: notebookId,
            op: "delete",
            type: 1,
            page: 1,
        });
        for (const item of groupItemsRes?.items ?? []) {
            if (item?.path && item.path.endsWith(".sy") && item.path.includes(subPrefix)) {
                targetPaths.push(item.path);
            }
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

/** 复制单篇文档或文档树，兼容不支持 duplicateDocTree 的版本。 */
export async function duplicateDoc(
    id: string,
    hasChildren: boolean,
): Promise<{id: string; notebook: string; path: string; hPath: string; childrenSkipped: boolean}> {
    if (hasChildren) {
        try {
            const treeData = await postApi<{id: string; notebook: string; path: string; hPath: string}>(
                "/api/filetree/duplicateDocTree",
                {id},
            );
            return {...treeData, childrenSkipped: false};
        } catch (error) {
            logger.warn("duplicateDocTree failed, falling back to duplicateDoc:", error);
            const single = await postApi<{id: string; notebook: string; path: string; hPath: string}>(
                "/api/filetree/duplicateDoc",
                {id},
            );
            return {...single, childrenSkipped: true};
        }
    }
    const single = await postApi<{id: string; notebook: string; path: string; hPath: string}>(
        "/api/filetree/duplicateDoc",
        {id},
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
        const dup = await duplicateDoc(item.id, item.subFileCount > 0);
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

/** 通过 SQL 查询文档行并补全列表项信息。 */
async function querySqlDocs(
    sqlStmt: string,
    notebookNames: Map<string, string>,
): Promise<ExplorerEntry[]> {
    const rows = await postApi<Array<Record<string, unknown> | null>>("/api/query/sql", {stmt: sqlStmt});
    const validRows = (rows ?? []).filter((row): row is Record<string, unknown> => Boolean(row));
    return validRows.map((row) => mapSqlDocRow(row, notebookNames));
}

/** 获取思源书签关联的文档列表（映射到主页“收藏夹”）。 */
export async function getBookmarkDocs(notebookNames: Map<string, string>): Promise<ExplorerEntry[]> {
    const bookmarks = await postApi<Array<Bookmark | null> | null>("/api/bookmark/getBookmark");
    const docSeedMap = new Map<string, {bookmarkLabel: string; fallbackBlock: SearchBlock}>();

    const walkBlocks = (blocks: Array<SearchBlock | null> | null | undefined, label: string): void => {
        if (!blocks) {
            return;
        }
        for (const block of blocks) {
            if (!block) {
                continue;
            }
            const docId = block.rootID || block.id;
            if (docId && !docSeedMap.has(docId)) {
                docSeedMap.set(docId, {bookmarkLabel: label, fallbackBlock: block});
            }
            if (block.children && block.children.length > 0) {
                walkBlocks(block.children, label);
            }
        }
    };

    for (const group of bookmarks ?? []) {
        if (group) {
            walkBlocks(group.blocks, group.name);
        }
    }

    if (docSeedMap.size === 0) {
        return [];
    }

    const ids = [...docSeedMap.keys()].slice(0, 80);
    const inList = ids.map((id) => `'${escapeSqlString(id)}'`).join(",");
    try {
        const docs = await querySqlDocs(
            `SELECT id, box, path, hpath, content, created, updated, ial, tag, alias, memo FROM blocks WHERE type = 'd' AND id IN (${inList}) ORDER BY updated DESC LIMIT 80`,
            notebookNames,
        );
        for (const doc of docs) {
            const seed = docSeedMap.get(doc.id);
            if (seed && !doc.bookmark) {
                doc.bookmark = seed.bookmarkLabel;
            }
        }
        return docs;
    } catch (error) {
        logger.warn("SQL enrichment for bookmark docs failed, using bookmark payload:", error);
        return ids.map((docId) => {
            const seed = docSeedMap.get(docId)!;
            const block = seed.fallbackBlock;
            const hPath = block.hPath || "";
            const title = stripSyExt(hPath.split("/").filter(Boolean).pop() || block.content || docId);
            return {
                id: docId,
                kind: "doc",
                notebookId: block.box,
                notebookName: notebookNames.get(block.box) || block.box,
                name: title,
                path: normalizeDocPath(block.path || `/${docId}.sy`),
                hPath: hPath || `/${title}`,
                icon: block.ial?.icon || "",
                subFileCount: 0,
                size: 0,
                hSize: "",
                mtime: parseSiyuanTime(block.updated),
                ctime: parseSiyuanTime(block.created),
                hMtime: formatTimestamp(block.updated),
                hCtime: formatTimestamp(block.created),
                sort: 0,
                alias: block.alias || "",
                memo: block.memo || "",
                bookmark: seed.bookmarkLabel,
                tags: [],
            };
        });
    }
}

/** 获取最近修改的文档列表（映射到主页“最近使用”）。 */
export async function getRecentDocs(
    limit: number,
    notebookNames: Map<string, string>,
): Promise<ExplorerEntry[]> {
    const safeLimit = Math.min(100, Math.max(1, Math.round(limit)));
    const stmt = `SELECT id, box, path, hpath, content, created, updated, ial, tag, alias, memo FROM blocks WHERE type = 'd' ORDER BY updated DESC LIMIT ${safeLimit}`;
    return querySqlDocs(stmt, notebookNames);
}

/** 批量读取文档自定义图标（`ial.icon`），用于只有 docId 的界面（如历史记录菜单）。 */
export async function getDocIcons(ids: string[]): Promise<Map<string, string>> {
    const icons = new Map<string, string>();
    const unique = [...new Set(ids.filter(Boolean))].slice(0, 200);
    if (unique.length === 0) {
        return icons;
    }
    const inList = unique.map((id) => `'${escapeSqlString(id)}'`).join(",");
    const rows = await postApi<Array<Record<string, unknown> | null>>("/api/query/sql", {
        stmt: `SELECT id, ial FROM blocks WHERE type = 'd' AND id IN (${inList}) LIMIT ${unique.length}`,
    });
    for (const row of rows ?? []) {
        const id = String(row?.id ?? "");
        const icon = parseIalAttributes(typeof row?.ial === "string" ? row.ial : "").icon ?? "";
        if (id && icon) {
            icons.set(id, icon);
        }
    }
    return icons;
}

/** 在指定范围（当前文档/笔记本/全库）内递归搜索文档。 */
export async function searchDocsRecursive(
    query: string,
    scope: ExplorerLocation,
    notebookNames: Map<string, string>,
): Promise<ExplorerEntry[]> {
    const stmt = buildRecursiveSearchSql(query, scope, 200);
    return querySqlDocs(stmt, notebookNames);
}

/** 按文档 ID 查询文档条目（用于路径栏直达文档或思源块链接跳转）。 */
export async function getDocEntryById(
    docId: string,
    notebookNames: Map<string, string>,
): Promise<ExplorerEntry | null> {
    const safeId = escapeSqlString(docId.trim());
    if (!safeId) {
        return null;
    }
    const stmt = `SELECT id, box, path, hpath, content, created, updated, ial, tag, alias, memo FROM blocks WHERE type = 'd' AND id = '${safeId}' LIMIT 1`;
    const docs = await querySqlDocs(stmt, notebookNames);
    return docs[0] ?? null;
}

/** 按笔记本与人类可读路径大小写不敏感查找文档（路径栏逐层未命中时回退）。 */
export async function findDocEntryByHPath(
    notebookId: string,
    hPath: string,
    notebookNames: Map<string, string>,
): Promise<ExplorerEntry | null> {
    const safeBox = escapeSqlString(notebookId.trim());
    const cleanHPath = hPath.startsWith("/") ? hPath : `/${hPath}`;
    const safeHPath = escapeSqlString(cleanHPath);
    if (!safeBox || !safeHPath || cleanHPath === "/") {
        return null;
    }
    const stmt = `SELECT id, box, path, hpath, content, created, updated, ial, tag, alias, memo FROM blocks WHERE type = 'd' AND box = '${safeBox}' AND LOWER(hpath) = LOWER('${safeHPath}') LIMIT 1`;
    const docs = await querySqlDocs(stmt, notebookNames);
    return docs[0] ?? null;
}

/** 获取单篇文档完整属性与正文摘要，用于右侧详情窗格展示。 */
export async function getDocDetail(docId: string, baseEntry: ExplorerEntry): Promise<DocDetailData> {
    const [docInfoRes, mdRes] = await Promise.allSettled([
        postApi<{
            ial?: Record<string, string> | null;
            icon?: string;
            name?: string;
            refCount?: number;
            subFileCount?: number;
        } | null>("/api/block/getDocInfo", {id: docId}),
        postApi<{content?: string; hPath?: string}>("/api/export/exportMdContent", {
            id: docId,
            fillCSSVar: false,
            addTitle: false,
        }),
    ]);

    const docInfo = docInfoRes.status === "fulfilled" ? docInfoRes.value : null;
    const mdData = mdRes.status === "fulfilled" ? mdRes.value : null;
    const ial = docInfo?.ial ?? {};
    const tagsRaw = ial.tags || baseEntry.tags.join(",");
    const tags = parseTagList(tagsRaw);

    return {
        id: docId,
        title: stripSyExt(docInfo?.name || baseEntry.name),
        hPath: mdData?.hPath || baseEntry.hPath,
        notebookName: baseEntry.notebookName,
        icon: docInfo?.icon || baseEntry.icon,
        titleImg: ial["title-img"] || "",
        subFileCount: docInfo?.subFileCount ?? baseEntry.subFileCount,
        blockCount: 0,
        size: baseEntry.size,
        hSize: baseEntry.hSize,
        mtime: baseEntry.mtime,
        ctime: baseEntry.ctime,
        hMtime: baseEntry.hMtime,
        hCtime: baseEntry.hCtime,
        alias: ial.alias || baseEntry.alias,
        memo: ial.memo || baseEntry.memo,
        bookmark: ial.bookmark || baseEntry.bookmark,
        tags,
        refCount: docInfo?.refCount ?? 0,
        previewText: extractMarkdownSummary(mdData?.content || ""),
    };
}

/** 获取块/文档完整属性字典（用于唤起思源原生属性面板）。 */
export async function getBlockAttrs(id: string): Promise<Record<string, string>> {
    const raw = await postApi<Record<string, string> | null>("/api/attr/getBlockAttrs", {id});
    return {
        ...(raw ?? {}),
        id,
    };
}

export interface NotebookConfRaw {
    name?: string;
    sort?: number;
    icon?: string;
    closed?: boolean;
    refCreateSaveBox?: string;
    refCreateSavePath?: string;
    docCreateSaveBox?: string;
    docCreateSavePath?: string;
    docCreateTemplatePath?: string;
    dailyNoteSavePath?: string;
    dailyNoteTemplatePath?: string;
    sortMode?: number;
    [key: string]: unknown;
}

export interface NotebookConfInfo {
    name: string;
    closed: boolean;
    refCreateSaveBox?: string;
    refCreateSavePath?: string;
    docCreateSaveBox?: string;
    docCreateSavePath?: string;
    docCreateTemplatePath?: string;
    dailyNoteSavePath?: string;
    dailyNoteTemplatePath?: string;
    sortMode?: number;
}

/** 读取笔记本原始 conf 字段（用于按 patch 合并写回，避免丢失未编辑字段）。 */
export async function getNotebookConfRaw(notebookId: string): Promise<NotebookConfRaw | null> {
    try {
        const res = await postApi<{
            name?: string;
            conf?: NotebookConfRaw | null;
        } | null>("/api/notebook/getNotebookConf", {notebook: notebookId});
        if (!res?.conf) {
            return null;
        }
        return {
            ...res.conf,
            name: res.conf.name || res.name || notebookId,
        };
    } catch (error) {
        logger.warn("Failed to load raw notebook conf:", error);
        return null;
    }
}

/** 合并并保存笔记本配置。 */
export async function setNotebookConf(notebookId: string, patch: Partial<NotebookConfRaw>): Promise<void> {
    const existing = (await getNotebookConfRaw(notebookId)) ?? {};
    await postApi("/api/notebook/setNotebookConf", {
        notebook: notebookId,
        conf: {
            ...existing,
            ...patch,
        },
    });
}

/** 读取笔记本配置信息；失败时返回 null 以便调用方降级展示基础信息。 */
export async function getNotebookConf(notebookId: string): Promise<NotebookConfInfo | null> {
    const conf = await getNotebookConfRaw(notebookId);
    if (!conf) {
        return null;
    }
    return {
        name: conf.name || notebookId,
        closed: Boolean(conf.closed),
        refCreateSaveBox: conf.refCreateSaveBox || "",
        refCreateSavePath: conf.refCreateSavePath || "",
        docCreateSaveBox: conf.docCreateSaveBox || "",
        docCreateSavePath: conf.docCreateSavePath || "",
        docCreateTemplatePath: conf.docCreateTemplatePath || "",
        dailyNoteSavePath: conf.dailyNoteSavePath || "",
        dailyNoteTemplatePath: conf.dailyNoteTemplatePath || "",
        sortMode: typeof conf.sortMode === "number" ? conf.sortMode : 0,
    };
}
