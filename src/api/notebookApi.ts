import type {Notebook} from "siyuan";
import type {NotebookSummary} from "../types";
import {logger} from "../utils/logger";
import {mapNotebook, postApi} from "./client";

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

/** 更新笔记本自定义排序顺序并同步至思源文档树。 */
export async function changeNotebookSort(notebookIds: string[]): Promise<void> {
    if (notebookIds.length === 0) {
        return;
    }
    await postApi("/api/notebook/changeSortNotebook", {notebooks: notebookIds});
}

/** 创建指定笔记本的今日日记并返回其文档 ID。 */
export async function createDailyNote(notebook: string): Promise<{id: string}> {
    const data = await postApi<{id?: string} | null>("/api/filetree/createDailyNote", {notebook});
    if (!data?.id) {
        throw new Error("createDailyNote returned empty id");
    }
    return {id: data.id};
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

const notebookConfQueues = new Map<string, Promise<void>>();

/** 合并并保存笔记本配置（按笔记本串行化，防止并发更新丢失）。 */
export async function setNotebookConf(notebookId: string, patch: Partial<NotebookConfRaw>): Promise<void> {
    const prev = notebookConfQueues.get(notebookId) ?? Promise.resolve();
    const next = prev
        .catch(() => {})
        .then(async () => {
            const existing = await getNotebookConfRaw(notebookId);
            if (!existing) {
                throw new Error("Failed to read existing notebook configuration");
            }
            await postApi("/api/notebook/setNotebookConf", {
                notebook: notebookId,
                conf: {
                    ...existing,
                    ...patch,
                },
            });
        });
    const tracked = next.then(() => {}, () => {}).finally(() => {
        if (notebookConfQueues.get(notebookId) === tracked) {
            notebookConfQueues.delete(notebookId);
        }
    });
    notebookConfQueues.set(notebookId, tracked);
    return next;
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
