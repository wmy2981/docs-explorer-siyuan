import type {Bookmark, SearchBlock} from "siyuan";
import {buildRecursiveSearchSql} from "../state/explorerLogic";
import type {DocDetailData, ExplorerEntry, ExplorerLocation} from "../types";
import {
    escapeSqlString,
    extractMarkdownSummary,
    formatTimestamp,
    normalizeDocPath,
    parseIalAttributes,
    parseSiyuanTime,
    parseTagList,
    stripSyExt,
} from "../utils/format";
import {logger} from "../utils/logger";
import {postApi, querySqlDocs} from "./client";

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
    const safeLimit = Math.min(100, Math.max(1, Math.round(Number.isFinite(limit) ? limit : 24)));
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
    const cleanHPath = normalizeDocPath(hPath);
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
    const hasIal = Boolean(docInfo?.ial);
    const tagsRaw = hasIal ? (ial.tags ?? "") : baseEntry.tags.join(",");
    const tags = parseTagList(tagsRaw);

    return {
        id: docId,
        title: stripSyExt(docInfo?.name || baseEntry.name),
        hPath: mdData?.hPath || baseEntry.hPath,
        notebookName: baseEntry.notebookName,
        icon: docInfo && "icon" in docInfo ? (docInfo.icon ?? "") : baseEntry.icon,
        titleImg: ial["title-img"] || "",
        subFileCount: docInfo?.subFileCount ?? baseEntry.subFileCount,
        blockCount: 0,
        size: baseEntry.size,
        hSize: baseEntry.hSize,
        mtime: baseEntry.mtime,
        ctime: baseEntry.ctime,
        hMtime: baseEntry.hMtime,
        hCtime: baseEntry.hCtime,
        alias: hasIal ? (ial.alias ?? "") : baseEntry.alias,
        memo: hasIal ? (ial.memo ?? "") : baseEntry.memo,
        bookmark: hasIal ? (ial.bookmark ?? "") : baseEntry.bookmark,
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
