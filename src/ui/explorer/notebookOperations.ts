import {Dialog, openInputDialog, showMessage} from "siyuan";
import * as api from "../../api/siyuanApi";
import type {ExplorerEntry} from "../../types";
import {copyPlainText, createSvgIcon, escapeHtml} from "../../utils/format";
import {bindInputContextMenu} from "../contextMenu";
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
        title: escapeHtml(options.title),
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

/**
 * 兼容思源 3.1.0+ 的单行输入对话框（优先调用宿主 `openInputDialog`，缺失时降级为原生 `Dialog`），
 * 并内置防连点/重复提交保护。
 */
export function openSafeInputDialog(
    ctx: ExplorerContext,
    options: {
        title: string;
        value: string;
        onConfirm: (value: string, dialog: Dialog) => Promise<void> | void;
    },
): void {
    let pending = false;
    const runConfirm = (value: string, dialog: Dialog): void => {
        if (pending) {
            return;
        }
        pending = true;
        void Promise.resolve(options.onConfirm(value, dialog)).finally(() => {
            pending = false;
        });
    };

    if (typeof openInputDialog === "function") {
        const nativeDialog = openInputDialog({
            title: options.title,
            value: options.value,
            onConfirm: (value, dialog) => {
                runConfirm(value, dialog);
            },
        }) as unknown as {element?: HTMLElement} | undefined;
        if (nativeDialog?.element) {
            bindInputContextMenu(nativeDialog.element, {t: (key) => ctx.t(key)});
        }
        return;
    }

    const dialog = new Dialog({
        title: escapeHtml(options.title),
        width: "480px",
        beforeClose: () => !pending,
        content: `<div class="b3-dialog__content"><input class="b3-text-field fn__block" spellcheck="false" id="deFallbackInput"></div>
<div class="b3-dialog__action de-dialog-action">
<button type="button" class="b3-button b3-button--cancel b3-button--focus-visible" id="deFallbackInputCancel"></button>
<div class="fn__space"></div>
<button type="button" class="b3-button b3-button--text b3-button--focus-visible" id="deFallbackInputOk"></button>
</div>`,
    });
    bindInputContextMenu(dialog.element, {t: (key) => ctx.t(key)});

    const inputEl = dialog.element.querySelector<HTMLInputElement>("#deFallbackInput");
    const cancelBtn = dialog.element.querySelector<HTMLButtonElement>("#deFallbackInputCancel");
    const okBtn = dialog.element.querySelector<HTMLButtonElement>("#deFallbackInputOk");
    if (inputEl) {
        inputEl.value = options.value;
        let composing = false;
        inputEl.addEventListener("compositionstart", () => {
            composing = true;
        });
        inputEl.addEventListener("compositionend", () => {
            composing = false;
        });
        inputEl.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter" && !composing && !ev.isComposing) {
                ev.preventDefault();
                runConfirm(inputEl.value, dialog);
            } else if (ev.key === "Escape" && !pending) {
                ev.preventDefault();
                dialog.destroy();
            }
        });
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
        okBtn.textContent = ctx.t("confirm");
        okBtn.addEventListener("click", () => {
            runConfirm(inputEl?.value ?? "", dialog);
        });
    }
    queueMicrotask(() => {
        inputEl?.focus({preventScroll: true});
        inputEl?.select();
    });
}

function pruneClipboardByNotebooks(ctx: ExplorerContext, notebookIds: ReadonlySet<string>): void {
    if (!ctx.clipboard || notebookIds.size === 0) {
        return;
    }
    const remaining = ctx.clipboard.items.filter((item) => !notebookIds.has(item.notebookId));
    ctx.clipboard = remaining.length > 0 ? {...ctx.clipboard, items: remaining} : null;
}

export async function openClosedNotebooks(ctx: ExplorerContext, entries: ExplorerEntry[]): Promise<void> {
    const closed = entries.filter((e) => e.kind === "notebook");
    if (closed.length === 0) {
        return;
    }
    const opened: ExplorerEntry[] = [];
    let firstError: unknown = null;
    for (const entry of closed) {
        try {
            await api.openNotebook(entry.notebookId);
            opened.push(entry);
            ctx.undoManager.push({
                kind: "open-notebook",
                notebookId: entry.notebookId,
                notebookName: entry.notebookName,
                label: ctx.t("undoActionOpenNotebook", {name: entry.notebookName}),
            });
        } catch (error) {
            firstError = error;
            break;
        }
    }
    if (opened.length > 0) {
        ctx.renderCommandBar();
        await ctx.reloadNotebooks();
        ctx.invalidateNavTree(true);
        if (!firstError && opened.length === 1 && closed.length === 1) {
            await ctx.navigateTo({
                kind: "notebook",
                notebookId: opened[0].notebookId,
                notebookName: opened[0].notebookName,
            });
        } else {
            await ctx.loadTabContent(ctx.getActiveTab(), {silent: true});
        }
    }
    if (firstError) {
        showMessage(ctx.t("msgOperationFailed", {error: String(firstError)}), 5000, "error");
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
            const closedIds = new Set<string>();
            let firstError: unknown = null;
            for (const entry of targets) {
                try {
                    await api.closeNotebook(entry.notebookId);
                    closedIds.add(entry.notebookId);
                    ctx.undoManager.push({
                        kind: "close-notebook",
                        notebookId: entry.notebookId,
                        notebookName: entry.name,
                        label: ctx.t("undoActionCloseNotebook", {name: entry.name}),
                    });
                } catch (error) {
                    firstError = error;
                    break;
                }
            }
            if (closedIds.size > 0) {
                pruneClipboardByNotebooks(ctx, closedIds);
                await ctx.refreshActiveTab();
            }
            if (firstError) {
                throw firstError;
            }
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
            const deletedIds = new Set<string>();
            let firstError: unknown = null;
            for (const nb of targets) {
                try {
                    await api.removeNotebook(nb.notebookId);
                    deletedIds.add(nb.notebookId);
                    ctx.expandedNotebookIds.delete(nb.notebookId);
                } catch (error) {
                    firstError = error;
                    break;
                }
            }
            if (deletedIds.size > 0) {
                pruneClipboardByNotebooks(ctx, deletedIds);
                ctx.invalidateNavTree(true);
                const remainingPins = ctx.settings.pinnedItems.filter((p) => !deletedIds.has(p.notebookId));
                if (remainingPins.length !== ctx.settings.pinnedItems.length) {
                    try {
                        ctx.settings = await ctx.store.update({pinnedItems: remainingPins});
                    } catch {
                        // 清理固定项失败不影响删除结果
                    }
                }
                await ctx.reloadNotebooks();
                const isAffectedByDeletedNotebook = (loc: typeof ctx.tabs[number]["location"]): boolean => {
                    if (loc.kind === "notebook" || loc.kind === "doc") {
                        return deletedIds.has(loc.notebookId);
                    }
                    if (loc.kind === "search") {
                        return isAffectedByDeletedNotebook(loc.scope);
                    }
                    return false;
                };
                const activeTab = ctx.getActiveTab();
                let activeAffected = false;
                for (const t of ctx.tabs) {
                    const prevIdx = t.historyIndex;
                    const kept: typeof t.history = [];
                    let nextIdx = -1;
                    t.history.forEach((loc, idx) => {
                        if (!isAffectedByDeletedNotebook(loc)) {
                            kept.push(loc);
                            if (idx <= prevIdx) {
                                nextIdx = kept.length - 1;
                            }
                        }
                    });
                    const locAffected = isAffectedByDeletedNotebook(t.location);
                    if (t.id === activeTab.id && locAffected) {
                        activeAffected = true;
                    }
                    if (kept.length === 0 || locAffected) {
                        t.location = {kind: "home"};
                        t.history = [{kind: "home"}];
                        t.historyIndex = 0;
                    } else {
                        t.history = kept;
                        t.historyIndex = Math.min(kept.length - 1, Math.max(0, nextIdx));
                        t.location = kept[t.historyIndex];
                    }
                    if (t.id !== activeTab.id) {
                        t.loaded = false;
                    }
                }
                if (activeAffected) {
                    ctx.emitStateChange();
                    await ctx.loadTabContent(activeTab, {silent: true});
                } else {
                    ctx.renderTabBar();
                    await ctx.loadTabContent(activeTab, {silent: true});
                }
                if (!firstError) {
                    showMessage(ctx.t("msgNotebookDeleted", {count: deletedIds.size}), 2500);
                }
            }
            if (firstError) {
                throw firstError;
            }
        },
    });
}

export function promptCreateNotebook(ctx: ExplorerContext): void {
    openSafeInputDialog(ctx, {
        title: ctx.t("promptNewNotebookTitle"),
        value: ctx.t("promptDefaultNotebookName"),
        onConfirm: async (value, dialog) => {
            const name = value.trim();
            if (!name) {
                showMessage(ctx.t("msgCannotRenameEmpty"), 3000, "error");
                return;
            }
            try {
                await api.createNotebook(name);
                dialog.destroy();
                showMessage(ctx.t("msgCreatedNotebook", {name}), 2500);
                await ctx.refreshActiveTab();
            } catch (error) {
                showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 5000, "error");
            }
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
        const pairs: Array<{label: string; value: string; code?: boolean; copyable?: boolean}> = [
            {label: ctx.t("colName"), value: conf?.name || nb?.name || notebookName},
            {label: ctx.t("detailsNotebookId"), value: notebookId, code: true, copyable: true},
            {
                label: ctx.t("propStatus"),
                value: ctx.t(conf?.closed ?? nb?.closed ? "propStatusClosed" : "propStatusOpen"),
            },
            {
                label: ctx.t("propEncrypted"),
                value: ctx.t(nb?.encrypted ? "propYes" : "propNo"),
            },
            {label: ctx.t("propRefSavePath"), value: conf?.refCreateSavePath || "", code: true},
            {label: ctx.t("propDailyNotePath"), value: conf?.dailyNoteSavePath || "", code: true},
        ];
        for (const item of pairs) {
            if (!item.value) {
                continue;
            }
            const dt = ctx.doc.createElement("dt");
            dt.textContent = item.label;
            const dd = ctx.doc.createElement("dd");
            if (item.copyable) {
                const copyRow = ctx.doc.createElement("span");
                copyRow.className = "de-prop-copy-row";
                const valueEl = ctx.doc.createElement(item.code ? "code" : "span");
                if (item.code) {
                    valueEl.className = "fn__code de-inline-code";
                }
                valueEl.textContent = item.value;
                const copyBtn = ctx.doc.createElement("button");
                copyBtn.type = "button";
                copyBtn.className = "de-prop-copy-btn";
                copyBtn.title = ctx.t("copyId");
                copyBtn.setAttribute("aria-label", ctx.t("copyId"));
                copyBtn.appendChild(createSvgIcon(ctx.doc, "iconCopy", "de-prop-copy-btn__icon"));
                copyBtn.addEventListener("click", (ev) => {
                    ev.stopPropagation();
                    void copyPlainText(ctx.doc, item.value).then((ok) => {
                        if (ok) {
                            showMessage(ctx.t("msgIdCopied"), 2000);
                        }
                    });
                });
                copyRow.append(valueEl, copyBtn);
                dd.appendChild(copyRow);
            } else if (item.code) {
                const codeEl = ctx.doc.createElement("code");
                codeEl.className = "fn__code de-inline-code";
                codeEl.textContent = item.value;
                dd.appendChild(codeEl);
            } else {
                dd.textContent = item.value;
            }
            dd.title = item.value;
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
    if (ctx.destroyed) {
        return;
    }
    if (!conf) {
        showMessage(ctx.t("msgReadOnlyNotebookClosed"), 3500, "error");
        return;
    }

    const dialog = new Dialog({
        title: escapeHtml(ctx.t("nbConfigTitle", {name: entry.name})),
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
    bindInputContextMenu(dialog.element, {t: (key) => ctx.t(key)});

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
