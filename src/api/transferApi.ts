import {fetchSyncPost, hideMessage, saveExportFile} from "siyuan";
import {normalizeDocPath} from "../utils/format";
import {postApi, type ApiResponse} from "./client";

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

/** 将内核生成的导出文件保存/触发下载；返回保存结果，保存出错时抛出异常。 */
export async function saveExportZip(zipPath: string, msgId?: string): Promise<"success" | "canceled"> {
    if (typeof saveExportFile === "function") {
        const res = await saveExportFile(zipPath, msgId);
        if (res?.status === "error") {
            throw new Error(res.message || "Failed to save export file");
        }
        if (res?.status === "canceled") {
            return "canceled";
        }
        return "success";
    }
    if (typeof hideMessage === "function" && msgId) {
        hideMessage(msgId);
    }
    const trimmedZip = (zipPath ?? "").trim();
    if (!trimmedZip) {
        throw new Error("Empty export zip path");
    }
    if (typeof document !== "undefined") {
        const clean = trimmedZip.replace(/^\/+/, "");
        const encodedPath = clean
            .split("/")
            .map((segment) => {
                try {
                    return encodeURIComponent(decodeURIComponent(segment));
                } catch {
                    return encodeURIComponent(segment);
                }
            })
            .join("/");
        const a = document.createElement("a");
        a.href = `/${encodedPath}`;
        a.download = clean.split("/").pop() || "export.zip";
        document.body.appendChild(a);
        a.click();
        a.remove();
    }
    return "success";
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
        returnType?: string,
        process?: boolean,
    ) => Promise<ApiResponse<unknown> | undefined>;
    const res = await syncPost("/api/template/docSaveAsTemplate", {
        id,
        name,
        directory: "",
        overwrite,
        databaseMode: "copy",
    }, undefined, false);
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
    formData.append("toPath", normalizeDocPath(toPath || "/"));
    const response = await fetch(url, {
        method: "POST",
        body: formData,
        credentials: "same-origin",
    });
    if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${url}`);
    }
    let payload: ApiResponse<unknown>;
    try {
        payload = (await response.json()) as ApiResponse<unknown>;
    } catch {
        throw new Error(`Invalid JSON response from ${url}`);
    }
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
