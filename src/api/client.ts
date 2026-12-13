import {
    fetchSyncPost,
    type FileTreeFile,
    type Notebook,
} from "siyuan";
import type {ExplorerEntry, NotebookSummary} from "../types";
import {
    formatBytes,
    formatTimestamp,
    normalizeDocPath,
    parseIalAttributes,
    parseSiyuanTime,
    parseTagList,
    stripSyExt,
} from "../utils/format";

export type ApiResponse<T> = {
    code: number;
    msg: string;
    data: T;
};

export interface PostApiOptions {
    /** 为 true 时传 process=false 给思源 fetchSyncPost，避免降级探测接口失败时触发宿主全局红色报错提示。 */
    silent?: boolean;
}

export async function postApi<T>(
    url: string,
    data?: Record<string, unknown>,
    options?: PostApiOptions,
): Promise<T> {
    const syncPost = fetchSyncPost as unknown as (
        endpoint: string,
        payload?: Record<string, unknown>,
        headers?: Record<string, string>,
        process?: boolean,
    ) => Promise<ApiResponse<T> | undefined>;
    const res = options?.silent
        ? await syncPost(url, data ?? {}, undefined, false)
        : await syncPost(url, data ?? {});
    if (!res || typeof res.code !== "number") {
        throw new Error(`Invalid response from ${url}`);
    }
    if (res.code !== 0) {
        throw new Error(res.msg || `API ${url} failed with code ${res.code}`);
    }
    return res.data;
}

export function mapNotebook(nb: Notebook): NotebookSummary {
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

export function mapFileTreeFile(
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

export function mapSqlDocRow(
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
    const tagStr = String(row.tag || ial.tags || "");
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

/** 通过 SQL 查询文档行并补全列表项信息。 */
export async function querySqlDocs(
    sqlStmt: string,
    notebookNames: Map<string, string>,
): Promise<ExplorerEntry[]> {
    const rows = await postApi<Array<Record<string, unknown> | null>>("/api/query/sql", {stmt: sqlStmt});
    const validRows = (rows ?? []).filter((row): row is Record<string, unknown> => Boolean(row));
    return validRows.map((row) => mapSqlDocRow(row, notebookNames));
}
