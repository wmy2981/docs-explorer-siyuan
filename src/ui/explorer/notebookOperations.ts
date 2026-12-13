import {Dialog, openInputDialog, showMessage} from "siyuan";
import * as api from "../../api/siyuanApi";
import type {ExplorerEntry} from "../../types";
import {copyPlainText} from "../../utils/format";
import type {ExplorerContext} from "./context";
import {HELP_NOTEBOOK_IDS} from "./types";

export function openConfirmDialog(ctx: ExplorerContext, options: {
    title: string;
    message: string;
    confirmLabel: string;
    isDelete?: boolean;
    onConfirm: () => Promise<void> | void;
}): void {
    let pending = false;
    const dialog = new Dialog({
        title: options.title,
        width: "520px",
        beforeClose: () => !pending,
        content: `<div class="b3-dialog__content"><div class="ft__breakword"></div></div>
<div class="b3-dialog__action de-dialog-action">
<button type="button" class="b3-button b3-button--cancel b3-button--focus-visible" id="deConfirmCancelBtn"></button>
<div class="fn__space"></div>
<button type="button" class="b3-button ${options.isDelete ? "b3-button--remove de-btn-danger-outline" : "b3-button--text"} b3-button--focus-visible" id="deConfirmOkBtn"></button>
</div>`,
    });

    const msgEl = dialog.element.querySelector<HTMLElement>(".ft__breakword");
    const cancelBtn = dialog.element.querySelector<HTMLButtonElement>("#deConfirmCancelBtn");
    const okBtn = dialog.element.querySelector<HTMLButtonElement>("#deConfirmOkBtn");
    if (msgEl) {
        msgEl.textContent = options.message;
    }
    if (cancelBtn) {
        cancelBtn.textContent = ctx.t("cancel");
        cancelBtn.addEventListener("click", () => {
            if (!pending) {
                dialog.destroy();
            }
        });
    }
    if (okBtn) {
        okBtn.textContent = options.confirmLabel;
        okBtn.addEventListener("click", () => {
            if (pending) {
                return;
            }
            pending = true;
            if (cancelBtn) {
                cancelBtn.disabled = true;
            }
            okBtn.disabled = true;
            void Promise.resolve(options.onConfirm())
                .then(() => {
                    pending = false;
                    dialog.destroy();
                    ctx.focusShellSafely();
                })
                .catch((error) => {
                    pending = false;
                    if (cancelBtn && cancelBtn.isConnected) {
                        cancelBtn.disabled = false;
                    }
                    if (okBtn.isConnected) {
                        okBtn.disabled = false;
                    }
                    showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
                });
        });
    }
    dialog.element.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape" && !pending) {
            ev.preventDefault();
            ev.stopPropagation();
            dialog.destroy();
        }
    });
    dialog.element.tabIndex = -1;
    dialog.element.focus({preventScroll: true});
}

export async function openClosedNotebooks(ctx: ExplorerContext, entries: ExplorerEntry[]): Promise<void> {
    const closed = entries.filter((e) => e.kind === "notebook");
    if (closed.length === 0) {
        return;
    }
    try {
        for (const entry of closed) {
            await api.openNotebook(entry.notebookId);
            ctx.undoManager.push({
                kind: "open-notebook",
                notebookId: entry.notebookId,
                notebookName: entry.notebookName,
                label: ctx.t("undoActionOpenNotebook", {name: entry.notebookName}),
            });
        }
        ctx.renderCommandBar();
        await ctx.reloadNotebooks();
        if (closed.length === 1) {
            await ctx.navigateTo({
                kind: "notebook",
                notebookId: closed[0].notebookId,
                notebookName: closed[0].notebookName,
            });
        } else {
            await ctx.loadTabContent(ctx.getActiveTab());
        }
    } catch (error) {
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
    }
}

export function closeNotebooksWithConfirm(ctx: ExplorerContext, entries: ExplorerEntry[]): void {
    const targets = entries.filter((e) => e.kind === "notebook");
    if (targets.length === 0) {
        return;
    }
    const names = targets.map((e) => e.name).join("、");
    openConfirmDialog(ctx, {
        title: ctx.t("confirmCloseNotebookTitle"),
        message: ctx.t("confirmCloseNotebook", {name: names}),
        confirmLabel: ctx.t("confirm"),
        onConfirm: async () => {
            for (const entry of targets) {
                await api.closeNotebook(entry.notebookId);
                ctx.undoManager.push({
                    kind: "close-notebook",
                    notebookId: entry.notebookId,
                    notebookName: entry.name,
                    label: ctx.t("undoActionCloseNotebook", {name: entry.name}),
                });
            }
            await ctx.refreshActiveTab();
        },
    });
}

export function deleteNotebooksWithConfirm(ctx: ExplorerContext, entries: ExplorerEntry[]): void {
    const targets = entries.filter((e) => e.kind === "notebook");
    if (targets.length === 0) {
        return;
    }
    if (targets.some((e) => HELP_NOTEBOOK_IDS.has(e.notebookId))) {
        showMessage(ctx.t("msgHelpNotebookImmutable"), 3500, "error");
        return;
    }
    const message =
        targets.length === 1
            ? ctx.t("confirmDeleteNotebookSingle", {name: targets[0].name})
            : ctx.t("confirmDeleteNotebookMulti", {count: targets.length});
    openConfirmDialog(ctx, {
        title: ctx.t("confirmDeleteNotebookTitle"),
        message,
        confirmLabel: ctx.t("delete"),
        isDelete: true,
        onConfirm: async () => {
            const deletedIds = new Set(targets.map((n) => n.notebookId));
            for (const nb of targets) {
                await api.removeNotebook(nb.notebookId);
                ctx.expandedNotebookIds.delete(nb.notebookId);
            }
            ctx.navTreeState.clear();
            const remainingPins = ctx.settings.pinnedItems.filter((p) => !deletedIds.has(p.notebookId));
            if (remainingPins.length !== ctx.settings.pinnedItems.length) {
                try {
                    ctx.settings = await ctx.store.update({pinnedItems: remainingPins});
                } catch {
                    // 清理固定项失败不影响删除结果
                }
            }
            await ctx.reloadNotebooks();
            const tab = ctx.getActiveTab();
            if (
                (tab.location.kind === "notebook" || tab.location.kind === "doc")
                && deletedIds.has(tab.location.notebookId)
            ) {
                await ctx.navigateTo({kind: "home"}, "back");
            } else {
                await ctx.loadTabContent(tab);
            }
            showMessage(ctx.t("msgNotebookDeleted", {count: targets.length}), 2500);
        },
    });
}

export function promptCreateNotebook(ctx: ExplorerContext): void {
    openInputDialog({
        title: ctx.t("promptNewNotebookTitle"),
        value: ctx.t("promptDefaultNotebookName"),
        onConfirm: (value, dialog) => {
            const name = value.trim();
            if (!name) {
                showMessage(ctx.t("msgCannotRenameEmpty"), 3000, "error");
                return;
            }
            void (async () => {
                try {
                    await api.createNotebook(name);
                    dialog.destroy();
                    showMessage(ctx.t("msgCreatedNotebook", {name}), 2500);
                    await ctx.refreshActiveTab();
                } catch (error) {
                    showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
                }
            })();
        },
    });
}

export async function openNotebookPropertiesDialog(ctx: ExplorerContext, notebookId: string, notebookName: string): Promise<void> {
    const nb = ctx.notebooks.find((item) => item.id === notebookId);
    const conf = await api.getNotebookConf(notebookId);
    if (ctx.destroyed) {
        return;
    }

    const dialog = new Dialog({
        title: ctx.t("notebookPropertiesTitle"),
        width: "480px",
        content: `<div class="b3-dialog__content de-nb-props"></div>
<div class="b3-dialog__action de-dialog-action">
<button type="button" class="b3-button b3-button--outline b3-button--focus-visible" id="deNbPropCopyId"></button>
<div class="fn__space"></div>
<button type="button" class="b3-button b3-button--text b3-button--focus-visible" id="deNbPropClose"></button>
</div>`,
    });

    const body = dialog.element.querySelector<HTMLElement>(".de-nb-props");
    if (body) {
        const dl = ctx.doc.createElement("dl");
        dl.className = "de-details__props";
        const pairs: Array<[string, string]> = [
            [ctx.t("colName"), conf?.name || nb?.name || notebookName],
            [ctx.t("detailsDocId"), notebookId],
            [
                ctx.t("propStatus"),
                ctx.t(conf?.closed ?? nb?.closed ? "propStatusClosed" : "propStatusOpen"),
            ],
            [
                ctx.t("propEncrypted"),
                ctx.t(nb?.encrypted ? "propYes" : "propNo"),
            ],
            [ctx.t("propRefSavePath"), conf?.refCreateSavePath || ""],
            [ctx.t("propDailyNotePath"), conf?.dailyNoteSavePath || ""],
        ];
        for (const [k, v] of pairs) {
            if (!v) {
                continue;
            }
            const dt = ctx.doc.createElement("dt");
            dt.textContent = k;
            const dd = ctx.doc.createElement("dd");
            dd.textContent = v;
            dl.append(dt, dd);
        }
        body.appendChild(dl);
    }

    const copyBtn = dialog.element.querySelector<HTMLButtonElement>("#deNbPropCopyId");
    const closeBtn = dialog.element.querySelector<HTMLButtonElement>("#deNbPropClose");
    if (copyBtn) {
        copyBtn.textContent = ctx.t("copyId");
        copyBtn.addEventListener("click", () => {
            void copyPlainText(ctx.doc, notebookId).then((ok) => {
                if (ok) {
                    showMessage(ctx.t("msgIdCopied"), 2000);
                }
            });
        });
    }
    if (closeBtn) {
        closeBtn.textContent = ctx.t("closeWindow");
        closeBtn.addEventListener("click", () => dialog.destroy());
    }
    closeBtn?.focus({preventScroll: true});
}

export async function openNotebookConfigDialog(ctx: ExplorerContext, entry: ExplorerEntry): Promise<void> {
    const conf = await api.getNotebookConfRaw(entry.notebookId);
    if (!conf || ctx.destroyed) {
        showMessage(ctx.t("msgReadOnlyNotebookClosed"), 3500, "error");
        return;
    }

    const dialog = new Dialog({
        title: ctx.t("nbConfigTitle", {name: entry.name}),
        width: "540px",
        content: `<div class="b3-dialog__content de-nb-config">
<label class="b3-label b3-label--noborder">
    <div class="de-nb-config__label" data-label="docCreateSavePath"></div>
    <input class="b3-text-field fn__block" spellcheck="false" id="deCfgDocPath">
</label>
<label class="b3-label b3-label--noborder">
    <div class="de-nb-config__label" data-label="docCreateTemplatePath"></div>
    <input class="b3-text-field fn__block" spellcheck="false" id="deCfgDocTpl">
</label>
<label class="b3-label b3-label--noborder">
    <div class="de-nb-config__label" data-label="refCreateSavePath"></div>
    <input class="b3-text-field fn__block" spellcheck="false" id="deCfgRefPath">
</label>
<label class="b3-label b3-label--noborder">
    <div class="de-nb-config__label" data-label="dailyNoteSavePath"></div>
    <input class="b3-text-field fn__block" spellcheck="false" id="deCfgDailyPath">
</label>
<label class="b3-label b3-label--noborder">
    <div class="de-nb-config__label" data-label="dailyNoteTemplatePath"></div>
    <input class="b3-text-field fn__block" spellcheck="false" id="deCfgDailyTpl">
</label>
</div>
<div class="b3-dialog__action de-dialog-action">
<button type="button" class="b3-button b3-button--cancel" id="deCfgCancel"></button>
<div class="fn__space"></div>
<button type="button" class="b3-button b3-button--text" id="deCfgSave"></button>
</div>`,
    });

    const labelMap: Record<string, string> = {
        docCreateSavePath: ctx.t("nbConfigDocCreateSavePath"),
        docCreateTemplatePath: ctx.t("nbConfigDocCreateTemplatePath"),
        refCreateSavePath: ctx.t("nbConfigRefCreateSavePath"),
        dailyNoteSavePath: ctx.t("nbConfigDailyNoteSavePath"),
        dailyNoteTemplatePath: ctx.t("nbConfigDailyNoteTemplatePath"),
    };
    for (const el of dialog.element.querySelectorAll<HTMLElement>("[data-label]")) {
        const key = el.dataset.label || "";
        el.textContent = labelMap[key] || key;
    }

    const docPathEl = dialog.element.querySelector<HTMLInputElement>("#deCfgDocPath");
    const docTplEl = dialog.element.querySelector<HTMLInputElement>("#deCfgDocTpl");
    const refPathEl = dialog.element.querySelector<HTMLInputElement>("#deCfgRefPath");
    const dailyPathEl = dialog.element.querySelector<HTMLInputElement>("#deCfgDailyPath");
    const dailyTplEl = dialog.element.querySelector<HTMLInputElement>("#deCfgDailyTpl");
    if (docPathEl) docPathEl.value = conf.docCreateSavePath || "";
    if (docTplEl) docTplEl.value = conf.docCreateTemplatePath || "";
    if (refPathEl) refPathEl.value = conf.refCreateSavePath || "";
    if (dailyPathEl) dailyPathEl.value = conf.dailyNoteSavePath || "";
    if (dailyTplEl) dailyTplEl.value = conf.dailyNoteTemplatePath || "";

    const cancelBtn = dialog.element.querySelector<HTMLButtonElement>("#deCfgCancel");
    const saveBtn = dialog.element.querySelector<HTMLButtonElement>("#deCfgSave");
    if (cancelBtn) {
        cancelBtn.textContent = ctx.t("cancel");
        cancelBtn.addEventListener("click", () => dialog.destroy());
    }
    if (saveBtn) {
        saveBtn.textContent = ctx.t("save");
        saveBtn.addEventListener("click", () => {
            saveBtn.disabled = true;
            void api
                .setNotebookConf(entry.notebookId, {
                    docCreateSavePath: docPathEl?.value || "",
                    docCreateTemplatePath: docTplEl?.value || "",
                    refCreateSavePath: refPathEl?.value || "",
                    dailyNoteSavePath: dailyPathEl?.value || "",
                    dailyNoteTemplatePath: dailyTplEl?.value || "",
                })
                .then(() => {
                    showMessage(ctx.t("msgSavedConfig"), 2000);
                    dialog.destroy();
                })
                .catch((error) => {
                    saveBtn.disabled = false;
                    showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 4500, "error");
                });
        });
    }
}

export async function setNotebookSortMode(ctx: ExplorerContext, entry: ExplorerEntry, sortMode: number): Promise<void> {
    try {
        await api.setNotebookConf(entry.notebookId, {sortMode});
        const nb = ctx.notebooks.find((n) => n.id === entry.notebookId);
        if (nb) {
            nb.sortMode = sortMode;
        }
        showMessage(ctx.t("msgNotebookSortUpdated"), 2000);
    } catch (error) {
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 4500, "error");
    }
}
